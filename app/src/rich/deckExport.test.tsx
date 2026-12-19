import { describe, expect, it } from "vitest";
import { buildDeckHtml, esc } from "./deckExport";
import type { Deck } from "./deckModel";

const evil = `<script>alert(1)</script><img src=x onerror=alert(2)>`;
const deck: Deck = { title: `Deck ${evil}`, slides: [
  { title: `Hello ${evil}`, bullets: [evil, "plain"], notes: evil },
  { title: "Chart", bullets: [], chart: { type: "bar", series: [{ name: "S", points: [{ x: "a", y: 3 }, { x: "b", y: 5 }] }] } },
  { title: "Diagram", bullets: [], diagram: "flowchart LR\nA-->B" },
  { title: "Img", bullets: [], image: { src: "a.png", alt: 'x" onload="evil()' } },
] };
const assets = { diagrams: { "flowchart LR\nA-->B": "<svg><g>diagram</g></svg>" }, images: { "a.png": "data:image/png;base64,AAAA" } };

describe("buildDeckHtml", () => {
  const html = buildDeckHtml(deck, assets);

  it("is one script-free document with a locked-down content security policy", () => {
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(`default-src 'none'`);
    expect(html).not.toMatch(/<(iframe|object|embed|link|base)\b/i);
  });

  it("escapes everything the assistant wrote", () => {
    expect(html).not.toContain("<img src=x onerror");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain('onload="evil()');
  });

  it("contains every slide with its visuals", () => {
    expect((html.match(/class="slide layout-/g) ?? []).length).toBe(4);
    expect(html).toContain("<svg");
    expect(html).toContain("diagram</g>");
    expect(html).toContain("data:image/png;base64,AAAA");
    expect(html).toContain("1 / 4");
  });

  it("escapes text for attributes", () => { expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;"); });
});
