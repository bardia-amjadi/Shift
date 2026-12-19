import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CoreClient } from "../core/client";
import { loadVoiceSettings, voiceSupport } from "../voice/useVoice";
import { providerSpeaker, systemSpeaker, type Speaker } from "../voice/engines";
import { Chart } from "./Chart";
import { Diagram, renderMermaid } from "./Diagram";
import { narrationFor, parseDeck, slideSummary, type Deck as DeckData } from "./deckModel";
import { buildDeckHtml, type ExportAssets } from "./deckExport";
import { speakable, takeSentences } from "./parse";
import { SlideView, type SlideVisuals } from "./Slide";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(b); });
}

/** Collects everything the export needs from live sources: rendered diagrams and the project's images as data URLs. */
async function gatherAssets(deck: DeckData, client: CoreClient, taskId: string): Promise<ExportAssets> {
  const assets: ExportAssets = { diagrams: {}, images: {} };
  for (const s of deck.slides) {
    if (s.diagram && !(s.diagram in assets.diagrams)) {
      try { assets.diagrams[s.diagram] = await renderMermaid(s.diagram, false); } catch { /* shown as an error box */ }
    }
    if (s.image && !(s.image.src in assets.images)) {
      try {
        const url = await client.taskImage(taskId, s.image.src);
        try { assets.images[s.image.src] = await blobToDataUrl(await (await fetch(url)).blob()); } finally { URL.revokeObjectURL(url); }
      } catch { /* shown as an error box */ }
    }
  }
  return assets;
}

interface Props { code: string; closed: boolean; client: CoreClient; taskId: string; onAsk?: (text: string) => void }

export function Deck({ code, closed, client, taskId, onAsk }: Props) {
  const parsed = useMemo(() => (closed ? parseDeck(code) : null), [code, closed]);
  if (!closed) return <div className="viz viz-pending">Preparing the presentation…</div>;
  if (!parsed || "error" in parsed) {
    return <div className="viz viz-error" role="alert"><div className="viz-title">Presentation could not be shown: {parsed && "error" in parsed ? parsed.error : ""}</div><pre>{code}</pre></div>;
  }
  return <DeckViewer deck={parsed.deck} client={client} taskId={taskId} onAsk={onAsk} />;
}

