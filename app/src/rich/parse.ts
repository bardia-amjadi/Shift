/** Splits an assistant reply into prose and fenced blocks. Unclosed fences (still streaming) are kept as code, never rendered as visuals. */
export type Segment =
  | { type: "text"; text: string }
  | { type: "code"; lang: string; code: string; closed: boolean };

export function splitSegments(input: string): Segment[] {
  const out: Segment[] = [];
  const lines = input.split("\n");
  let buf: string[] = [];
  let fence: { lang: string; marker: string; lines: string[] } | null = null;
  const flush = () => { const t = buf.join("\n"); if (t.trim()) out.push({ type: "text", text: t }); buf = []; };

  for (const line of lines) {
    if (!fence) {
      const m = /^\s{0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)[^`]*$/.exec(line);
      if (m) { flush(); fence = { lang: m[2].toLowerCase(), marker: m[1], lines: [] }; }
      else buf.push(line);
    } else {
      const closing = new RegExp(`^\\s{0,3}${fence.marker[0] === "`" ? "`" : "~"}{${fence.marker.length},}\\s*$`);
      if (closing.test(line)) { out.push({ type: "code", lang: fence.lang, code: fence.lines.join("\n"), closed: true }); fence = null; }
      else fence.lines.push(line);
    }
  }
  if (fence) out.push({ type: "code", lang: fence.lang, code: fence.lines.join("\n"), closed: false });
  else flush();
  return out;
}

export type ChartType = "bar" | "line" | "pie" | "scatter";
export interface ChartPoint { x: string | number; y: number }
export interface ChartSeries { name: string; points: ChartPoint[] }
export interface ChartSpec { type: ChartType; title?: string; xLabel?: string; yLabel?: string; series: ChartSeries[] }

/** Validates model-written chart JSON. Returns an error string instead of throwing so the UI can show the reason. */
export function parseChart(code: string): { spec: ChartSpec } | { error: string } {
  let raw: unknown;
  try { raw = JSON.parse(code); } catch { return { error: "The chart data is not valid JSON." }; }
  if (!raw || typeof raw !== "object") return { error: "The chart data must be an object." };
  const r = raw as Record<string, unknown>;
  if (!["bar", "line", "pie", "scatter"].includes(String(r.type))) return { error: "Chart type must be bar, line, pie or scatter." };
  if (!Array.isArray(r.series) || r.series.length === 0) return { error: "The chart has no series." };
  if (r.series.length > 8) return { error: "At most 8 series are supported." };
  const series: ChartSeries[] = [];
  for (const s of r.series as unknown[]) {
    const o = s as { name?: unknown; points?: unknown };
    if (!o || !Array.isArray(o.points) || o.points.length === 0) return { error: "Every series needs points." };
    if (o.points.length > 500) return { error: "At most 500 points per series are supported." };
    const points: ChartPoint[] = [];
    for (const p of o.points as unknown[]) {
      const q = p as { x?: unknown; y?: unknown };
      if (typeof q?.y !== "number" || !Number.isFinite(q.y)) return { error: "Every point needs a numeric y." };
      if (typeof q.x !== "string" && !(typeof q.x === "number" && Number.isFinite(q.x))) return { error: "Every point needs an x (text or number)." };
      points.push({ x: q.x, y: q.y });
    }
    series.push({ name: typeof o.name === "string" && o.name ? o.name : `Series ${series.length + 1}`, points });
  }
  const type = r.type as ChartType;
  if (type === "scatter" && series.some((s) => s.points.some((p) => typeof p.x !== "number"))) return { error: "Scatter charts need numeric x values." };
  if (type === "pie" && series[0].points.some((p) => p.y < 0)) return { error: "Pie charts cannot have negative values." };
  return { spec: { type, title: str(r.title), xLabel: str(r.xLabel), yLabel: str(r.yLabel), series } };
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Nice round axis ticks that cover [min, max]. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) { max = min + 1; }
  const span = max - min;
  const raw = span / count;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.5 && ticks.length < 12; v += step) ticks.push(Math.round(v / step * 1e6) / 1e6 * step);
  return ticks;
}

/** What should be spoken aloud: prose only, without code, visuals, links or markdown marks. */
export function speakable(input: string): string {
  return splitSegments(input)
    .filter((s): s is Extract<Segment, { type: "text" }> => s.type === "text")
    .map((s) => s.text)
    .join("\n")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\[\d+\]/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Takes complete sentences off the front of `text`; the rest waits for more streamed text. */
export function takeSentences(text: string, final: boolean): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = text;
  const re = /^(.+?[.!?؟。！？])(\s+|$)/s;
  for (;;) {
    const m = re.exec(rest);
    if (!m || (!final && m[0].length === rest.length && !/\s$/.test(rest))) break;
    sentences.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  if (final && rest.trim()) { sentences.push(rest.trim()); rest = ""; }
  return { sentences: sentences.filter(Boolean), rest };
}
