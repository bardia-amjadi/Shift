import { useEffect, useMemo, useState } from "react";
import type { CoreClient, DeliveredFile } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const formatBytes = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

/** Validates a model-written file block. Only a project-relative path is accepted; everything shown comes from the engine, not the block. */
export function parseFileBlock(code: string): { path: string; description?: string } | { error: string } {
  let raw: unknown;
  try { raw = JSON.parse(code); } catch { return { error: "The file block is not valid JSON." }; }
  const r = (raw ?? {}) as { path?: unknown; description?: unknown };
  if (typeof r.path !== "string" || !r.path.trim()) return { error: "The file block has no path." };
  if (/^[a-z][a-z0-9+.-]*:/i.test(r.path) || r.path.startsWith("//") || r.path.includes("..")) return { error: "Only files inside the project can be offered." };
  return { path: r.path.trim(), description: typeof r.description === "string" ? r.description.slice(0, 300) : undefined };
}

/** A download card for a file the assistant made. Name and size are looked up from the engine, so a made-up block cannot show made-up facts. */
export function FileCard({ code, closed, client, taskId }: { code: string; closed: boolean; client: CoreClient; taskId: string }) {
  const parsed = useMemo(() => (closed ? parseFileBlock(code) : null), [code, closed]);
  const [info, setInfo] = useState<DeliveredFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const path = parsed && "path" in parsed ? parsed.path : null;

  useEffect(() => {
    if (!path) return;
    let live = true;
    client.fileInfo(taskId, path).then((i) => { if (live) setInfo(i); }, (e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [client, taskId, path]);

  if (!closed) return <div className="viz viz-pending">Preparing the file…</div>;
  if (!parsed || "error" in parsed) return <div className="viz viz-error" role="alert"><div className="viz-title">File could not be offered: {parsed && "error" in parsed ? parsed.error : ""}</div></div>;

  async function download() {
    if (!info) return;
    setBusy(true); setError(null);
    try {
      const blob = await client.downloadFile(taskId, info.path);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = info.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setSaved(true);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }

  return (
    <div className="filecard" role="group" aria-label={`File: ${info?.name ?? parsed.path}`}>
      <span className="fileicon" aria-hidden>{(info?.name ?? parsed.path).toLowerCase().endsWith(".zip") ? "🗜" : "📄"}</span>
      <div className="fileinfo">
        <strong>{info?.name ?? parsed.path.split("/").pop()}</strong>
        <span className="muted small">
          {info ? `${formatBytes(info.bytes)}${info.files ? ` · ${info.files} files` : ""}` : error ? "" : "Checking…"}
          {parsed.description ? ` · ${parsed.description}` : ""}
        </span>
        <span className="muted small">In the project folder: <code>{parsed.path}</code></span>
        {error && <span className="viz-error small" role="alert">{error}</span>}
      </div>
      <button className="primary" disabled={!info || busy} onClick={() => void download()}>{busy ? "Preparing…" : saved ? "Download again" : "Download"}</button>
    </div>
  );
}
