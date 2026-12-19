import { useMemo, useState } from "react";
import { niceTicks, parseChart, type ChartSpec } from "./parse";

const W = 640, H = 340, M = { l: 56, r: 16, t: 16, b: 48 };
const fmt = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`);

export function Chart({ code }: { code: string }) {
  const parsed = useMemo(() => parseChart(code), [code]);
  if ("error" in parsed) return <ChartError message={parsed.error} code={code} />;
  return <ChartView spec={parsed.spec} />;
}

function ChartError({ message, code }: { message: string; code: string }) {
  return (
    <div className="viz viz-error" role="alert">
      <div className="viz-title">Chart could not be drawn: {message}</div>
      <pre>{code}</pre>
    </div>
  );
}

export function ChartView({ spec }: { spec: ChartSpec }) {
  const [off, setOff] = useState<Set<number>>(new Set());
  const [hover, setHover] = useState<string | null>(null);
  const toggle = (i: number) => setOff((o) => { const n = new Set(o); if (n.has(i)) n.delete(i); else if (n.size < spec.series.length - 1) n.add(i); return n; });
  const shown = spec.series.map((s, i) => ({ s, i })).filter(({ i }) => !off.has(i));
  const color = (i: number) => `var(--c${(i % 6) + 1})`;
  const summary = `${spec.type} chart${spec.title ? `: ${spec.title}` : ""}. ` + spec.series.map((s) => `${s.name}: ${s.points.map((p) => `${p.x} ${fmt(p.y)}`).join(", ")}`).join(". ");

  return (
    <figure className="viz chart">
      {spec.title && <figcaption className="viz-title">{spec.title}</figcaption>}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="chart-svg">
        {spec.type === "pie" ? <Pie spec={spec} color={color} hover={hover} setHover={setHover} /> : <Cartesian spec={spec} shown={shown} color={color} hover={hover} setHover={setHover} />}
      </svg>
      {(spec.series.length > 1) && (
        <div className="legend">
          {spec.series.map((s, i) => (
            <button key={i} type="button" className={off.has(i) ? "off" : ""} aria-pressed={!off.has(i)} onClick={() => toggle(i)}>
              <i style={{ background: color(i) }} />{s.name}
            </button>
          ))}
        </div>
      )}
      <div className="viz-readout" aria-live="polite">{hover ?? "Hover a point or tap a legend entry to explore."}</div>
    </figure>
  );
}

interface CProps { spec: ChartSpec; color: (i: number) => string; hover: string | null; setHover: (s: string | null) => void }

function Pie({ spec, color, setHover }: CProps) {
  const pts = spec.series[0].points;
  const total = pts.reduce((a, p) => a + p.y, 0) || 1;
  const cx = 200, cy = H / 2, r = 120;
  let a0 = -Math.PI / 2;
  return (
    <g>
      {pts.map((p, i) => {
        const a1 = a0 + (p.y / total) * Math.PI * 2;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0), x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        const d = p.y / total >= 0.9999 ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0` : `M ${cx} ${cy} L ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} Z`;
        a0 = a1;
        const label = `${p.x}: ${fmt(p.y)} (${((p.y / total) * 100).toFixed(1)}%)`;
        return (
          <path key={i} d={d} fill={color(i)} stroke="var(--bg)" strokeWidth={2} tabIndex={0}
            onMouseEnter={() => setHover(label)} onFocus={() => setHover(label)} onMouseLeave={() => setHover(null)}><title>{label}</title></path>
        );
      })}
      <g transform="translate(350 40)">
        {pts.slice(0, 12).map((p, i) => (
          <g key={i} transform={`translate(0 ${i * 22})`}><rect width={12} height={12} rx={3} fill={color(i)} /><text x={20} y={11} className="axis-text">{String(p.x).slice(0, 28)} · {((p.y / total) * 100).toFixed(1)}%</text></g>
        ))}
      </g>
    </g>
  );
}

