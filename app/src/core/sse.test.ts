import { describe, expect, it } from "vitest";
import { readSse } from "./sse";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

async function collect(s: ReadableStream<Uint8Array>) {
  const out: string[] = [];
  for await (const d of readSse(s)) out.push(d);
  return out;
}

describe("readSse", () => {
  it("yields each data payload", async () => {
    expect(await collect(streamOf('data: {"a":1}\n\ndata: {"a":2}\n\n'))).toEqual(['{"a":1}', '{"a":2}']);
  });

  it("handles events split across chunk boundaries and CRLF", async () => {
    expect(await collect(streamOf("data: hel", "lo\r\n", "\r\ndata: wor", "ld\n\n"))).toEqual(["hello", "world"]);
  });

  it("ignores comments and non-data fields", async () => {
    expect(await collect(streamOf(": ping\n\nevent: x\ndata: y\n\n"))).toEqual(["y"]);
  });
});
