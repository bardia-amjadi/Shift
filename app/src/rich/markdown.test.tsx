import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

const html = (t: string) => renderToStaticMarkup(<Markdown text={t} image={(alt) => <i>{alt}</i>} />);

describe("Markdown", () => {
  it("renders headings one level down, paragraphs and emphasis", () => {
    expect(html("# Title\n\nSome **bold**, *italic*, ~~gone~~ and `code`.")).toBe("<h2>Title</h2><p>Some <strong>bold</strong>, <em>italic</em>, <del>gone</del> and <code>code</code>.</p>");
  });
  it("nests lists and renders task lists", () => {
    const out = html("- a\n  - b\n  - c\n- [x] done\n- [ ] todo");
    expect(out).toContain("<ul><li>a<ul><li>b</li><li>c</li></ul></li>");
    expect(out).toContain('<li class="task"><input type="checkbox"');
    expect(out).toContain('aria-label="Done" checked=""');
    expect(out).toContain('aria-label="Not done"');
  });
  it("starts an ordered list at its own number", () => {
    expect(html("3. three\n4. four")).toBe('<ol start="3"><li>three</li><li>four</li></ol>');
  });
  it("renders callouts and plain quotes", () => {
    expect(html("> [!WARNING]\n> Careful here")).toContain('<aside class="callout warning"><b class="callout-title">Warning</b><p>Careful here</p></aside>');
    expect(html("> quoted")).toBe("<blockquote><p>quoted</p></blockquote>");
  });
  it("renders tables with alignment", () => {
    const out = html("| A | B |\n|:--|--:|\n| 1 | 2 |");
    expect(out).toContain('<th style="text-align:left">A</th>');
    expect(out).toContain('<td style="text-align:right">2</td>');
  });
  it("renders rules, links, bare addresses and citations", () => {
    expect(html("---")).toBe("<hr/>");
    expect(html("[site](https://example.org) and https://example.org/x.")).toContain('<a href="https://example.org" target="_blank" rel="noreferrer noopener">site</a>');
    expect(html("see https://example.org/x.")).toContain('href="https://example.org/x"');
    expect(html("a fact [1].")).toContain('<sup class="cite">[1]</sup>');
  });
  it("never turns an unsafe link into a link", () => {
    const out = html("[bad](javascript:alert(1)) <script>x</script>");
    expect(out).not.toContain("<a ");
    expect(out).toContain("&lt;script&gt;");
  });
  it("keeps list text that wraps onto an indented line", () => {
    expect(html("- first line\n  continued")).toContain("first line");
    expect(html("- first line\n  continued")).toContain("continued");
  });
  it("does not read a list into prose with a dash inside", () => {
    expect(html("well - not a list")).toBe("<p>well - not a list</p>");
  });
});
