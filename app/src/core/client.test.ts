import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreClient, CoreError } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("CoreClient", () => {
  it("calls the versioned health endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "ok" }) });
    vi.stubGlobal("fetch", fetchMock);
    await new CoreClient("http://127.0.0.1:1").health();
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/health");
  });

  it("throws on a non-2xx response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(new CoreClient("http://x").version()).rejects.toThrow("HTTP 500");
  });
});

describe("CoreClient providers and chat", () => {
  it("sends the session token as a bearer header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ providers: [], secretStorage: {} }) });
    vi.stubGlobal("fetch", fetchMock);
    await new CoreClient("http://x", "tok").providers();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer tok");
  });

  it("surfaces engine error bodies as CoreError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({ error: { code: "rate_limited", message: "slow down", retryable: true, retryAfterSeconds: 7 } }),
      }),
    );
    const err = await new CoreClient("http://x").models("p").catch((e) => e);
    expect(err).toBeInstanceOf(CoreError);
    expect(err.code).toBe("rate_limited");
    expect(err.retryable).toBe(true);
    expect(err.retryAfterSeconds).toBe(7);
  });

  it("streams chat events", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('data: {"type":"delta","text":"Hi"}\n\ndata: {"type":"done","finishReason":"stop"}\n\n'));
        c.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, body }));
    const events = [];
    for await (const e of new CoreClient("http://x").streamChat({ providerId: "p", model: "m", messages: [] })) events.push(e);
    expect(events).toEqual([{ type: "delta", text: "Hi" }, { type: "done", finishReason: "stop" }]);
  });
});

describe("CoreClient tasks", () => {
  it("posts approval decisions to the task approval route", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "t1" }) });
    vi.stubGlobal("fetch", fetchMock);
    await new CoreClient("http://x").decideApproval("t1", "a1", "approveForTask");
    expect(fetchMock.mock.calls[0][0]).toBe("http://x/v1/tasks/t1/approvals/a1");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ decision: "approveForTask" });
  });

  it("maps 409 conflicts to CoreError", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ error: { code: "conflict", message: "This task is not running." } }),
    }));
    const err = await new CoreClient("http://x").taskAction("t1", "pause").catch((e) => e);
    expect(err.code).toBe("conflict");
  });
});

describe("CoreClient knowledge", () => {
  it("uploads raw file bytes with the file name in the query string", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "src-1" }) });
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["# hi"], "my notes.md");
    await new CoreClient("http://x", "tok").uploadSource("col-1", file);
    expect(fetchMock.mock.calls[0][0]).toBe("http://x/v1/knowledge/collections/col-1/sources/file?name=my%20notes.md");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer tok");
    expect(fetchMock.mock.calls[0][1].body).toBe(file);
  });

  it("builds the search query and surfaces engine errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false, status: 403, json: async () => ({ error: { code: "blocked", message: "Not a public address." } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const c = new CoreClient("http://x");
    const err = await c.addSource("col-1", { kind: "url", url: "http://10.0.0.1" }).catch((e) => e);
    expect(err.code).toBe("blocked");
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ mode: "keyword", hits: [] }) });
    await c.searchKnowledge("a b", "col-1", 3);
    expect(fetchMock.mock.calls[1][0]).toBe("http://x/v1/knowledge/search?q=a+b&limit=3&collectionId=col-1");
  });
});

describe("CoreClient speech", () => {
  it("posts raw audio with the provider and model in the query and the token in the header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: "hello" }) });
    vi.stubGlobal("fetch", fetchMock);
    const text = await new CoreClient("http://x", "tok").transcribe(new Blob([new Uint8Array([1, 2])], { type: "audio/webm" }), { providerId: "p1", model: "whisper-1", language: "fa-IR" });
    expect(text).toBe("hello");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://x/v1/audio/transcriptions?providerId=p1&model=whisper-1&language=fa-IR");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(init.headers["Content-Type"]).toBe("audio/webm");
    expect(init.method).toBe("POST");
  });

  it("requests speech as JSON and returns the audio", async () => {
    const audio = new Blob(["x"], { type: "audio/mpeg" });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: async () => audio });
    vi.stubGlobal("fetch", fetchMock);
    const out = await new CoreClient("http://x", "tok").speak({ providerId: "p1", model: "tts-1", voice: "alloy", input: "Hi." });
    expect(out).toBe(audio);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ providerId: "p1", model: "tts-1", voice: "alloy", input: "Hi." });
  });

  it("turns an engine error into a CoreError with the engine's message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => JSON.stringify({ error: { code: "auth", message: "Authentication failed (401)" } }), json: async () => ({ error: { code: "auth", message: "Authentication failed (401)" } }) }));
    await expect(new CoreClient("http://x", "t").speak({ providerId: "p", model: "m", voice: "v", input: "x" })).rejects.toThrow(/Authentication failed/);
  });
});
