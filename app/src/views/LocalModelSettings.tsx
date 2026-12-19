import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient, LocalModelsResponse, PullState } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function gb(bytes: number) {
  return bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(bytes / 1e6)) + " MB";
}

function activePull(p: PullState | undefined) {
  return !!p && !p.done && !p.error && p.status !== "cancelled";
}

export function LocalModelSettings({ client, refresh }: { client: CoreClient; refresh: () => Promise<void> }) {
  const [data, setData] = useState<LocalModelsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const doneSeen = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      const d = await client.localModels();
      setData(d);
      setError(null);
      // A finished download adds a provider and a model: let the rest of the app know once.
      let changed = false;
      for (const p of d.status.pulls) if (p.done && !doneSeen.current.has(p.model)) { doneSeen.current.add(p.model); changed = true; }
      if (changed) void refresh();
    } catch (e) { setError(message(e)); }
  }, [client, refresh]);

  useEffect(() => { void load(); }, [load]);
  const downloading = data?.status.pulls.some(activePull) ?? false;
  useEffect(() => {
    if (!downloading) return;
    const t = setInterval(() => void load(), 1000);
    return () => clearInterval(t);
  }, [downloading, load]);

  async function start(model: string) {
    setBusy(model);
    try { await client.pullModel(model); await load(); } catch (e) { setError(message(e)); } finally { setBusy(null); }
  }
  async function cancel(model: string) {
    try { await client.cancelPull(model); await load(); } catch (e) { setError(message(e)); }
  }
  async function toggleSearch(on: boolean) {
    try { await client.setLightweight({ searchFirst: on }); await load(); } catch (e) { setError(message(e)); }
  }
  async function useWikipedia() {
    try { await client.setSearchSettings({ backend: "wikipedia" }); await load(); } catch (e) { setError(message(e)); }
  }

  const s = data?.status;
  return (
    <section className="card">
      <h2>Local model</h2>
      <p className="muted small">Download a small model that runs on this computer, with no account, no key and no internet needed to chat. Small models are fast but often wrong about facts, so Shift checks the web first when you ask about the world.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      {s && !s.ollamaRunning && (
        <div className="banner" role="status">
          <b>Ollama is not running.</b> Shift downloads models through Ollama, a free program that runs them on your computer. Install it from ollama.com/download, start it, then check again.
          <div className="row"><button onClick={() => void load()}>Check again</button></div>
        </div>
      )}
      {s?.ollamaRunning && <p className="muted small"><span className="badge online">Ollama {s.ollamaVersion}</span> {s.installed.length} model{s.installed.length === 1 ? "" : "s"} installed</p>}

      {s && (
        <div className="local-list">
          {s.catalog.map((m) => {
            const pull = s.pulls.find((p) => p.model === m.name);
            const installed = s.installed.some((n) => n === m.name || n === m.name + ":latest");
            const active = activePull(pull);
            const pct = pull && pull.total > 0 ? Math.min(100, Math.round((pull.completed / pull.total) * 100)) : 0;
            return (
              <div key={m.name} className="local-model">
                <div className="local-head">
                  <b>{m.label}</b> <code>{m.name}</code> <span className="muted small">{m.size}</span>
                  {m.recommended && <span className="badge online">Recommended</span>}
                  <span className="grow" />
                  {installed && !active ? <span className="badge online">Installed</span>
                    : active ? <button onClick={() => void cancel(m.name)}>Cancel</button>
                    : <button className="primary" disabled={!s.ollamaRunning || busy === m.name} onClick={() => void start(m.name)}>{pull?.error || pull?.status === "cancelled" ? "Try again" : "Download"}</button>}
                </div>
                <p className="muted small">{m.note}</p>
                {active && (
                  <div className="local-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Downloading ${m.name}`}>
                    <div style={{ width: `${pct}%` }} />
                    <span className="muted small">{pull!.total > 0 ? `${gb(pull!.completed)} of ${gb(pull!.total)} · ${pct}%` : pull!.status}</span>
                  </div>
                )}
                {pull?.error && <p className="small bad" role="alert">{pull.error}</p>}
                {pull?.done && !pull.error && <p className="small muted">Ready. Pick it from the model list in the chat.</p>}
              </div>
            );
          })}
        </div>
      )}

      <h3>Look things up</h3>
      <label className="check"><input type="checkbox" checked={s?.settings.searchFirst ?? true} onChange={(e) => void toggleSearch(e.target.checked)} /> Search the web first when a small model is asked about the world</label>
      {data && !data.searchConfigured && (
        <div className="banner" role="status">
          Web search is not set up, so small models would answer from memory alone. You can use Wikipedia now (free, no key; good for "what is" and "who is", not for news or prices), or set up Brave or SearXNG in Web search.
          <div className="row"><button className="primary" onClick={() => void useWikipedia()}>Use Wikipedia</button></div>
        </div>
      )}
      {data?.searchConfigured && <p className="muted small">Web search is set up. Search results are shown as a step in the chat so you can see what the answer was based on.</p>}
    </section>
  );
}
