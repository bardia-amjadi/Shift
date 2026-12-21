import { useCallback, useEffect, useState } from "react";
import type { CoreClient, SearchSettings } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function WebSearchSettings({ client }: { client: CoreClient }) {
  const [settings, setSettings] = useState<SearchSettings | null>(null);
  const [backend, setBackend] = useState<SearchSettings["backend"]>("none");
  const [searxng, setSearxng] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await client.searchSettings();
      setSettings(s); setBackend(s.backend); setSearxng(s.searxngUrl ?? "");
    } catch (e) { setError(message(e)); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const s = await client.setSearchSettings({ backend, searxngUrl: backend === "searxng" ? searxng.trim() : undefined, apiKey: apiKey.trim() || undefined });
      setSettings(s); setApiKey(""); setEditing(false); setError(null);
    } catch (err) { setError(message(err)); }
  }

  async function auto() {
    try { setSettings(await client.setSearchSettings({ backend: "wikipedia" })); setEditing(false); setError(null); } catch (err) { setError(message(err)); }
  }

  const show = editing || (settings !== null && !settings.configured);
  return (
    <section className="card">
      <h2>Web search</h2>
      <p className="muted small">When a question needs current information, Shift searches the web and reads the pages itself. Choose where searches go. Shift does not scrape search engines.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      {settings?.configured && !editing && (
        <div className="row">
          <span className="badge online">{settings.backend === "brave" ? "Brave Search" : settings.backend === "tavily" ? "Tavily" : settings.backend === "wikipedia" ? "Wikipedia" : "SearXNG"}</span>
          <span className="muted small">{settings.backend === "searxng" ? settings.searxngUrl : settings.backend === "wikipedia" ? "no key needed" : "API key saved"}</span>
          <span className="grow" />
          <button onClick={() => setEditing(true)}>Change</button>
        </div>
      )}
      {settings && !settings.configured && (
        <div className="banner" role="status">
          Web search is not set up. The quickest fix is one click, with no account and no key.
          <div className="row"><button className="primary" onClick={() => void auto()}>Set up automatically (Wikipedia)</button></div>
          <p className="muted small">Wikipedia answers "what is" and "who is" questions. For news and prices, set up Tavily, Brave or SearXNG below. The guide above explains how.</p>
        </div>
      )}
      {show && (
        <form className="form" onSubmit={save}>
          <label>Search service
            <select value={backend} onChange={(e) => setBackend(e.target.value as typeof backend)} aria-label="Search backend">
              <option value="none">Not set up (no web search)</option>
              <option value="tavily">Tavily (built for AI, free monthly allowance, needs a key)</option>
              <option value="brave">Brave Search API (needs a key and a card)</option>
              <option value="searxng">SearXNG (your own server)</option>
              <option value="wikipedia">Wikipedia only (no key; encyclopedia lookups, not news)</option>
            </select>
          </label>
          {(backend === "brave" || backend === "tavily") && <label>API key {settings?.hasKey && <span className="muted">(saved; leave empty to keep)</span>}
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" aria-label={backend === "tavily" ? "Tavily API key" : "Brave API key"} /></label>}
          {backend === "searxng" && <label>Server address
            <input value={searxng} onChange={(e) => setSearxng(e.target.value)} placeholder="http://localhost:8080" aria-label="SearXNG address" /></label>}
          <div className="row">
            <button className="primary" type="submit">Save</button>
            {editing && <button type="button" onClick={() => setEditing(false)}>Cancel</button>}
          </div>
        </form>
      )}
    </section>
  );
}
