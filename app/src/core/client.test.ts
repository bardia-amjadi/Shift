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

describe("terminal, git and GitHub calls", () => {
  const ok = (body: unknown) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

  it("starts a process in a project with the command in the body", async () => {
    const f = ok({ id: "p1" }); vi.stubGlobal("fetch", f);
    await new CoreClient("http://127.0.0.1:1", "tok").startProcess("proj 1", "npm run dev");
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/projects/proj%201/processes");
    expect(f.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ command: "npm run dev" });
  });

  it("reads output from an offset and stops with DELETE", async () => {
    const f = ok({}); vi.stubGlobal("fetch", f);
    const c = new CoreClient("http://127.0.0.1:1", "tok");
    await c.processOutput("a/b", 42); await c.stopProcess("a");
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/processes/a%2Fb/output?since=42");
    expect(f.mock.calls[1][1].method).toBe("DELETE");
  });

  it("sends the GitHub token in the body only, never in the URL", async () => {
    const f = ok({ connected: true, login: "octo" }); vi.stubGlobal("fetch", f);
    await new CoreClient("http://127.0.0.1:1", "tok").setGithubToken("ghp_secretsecretsecretsecret");
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/integrations/github/token");
    expect(f.mock.calls[0][0]).not.toContain("ghp_");
    expect(f.mock.calls[0][1].method).toBe("PUT");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ token: "ghp_secretsecretsecretsecret" });
  });
});

describe("sandbox, check and file calls", () => {
  const ok = (body: unknown) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body, blob: async () => new Blob(["zip"]) });

  it("changes sandbox settings with PUT and a body", async () => {
    const f = ok({ settings: { enabled: true } }); vi.stubGlobal("fetch", f);
    await new CoreClient("http://127.0.0.1:1", "tok").setSandbox({ enabled: true, image: "node:22" });
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/integrations/sandbox");
    expect(f.mock.calls[0][1].method).toBe("PUT");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ enabled: true, image: "node:22" });
  });

  it("runs a check on a project and asks for files by encoded path", async () => {
    const f = ok({}); vi.stubGlobal("fetch", f);
    const c = new CoreClient("http://127.0.0.1:1", "tok");
    await c.runCheck("p 1"); await c.fileInfo("t1", ".shift/deliveries/a b.zip"); await c.downloadFile("t1", "a&b.zip");
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/projects/p%201/check");
    expect(f.mock.calls[0][1].method).toBe("POST");
    expect(f.mock.calls[1][0]).toBe("http://127.0.0.1:1/v1/tasks/t1/file/info?path=.shift%2Fdeliveries%2Fa%20b.zip");
    expect(f.mock.calls[2][0]).toBe("http://127.0.0.1:1/v1/tasks/t1/file?path=a%26b.zip");
    expect(f.mock.calls[2][1].headers.Authorization).toBe("Bearer tok");
  });
});

describe("model team calls", () => {
  it("reads and saves the team", async () => {
    const team = { enabled: true, planner: null, reviewer: { providerId: "b", model: "m" }, fallback: null, when: "complex" as const };
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => team });
    vi.stubGlobal("fetch", f);
    const c = new CoreClient("http://127.0.0.1:1", "tok");
    expect((await c.teamSettings()).reviewer?.model).toBe("m");
    await c.setTeamSettings(team);
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/models/team");
    expect(f.mock.calls[1][1].method).toBe("PUT");
    expect(JSON.parse(f.mock.calls[1][1].body).reviewer).toEqual({ providerId: "b", model: "m" });
  });
});

describe("local model calls", () => {
  it("lists, downloads and cancels by encoded model name", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal("fetch", f);
    const c = new CoreClient("http://127.0.0.1:1", "tok");
    await c.localModels();
    await c.pullModel("qwen2.5:1.5b");
    await c.cancelPull("qwen2.5:1.5b");
    await c.setLightweight({ searchFirst: false });
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:1/v1/local-models");
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ model: "qwen2.5:1.5b" });
    expect(f.mock.calls[2][0]).toBe("http://127.0.0.1:1/v1/local-models/pulls/qwen2.5%3A1.5b");
    expect(f.mock.calls[2][1].method).toBe("DELETE");
    expect(JSON.parse(f.mock.calls[3][1].body)).toEqual({ searchFirst: false });
  });
});
