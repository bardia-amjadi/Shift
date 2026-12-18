import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Runs model-written HTML in a sandboxed iframe: scripts allowed, but no same-origin access (so no access to the app,
 * its storage or the engine token), and a CSP that blocks every network request, form post, frame and navigation.
 */
export function buildSrcDoc(code: string, id: string): string {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:";
  const reporter = `<script>(function(){function r(){parent.postMessage({shiftFrame:"${id}",h:document.documentElement.scrollHeight},"*")}addEventListener("load",r);new ResizeObserver(r).observe(document.documentElement)})();<\/script>`;
  const base = `<style>html,body{margin:0;padding:12px;font-family:system-ui,sans-serif;color:#1c1b1a;background:transparent}</style>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">${base}</head><body>${code}${reporter}</body></html>`;
}

export function Interactive({ code, closed }: { code: string; closed: boolean }) {
  const id = useRef(`f${Math.random().toString(36).slice(2, 9)}`).current;
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  const [showCode, setShowCode] = useState(false);
  const [run, setRun] = useState(0);
  const srcDoc = useMemo(() => buildSrcDoc(code, id), [code, id]);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow) return;
      const d = e.data as { shiftFrame?: string; h?: number };
      if (d?.shiftFrame === id && typeof d.h === "number") setHeight(Math.min(640, Math.max(120, Math.ceil(d.h) + 8)));
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [id]);

  if (!closed) return <div className="viz viz-pending">Building the interactive view…</div>;
  return (
    <figure className="viz interactive">
      <div className="viz-bar">
        <span className="muted small">Interactive · runs in a sandbox with no network access</span>
        <span className="grow" />
        <button type="button" onClick={() => setRun((n) => n + 1)}>Reset</button>
        <button type="button" onClick={() => setShowCode((s) => !s)} aria-pressed={showCode}>{showCode ? "Hide code" : "Show code"}</button>
      </div>
      <iframe key={run} ref={ref} title="Interactive visualization" sandbox="allow-scripts" srcDoc={srcDoc} style={{ height }} referrerPolicy="no-referrer" />
      {showCode && <pre className="viz-code">{code}</pre>}
    </figure>
  );
}