function DeckViewer({ deck, client, taskId, onAsk }: { deck: DeckData; client: CoreClient; taskId: string; onAsk?: (text: string) => void }) {
  const [i, setI] = useState(0);
  const [presenting, setPresenting] = useState(false);
  const [narrating, setNarrating] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [exporting, setExporting] = useState<null | "html" | "pdf">(null);
  const [saved, setSaved] = useState<{ path: string; url?: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const total = deck.slides.length;
  const slide = deck.slides[i];
  const canSpeak = voiceSupport().speak;

  const visuals = useMemo<SlideVisuals>(() => ({
    chart: (spec) => <Chart code={JSON.stringify(spec)} />,
    diagram: (c) => <Diagram code={c} closed />,
    image: (src, alt) => <DeckImage client={client} taskId={taskId} src={src} alt={alt} />,
  }), [client, taskId]);

  const go = useCallback((n: number) => setI(Math.min(Math.max(n, 0), total - 1)), [total]);

  const getSpeaker = () => {
    if (!speakerRef.current) {
      const st = loadVoiceSettings();
      speakerRef.current = st.engine === "provider" ? providerSpeaker(client, st, () => undefined, (m) => setError(m)) : systemSpeaker(st, () => undefined);
    }
    return speakerRef.current;
  };
  const stopSpeaking = useCallback(() => { speakerRef.current?.cancel(); }, []);

  // Narration: speak the current slide, then move on when the speaker is idle again. Pausing cancels speech; resuming re-reads the slide.
  useEffect(() => {
    if (!narrating) return;
    const sp = getSpeaker();
    sp.cancel();
    const { sentences } = takeSentences(speakable(narrationFor(slide)), true);
    sentences.forEach((s) => sp.speak(s));
    let idle = 0;
    const t = setInterval(() => {
      idle = sp.busy() ? 0 : idle + 1;
      if (idle >= 3) { clearInterval(t); if (i < total - 1) setI(i + 1); else setNarrating(false); }
    }, 300);
    return () => { clearInterval(t); sp.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrating, i]);

  useEffect(() => () => stopSpeaking(), [stopSpeaking]);

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setPresenting(false); setNarrating(false); }
      else if (e.key === "ArrowRight" || e.key === "PageDown") go(i + 1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") go(i - 1);
      else if (e.key === " ") { e.preventDefault(); if (canSpeak) setNarrating((n) => !n); else go(i + 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenting, i, go, canSpeak]);

  function ask() {
    setNarrating(false);
    setPresenting(false);
    onAsk?.(`About ${slideSummary(slide, i + 1)}: `);
  }

  async function exportAs(format: "html" | "pdf") {
    setExporting(format); setError(null); setSaved(null);
    try {
      const html = buildDeckHtml(deck, await gatherAssets(deck, client, taskId));
      const r = await client.exportDocument(taskId, deck.title, format, html);
      const url = format === "html" ? URL.createObjectURL(new Blob([html], { type: "text/html" })) : undefined;
      setSaved({ path: r.path, url, name: `${deck.title}.html` });
    } catch (e) { setError(message(e)); }
    finally { setExporting(null); }
  }

  const nav = (
    <div className="deck-nav">
      <button type="button" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous slide">‹</button>
      <span className="deck-count" aria-live="polite">{i + 1} / {total}</span>
      <button type="button" onClick={() => go(i + 1)} disabled={i === total - 1} aria-label="Next slide">›</button>
      <span className="deck-dots" role="tablist" aria-label="Slides">
        {deck.slides.map((s, n) => <button key={n} type="button" role="tab" aria-selected={n === i} aria-label={`Go to slide ${n + 1}: ${s.title}`} className={n === i ? "on" : ""} onClick={() => go(n)} />)}
      </span>
    </div>
  );

  return (
    <div ref={root} className={`deck${presenting ? " presenting" : ""}`} aria-label={`Presentation: ${deck.title}`}>
      <div className="deck-head">
        <strong className="deck-title">{deck.title}</strong>
        <span className="grow" />
        {!presenting && <button type="button" className="primary small-btn" onClick={() => { setPresenting(true); }}>Present</button>}
        {presenting && <button type="button" onClick={() => { setPresenting(false); setNarrating(false); }}>Exit</button>}
      </div>
      <SlideView slide={slide} visuals={visuals} index={i} total={total} />
      {nav}
      <div className="deck-actions">
        {canSpeak && (
          <button type="button" aria-pressed={narrating} onClick={() => setNarrating((n) => !n)}>{narrating ? "Pause narration" : "Narrate"}</button>
        )}
        {onAsk && <button type="button" onClick={ask}>Ask about this slide</button>}
        {slide.notes && <button type="button" aria-pressed={showNotes} onClick={() => setShowNotes((v) => !v)}>Notes</button>}
        {!presenting && (
          <>
            <span className="grow" />
            <button type="button" disabled={!!exporting} onClick={() => void exportAs("html")}>{exporting === "html" ? "Saving…" : "Save as HTML"}</button>
            <button type="button" disabled={!!exporting} onClick={() => void exportAs("pdf")}>{exporting === "pdf" ? "Making PDF…" : "Save as PDF"}</button>
          </>
        )}
      </div>
      {showNotes && slide.notes && <p className="deck-notes">{slide.notes}</p>}
      {saved && (
        <p className="deck-saved small" role="status">
          Saved to <code>{saved.path}</code> in the project folder.
          {saved.url && <> <a href={saved.url} download={saved.name}>Download a copy</a></>}
        </p>
      )}
      {error && <p className="viz-error small" role="alert">{error}</p>}
    </div>
  );
}

function DeckImage({ client, taskId, src, alt }: { client: CoreClient; taskId: string; src: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null, cancelled = false;
    client.taskImage(taskId, src).then((u) => { if (cancelled) URL.revokeObjectURL(u); else { revoke = u; setUrl(u); } }).catch((e) => !cancelled && setErr(message(e)));
    return () => { cancelled = true; if (revoke) URL.revokeObjectURL(revoke); };
  }, [client, taskId, src]);
  if (err) return <span className="viz-error small">Could not show {src}: {err}</span>;
  return url ? <img className="shot" src={url} alt={alt} /> : <span className="muted small">Loading image…</span>;
}
