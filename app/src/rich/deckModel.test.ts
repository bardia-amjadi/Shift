import { describe, expect, it } from "vitest";
import { narrationFor, parseDeck } from "./deckModel";

const ok = (o: unknown) => parseDeck(JSON.stringify(o));

describe("parseDeck", () => {
  it("accepts a deck with every kind of slide", () => {
    const r = ok({ title: "T", slides: [
      { title: "Intro", subtitle: "sub" },
      { title: "Points", bullets: ["a", "b"], notes: "say this" },
      { title: "Chart", chart: { type: "bar", series: [{ name: "s", points: [{ x: "a", y: 1 }] }] } },
      { title: "Diagram", diagram: "flowchart LR\n A-->B" },
      { title: "Image", image: { src: ".shift/screenshots/a.png", alt: "shot" } },
      { title: "Code", code: { lang: "py", text: "print(1)" } },
      { title: "Table", table: { columns: ["A", "B"], rows: [["1", 2], ["3"]] } },
    ] });
    if ("error" in r) throw new Error(r.error);
    expect(r.deck.slides).toHaveLength(7);
    expect(r.deck.slides[6].table?.rows).toEqual([["1", "2"], ["3", ""]]);
    expect(r.deck.slides[4].image?.alt).toBe("shot");
  });

  it.each([
    ["not json", "{", /not valid JSON/],
    ["no slides", { slides: [] }, /no slides/],
    ["slide without title", { slides: [{ bullets: ["x"] }] }, /Slide 1 needs a title/],
    ["two visuals", { slides: [{ title: "x", diagram: "a", code: { text: "b" } }] }, /only one of/],
    ["web image", { slides: [{ title: "x", image: { src: "https://evil.test/a.png" } }] }, /only images from the project/],
    ["protocol-relative image", { slides: [{ title: "x", image: { src: "//evil.test/a.png" } }] }, /only images from the project/],
    ["bad chart", { slides: [{ title: "x", chart: { type: "radar", series: [] } }] }, /Slide 1: Chart type/],
    ["too many bullets", { slides: [{ title: "x", bullets: Array(13).fill("a") }] }, /at most 12 bullets/],
    ["too many slides", { slides: Array.from({ length: 41 }, () => ({ title: "x" })) }, /At most 40/],
    ["huge table", { slides: [{ title: "x", table: { columns: ["a"], rows: Array(31).fill(["1"]) } }] }, /at most 30 rows/],
  ])("rejects %s", (_n, input, msg) => {
    const r = typeof input === "string" ? parseDeck(input) : ok(input);
    expect("error" in r && r.error).toMatch(msg);
  });

  it("falls back to the first slide title for the deck title and trims long text", () => {
    const r = ok({ slides: [{ title: "First", text: "x".repeat(5000) }] });
    if ("error" in r) throw new Error(r.error);
    expect(r.deck.title).toBe("First");
    expect(r.deck.slides[0].text).toHaveLength(2000);
  });
});

describe("narrationFor", () => {
  it("prefers speaker notes and otherwise reads the slide", () => {
    expect(narrationFor({ title: "A", bullets: ["b"], notes: "N" })).toBe("N");
    expect(narrationFor({ title: "A", subtitle: "S", bullets: ["b", "c"] })).toBe("A. S. b. c");
  });
});
