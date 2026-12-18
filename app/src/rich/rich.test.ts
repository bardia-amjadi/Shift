import { describe, expect, it } from "vitest";
import { niceTicks, parseChart, speakable, splitSegments, takeSentences } from "./parse";
import { buildSrcDoc } from "./Interactive";

describe("splitSegments", () => {
  it("separates prose from fenced blocks", () => {
    const s = splitSegments("Intro\n```chart\n{\"a\":1}\n```\nOutro");
    expect(s.map((x) => x.type)).toEqual(["text", "code", "text"]);
    expect(s[1]).toMatchObject({ type: "code", lang: "chart", closed: true, code: '{"a":1}' });
  });
  it("keeps an unclosed fence as unfinished code while streaming", () => {
    const s = splitSegments("Look:\n```mermaid\nflowchart TD\nA-->B");
    expect(s[1]).toMatchObject({ lang: "mermaid", closed: false });
  });
  it("handles longer fences and tildes", () => {
    const s = splitSegments("````html\n<p>```</p>\n````\n~~~\nx\n~~~");
    expect(s.filter((x) => x.type === "code").map((x) => (x as { code: string }).code)).toEqual(["<p>```</p>", "x"]);
  });
});

describe("parseChart", () => {
  const ok = { type: "bar", title: "T", series: [{ name: "A", points: [{ x: "a", y: 1 }, { x: "b", y: 2 }] }] };
  it("accepts a valid spec", () => expect(parseChart(JSON.stringify(ok))).toMatchObject({ spec: { type: "bar" } }));
  it.each([
    ["not json", "nope"],
    ["unknown type", JSON.stringify({ ...ok, type: "radar" })],
    ["no series", JSON.stringify({ type: "bar", series: [] })],
    ["non-numeric y", JSON.stringify({ type: "line", series: [{ points: [{ x: 1, y: "2" }] }] })],
    ["scatter with text x", JSON.stringify({ type: "scatter", series: [{ points: [{ x: "a", y: 1 }] }] })],
    ["negative pie", JSON.stringify({ type: "pie", series: [{ points: [{ x: "a", y: -1 }] }] })],
    ["too many points", JSON.stringify({ type: "line", series: [{ points: Array.from({ length: 501 }, (_, i) => ({ x: i, y: i })) }] })],
  ])("rejects %s", (_n, code) => expect("error" in parseChart(code)).toBe(true));
});

describe("niceTicks", () => {
  it("covers the range with round numbers", () => {
    const t = niceTicks(0, 97);
    expect(t[0]).toBeLessThanOrEqual(0);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(97);
    expect(t).toEqual([0, 20, 40, 60, 80, 100]);
  });
  it("copes with a flat range", () => expect(niceTicks(5, 5).length).toBeGreaterThan(1));
});

describe("speech text", () => {
  it("drops code, visuals, links and markup", () => {
    const t = speakable("Here is **bold** and `code` [1].\n```chart\n{}\n```\nSee [docs](https://x.io/a) or https://y.io now. ![img](a.png)");
    expect(t).toBe("Here is bold and code . See docs or now.");
  });
  it("only releases complete sentences while streaming", () => {
    expect(takeSentences("First one. Second is not fini", false)).toEqual({ sentences: ["First one."], rest: "Second is not fini" });
    expect(takeSentences("Done.", false).sentences).toEqual([]); // might continue ("Done.5")
    expect(takeSentences("Done.", true).sentences).toEqual(["Done."]);
    expect(takeSentences("tail without stop", true).sentences).toEqual(["tail without stop"]);
  });
});

describe("interactive sandbox document", () => {
  it("blocks network access with a CSP and embeds the code", () => {
    const d = buildSrcDoc("<button>x</button>", "id1");
    expect(d).toContain("default-src 'none'");
    expect(d).not.toMatch(/connect-src|frame-src \*|form-action \*/);
    expect(d).toContain("<button>x</button>");
  });
});
