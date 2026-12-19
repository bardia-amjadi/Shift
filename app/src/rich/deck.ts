import { parseChart, type ChartSpec } from "./parse";

export interface Slide {
  title: string; subtitle?: string; bullets: string[]; text?: string; notes?: string;
  chart?: ChartSpec; diagram?: string; image?: { src: string; alt: string };
  code?: { lang: string; text: string }; table?: { columns: string[]; rows: string[][] };
}
export interface Deck { title: string; slides: Slide[] }

export const DECK_LIMITS = { slides: 40, bullets: 12, title: 200, bullet: 400, text: 2000, notes: 2000, diagram: 5000, code: 4000, cols: 8, rows: 30, cell: 200 };

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** Validates model-written deck JSON. Returns an error string instead of throwing so the UI can show the reason. */
export function parseDeck(code: string): { deck: Deck } | { error: string } {
  let raw: unknown;
  try { raw = JSON.parse(code); } catch { return { error: "The presentation data is not valid JSON." }; }
  if (!raw || typeof raw !== "object") return { error: "The presentation data must be an object." };
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.slides) || r.slides.length === 0) return { error: "The presentation has no slides." };
  if (r.slides.length > DECK_LIMITS.slides) return { error: `At most ${DECK_LIMITS.slides} slides are supported.` };
  const slides: Slide[] = [];
  for (const [n, s] of (r.slides as unknown[]).entries()) {
    const o = (s ?? {}) as Record<string, unknown>;
    const at = `Slide ${n + 1}`;
    const title = str(o.title, DECK_LIMITS.title);
    if (!title) return { error: `${at} needs a title.` };
    const slide: Slide = { title, bullets: [] };
    slide.subtitle = str(o.subtitle, DECK_LIMITS.title);
    slide.text = str(o.text, DECK_LIMITS.text);
    slide.notes = str(o.notes, DECK_LIMITS.notes);
    if (o.bullets !== undefined) {
      if (!Array.isArray(o.bullets)) return { error: `${at}: bullets must be a list.` };
      if (o.bullets.length > DECK_LIMITS.bullets) return { error: `${at}: at most ${DECK_LIMITS.bullets} bullets per slide.` };
      slide.bullets = o.bullets.map((b) => str(b, DECK_LIMITS.bullet)).filter((b): b is string => !!b);
    }
    const visuals = ["chart", "diagram", "image", "code", "table"].filter((k) => o[k] !== undefined);
    if (visuals.length > 1) return { error: `${at}: use only one of chart, diagram, image, code or table per slide.` };
    if (o.chart !== undefined) {
      const c = parseChart(JSON.stringify(o.chart));
      if ("error" in c) return { error: `${at}: ${c.error}` };
      slide.chart = c.spec;
    }
    if (o.diagram !== undefined) {
      const d = str(o.diagram, DECK_LIMITS.diagram + 1);
      if (!d || d.length > DECK_LIMITS.diagram) return { error: `${at}: the diagram is empty or longer than ${DECK_LIMITS.diagram} characters.` };
      slide.diagram = d;
    }
    if (o.image !== undefined) {
      const i = (o.image ?? {}) as Record<string, unknown>;
      const src = str(i.src, 500);
      if (!src) return { error: `${at}: the image needs a src.` };
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) return { error: `${at}: only images from the project folder can be used, not web addresses.` };
      slide.image = { src, alt: str(i.alt, 300) ?? title };
    }
    if (o.code !== undefined) {
      const c = (o.code ?? {}) as Record<string, unknown>;
      const text = typeof c.text === "string" ? c.text : "";
      if (!text.trim() || text.length > DECK_LIMITS.code) return { error: `${at}: the code is empty or longer than ${DECK_LIMITS.code} characters.` };
      slide.code = { lang: str(c.lang, 20) ?? "", text };
    }
    if (o.table !== undefined) {
      const t = (o.table ?? {}) as { columns?: unknown; rows?: unknown };
      if (!Array.isArray(t.columns) || t.columns.length === 0 || t.columns.length > DECK_LIMITS.cols) return { error: `${at}: a table needs 1 to ${DECK_LIMITS.cols} columns.` };
      if (!Array.isArray(t.rows) || t.rows.length > DECK_LIMITS.rows) return { error: `${at}: a table can have at most ${DECK_LIMITS.rows} rows.` };
      const cell = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, DECK_LIMITS.cell) : "");
      const columns = t.columns.map(cell);
      const rows: string[][] = [];
      for (const row of t.rows) {
        if (!Array.isArray(row)) return { error: `${at}: every table row must be a list.` };
        rows.push(columns.map((_, j) => cell(row[j])));
      }
      slide.table = { columns, rows };
    }
    slides.push(slide);
  }
  return { deck: { title: str(r.title, DECK_LIMITS.title) ?? slides[0].title, slides } };
}

/** What a narrator says for a slide: the speaker notes if there are any, else the slide's own text. */
export function narrationFor(s: Slide): string {
  if (s.notes) return s.notes;
  return [s.title, s.subtitle, s.text, ...s.bullets].filter(Boolean).join(". ");
}

export function slideSummary(s: Slide, n: number): string {
  return `Slide ${n} (${s.title})`;
}