function Cartesian({ spec, shown, color, setHover }: CProps & { shown: { s: ChartSpec["series"][number]; i: number }[] }) {
  const numericX = spec.type === "scatter" || shown.every(({ s }) => s.points.every((p) => typeof p.x === "number"));
  const labels = numericX ? [] : [...new Set(spec.series.flatMap((s) => s.points.map((p) => String(p.x))))];
  const ys = shown.flatMap(({ s }) => s.points.map((p) => p.y));
  const yMin = spec.type === "bar" ? Math.min(0, ...ys) : Math.min(...ys), yMax = Math.max(...ys);
  const yt = niceTicks(yMin, yMax);
  const y0 = yt[0], y1 = yt[yt.length - 1];
  const pw = W - M.l - M.r, ph = H - M.t - M.b;
  const sy = (v: number) => M.t + ph - ((v - y0) / (y1 - y0 || 1)) * ph;
  const xs = numericX ? spec.series.flatMap((s) => s.points.map((p) => Number(p.x))) : [];
  const xt = numericX ? niceTicks(Math.min(...xs), Math.max(...xs)) : [];
  const sx = numericX
    ? (v: string | number) => M.l + ((Number(v) - xt[0]) / (xt[xt.length - 1] - xt[0] || 1)) * pw
    : (v: string | number) => M.l + ((labels.indexOf(String(v)) + 0.5) / labels.length) * pw;
  const band = numericX ? 0 : pw / labels.length;
  const showEvery = Math.ceil(labels.length / 10);

  return (
    <g>
      {yt.map((t) => (
        <g key={t}><line x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} className="grid" /><text x={M.l - 8} y={sy(t) + 4} textAnchor="end" className="axis-text">{fmt(t)}</text></g>
      ))}
      {numericX
        ? xt.map((t) => <text key={t} x={sx(t)} y={H - M.b + 18} textAnchor="middle" className="axis-text">{fmt(t)}</text>)
        : labels.map((l, i) => i % showEvery === 0 && <text key={l} x={M.l + (i + 0.5) * band} y={H - M.b + 18} textAnchor="middle" className="axis-text">{l.slice(0, 14)}</text>)}
      {spec.xLabel && <text x={M.l + pw / 2} y={H - 8} textAnchor="middle" className="axis-title">{spec.xLabel}</text>}
      {spec.yLabel && <text transform={`translate(14 ${M.t + ph / 2}) rotate(-90)`} textAnchor="middle" className="axis-title">{spec.yLabel}</text>}
      <line x1={M.l} x2={W - M.r} y1={sy(Math.max(0, y0))} y2={sy(Math.max(0, y0))} className="axis" />

      {spec.type === "bar" && shown.map(({ s, i }, k) => {
        const bw = Math.max(2, (band * 0.8) / shown.length);
        return s.points.map((p, j) => {
          const cx = sx(p.x) - (band * 0.8) / 2 + bw * k;
          const yy = sy(p.y), base = sy(Math.max(0, y0));
          const label = `${s.name}, ${p.x}: ${fmt(p.y)}`;
          return <rect key={`${i}-${j}`} x={cx} y={Math.min(yy, base)} width={bw - 1} height={Math.abs(base - yy)} rx={2} fill={color(i)} tabIndex={0}
            onMouseEnter={() => setHover(label)} onFocus={() => setHover(label)} onMouseLeave={() => setHover(null)}><title>{label}</title></rect>;
        });
      })}
      {spec.type === "line" && shown.map(({ s, i }) => {
        const pts = [...s.points].sort((a, b) => (numericX ? Number(a.x) - Number(b.x) : labels.indexOf(String(a.x)) - labels.indexOf(String(b.x))));
        return (
          <g key={i}>
            <polyline fill="none" stroke={color(i)} strokeWidth={2.5} strokeLinejoin="round" points={pts.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")} />
            {pts.map((p, j) => { const label = `${s.name}, ${p.x}: ${fmt(p.y)}`; return <circle key={j} cx={sx(p.x)} cy={sy(p.y)} r={4} fill={color(i)} stroke="var(--bg)" strokeWidth={1.5} tabIndex={0}
              onMouseEnter={() => setHover(label)} onFocus={() => setHover(label)} onMouseLeave={() => setHover(null)}><title>{label}</title></circle>; })}
          </g>
        );
      })}
      {spec.type === "scatter" && shown.map(({ s, i }) => s.points.map((p, j) => {
        const label = `${s.name}: (${fmt(Number(p.x))}, ${fmt(p.y)})`;
        return <circle key={`${i}-${j}`} cx={sx(p.x)} cy={sy(p.y)} r={5} fill={color(i)} fillOpacity={0.8} stroke="var(--bg)" tabIndex={0}
          onMouseEnter={() => setHover(label)} onFocus={() => setHover(label)} onMouseLeave={() => setHover(null)}><title>{label}</title></circle>;
      }))}
    </g>
  );
}
