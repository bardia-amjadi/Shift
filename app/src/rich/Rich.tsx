import { useEffect, useState, type ReactNode } from "react";
import type { CoreClient } from "../core/client";
import { Chart } from "./Chart";
import { Deck } from "./Deck";
import { FileCard } from "./FileCard";
import { Diagram } from "./Diagram";
import { ChessGame } from "./Chess";
import { CodeBlock } from "./CodeBlock";
import { Interactive } from "./Interactive";
import { Markdown } from "./Markdown";
import { splitSegments } from "./parse";

/** Shows an image the assistant referenced from its workspace, fetched through the authenticated engine endpoint. */
function WorkspaceImage({ client, taskId, path, alt }: { client: CoreClient; taskId: string; path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null, cancelled = false;
    client.taskImage(taskId, path).then((u) => { if (cancelled) URL.revokeObjectURL(u); else { revoke = u; setUrl(u); } })
      .catch((e) => !cancelled && setErr(e instanceof Error ? e.message : String(e)));
    return () => { cancelled = true; if (revoke) URL.revokeObjectURL(revoke); };
  }, [client, taskId, path]);
  if (err) return <span className="viz-error small">Could not show {path}: {err}</span>;
  if (!url) return <span className="muted small">Loading image…</span>;
  return <a href={url} target="_blank" rel="noreferrer"><img className="shot" src={url} alt={alt} /></a>;
}

export function Rich({ text, client, taskId, onAsk }: { text: string; client: CoreClient; taskId: string; onAsk?: (text: string) => void }) {
  const image = (alt: string, src: string): ReactNode =>
    /^[a-z]+:/i.test(src) || src.startsWith("//") ? <span className="muted small">[image: {alt || src}] (external images are not loaded)</span>
      : <WorkspaceImage client={client} taskId={taskId} path={src} alt={alt} />;
  return (
    <>
      {splitSegments(text).map((seg, i) => {
        if (seg.type === "text") return <Markdown key={i} text={seg.text} image={image} />;
        switch (seg.lang) {
          case "chart": return seg.closed ? <Chart key={i} code={seg.code} /> : <div key={i} className="viz viz-pending">Drawing the chart…</div>;
          case "mermaid": return <Diagram key={i} code={seg.code} closed={seg.closed} />;
          case "file": return <FileCard key={i} code={seg.code} closed={seg.closed} client={client} taskId={taskId} />;
          case "deck": return <Deck key={i} code={seg.code} closed={seg.closed} client={client} taskId={taskId} onAsk={onAsk} />;
          case "chess": return seg.closed ? <ChessGame key={i} code={seg.code} storageKey={`shift.chess.${taskId}.${i}`} onAsk={onAsk} /> : <div key={i} className="viz viz-pending">Setting up the board…</div>;
          case "html": return <Interactive key={i} code={seg.code} closed={seg.closed} />;
          default: return <CodeBlock key={i} code={seg.code} lang={seg.lang} closed={seg.closed} />;
        }
      })}
    </>
  );
}
