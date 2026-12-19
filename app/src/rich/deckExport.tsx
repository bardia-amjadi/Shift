import { renderToStaticMarkup } from "react-dom/server";
import appCss from "../styles.css?raw";
import { ChartView } from "./Chart";
import type { Deck } from "./deckModel";
import { SlideView, type SlideVisuals } from "./Slide";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export interface ExportAssets {
  /** Mermaid source to rendered SVG (already sanitized by Mermaid). */
  diagrams: Record<string, string>;
  /** Project-relative image path to a data: URL. */
  images: Record<string, string>;
}

const EXPORT_CSS = `
html, body { height: auto; background: #e5e7eb; }
body { margin: 0; padding: 24px 0; }
.deck-export { display: flex; flex-direction: column; align-items: center; gap: 24px; }
.deck-export .slide-frame { width: min(1280px, 96vw); box-shadow: 0 2px 14px rgba(0,0,0,.18); border-radius: 10px; overflow: hidden; }
.viz-readout, .legend button { pointer-events: none; }
.viz-readout { display: none; }
@page { size: 1280px 720px; margin: 0; }
@media print {
  html, body { background: #fff; padding: 0; margin: 0; }
  .deck-export { display: block; }
  .deck-export .slide-frame { width: 1280px; height: 720px; border-radius: 0; box-shadow: none; break-after: page; page-break-after: always; }
  .deck-export .slide-frame:last-child { break-after: auto; page-break-after: auto; }
}
`;

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

export function staticVisuals(assets: ExportAssets): SlideVisuals {
  return {
    chart: (spec) => <ChartView spec={spec} />,
    diagram: (code) => assets.diagrams[code]
      ? <figure className="viz diagram" dangerouslySetInnerHTML={{ __html: assets.diagrams[code] }} />
      : <div className="viz viz-error">Diagram could not be drawn.</div>,
    image: (src, alt) => assets.images[src] ? <img className="shot" src={assets.images[src]} alt={alt} /> : <div className="viz viz-error">Image not available: {alt}</div>,
  };
}

/** One self-contained, script-free HTML document: all slides in order, light theme, 16:9 pages when printed. */
export function buildDeckHtml(deck: Deck, assets: ExportAssets): string {
  const visuals = staticVisuals(assets);
  const body = renderToStaticMarkup(
    <main className="deck-export">
      {deck.slides.map((s, i) => <SlideView key={i} slide={s} visuals={visuals} index={i} total={deck.slides.length} />)}
    </main>,
  );
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(deck.title)}</title>
<style>${appCss}</style>
<style>${EXPORT_CSS}</style>
</head>
<body>
${body}
</body>
</html>
`;
}
