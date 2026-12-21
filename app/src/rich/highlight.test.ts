import { describe, expect, it } from "vitest";
import { highlight } from "./highlight";

const flat = (code: string, lang: string) => highlight(code, lang).flat();
const kinds = (code: string, lang: string) => flat(code, lang).filter((t) => t.kind).map((t) => `${t.kind}:${t.text}`);

describe("highlight", () => {
  it("colours keywords, strings, numbers and comments in JavaScript", () => {
    expect(kinds('const x = "hi"; // note\nreturn 42;', "js")).toEqual(["kw:const", 'str:"hi"', "com:// note", "kw:return", "num:42"]);
  });
  it("handles Python hash comments and function calls", () => {
    expect(kinds("def f(x):\n    # why\n    return len(x)", "python")).toEqual(["kw:def", "fn:f", "com:# why", "kw:return", "fn:len"]);
  });
  it("does not treat a hash as a comment in languages without them", () => {
    expect(kinds("a # b", "js")).toEqual([]);
  });
  it("marks JSON keys apart from values", () => {
    expect(kinds('{"a": "b", "n": 3, "ok": true}', "json")).toEqual(['key:"a"', 'str:"b"', 'key:"n"', "num:3", 'key:"ok"', "kw:true"]);
  });
  it("colours added and removed lines in a diff", () => {
    const l = highlight("+new\n-old\n same", "diff");
    expect(l.map((x) => x[0].kind)).toEqual(["add", "del", ""]);
  });
  it("keeps every character: the tokens join back to the input", () => {
    const code = "if (a < b) {\n  /* block\n  comment */ run('x\\'y');\n}";
    for (const lang of ["js", "ts", "cs"]) expect(highlight(code, lang).map((l) => l.map((t) => t.text).join("")).join("\n")).toBe(code);
    const sh = 'echo "a b" # c\ngit status';
    expect(highlight(sh, "bash").map((l) => l.map((t) => t.text).join("")).join("\n")).toBe(sh);
  });
  it("leaves unknown languages as plain lines", () => {
    expect(highlight("a\nb", "zzz")).toEqual([[{ kind: "", text: "a" }], [{ kind: "", text: "b" }]]);
  });
  it("highlights multi-line block comments", () => {
    const toks = highlight("/* a\nb */ x", "js");
    expect(toks[0][0]).toEqual({ kind: "com", text: "/* a" });
    expect(toks[1][0]).toEqual({ kind: "com", text: "b */" });
  });
});
