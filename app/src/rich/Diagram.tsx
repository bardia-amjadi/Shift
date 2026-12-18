import { useEffect, useRef, useState } from "react";

let counter = 0;
const isDark = () => {
  const t = document.documentElement.getAttribute("data-theme");
  return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
};

/** Mermaid is loaded only when a diagram appears. securityLevel "strict" makes Mermaid sanitize labels and refuse scripts/links. */
export function Diagram({ code, closed }: { code: string; closed: boolean }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dark, setDark] = useState(isDark);
  const id = useRef(`shift-mmd-${++counter}`);

  useEffect(() => {
    const update = () => setDark(isDark());
    const obs = new MutationObserver(update);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", update);
    return () => { obs.disconnect(); mq.removeEventListener("change", update); };
  }, []);

  useEffect(() => {
    if (!closed) return;
    let cancelled = false;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "neutral", fontFamily: "inherit" });
        const out = await mermaid.render(`${id.current}-${Math.random().toString(36).slice(2, 7)}`, code);
        if (!cancelled) { setSvg(out.svg); setError(null); }
      } catch (e) {
        if (!cancelled) { setError(e instanceof Error ? e.message.split("\n")[0] : "Invalid diagram."); setSvg(null); }
      }
    })();
    return () => { cancelled = true; };
  }, [code, closed, dark]);

  if (!closed) return <div className="viz viz-pending">Drawing the diagram…</div>;
  if (error) return <div className="viz viz-error" role="alert"><div className="viz-title">Diagram could not be drawn: {error}</div><pre>{code}</pre></div>;
  if (!svg) return <div className="viz viz-pending">Drawing the diagram…</div>;
  // Mermaid output has been sanitized by Mermaid itself (securityLevel strict).
  return <figure className="viz diagram" aria-label="Diagram" dangerouslySetInnerHTML={{ __html: svg }} />;
}
