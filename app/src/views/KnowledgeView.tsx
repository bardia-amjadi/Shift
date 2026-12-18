import { useCallback, useEffect, useRef, useState } from "react";
import type { CollectionView, CoreClient, KnowledgeSource, MemoryNote, ProviderStatus, SearchResult } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString();

export function ReliabilityBadge({ level, note }: { level: string; note: string }) {
  return <span className={`badge rel-${level}`} title={note}>{level}</span>;
}

type AddMode = "url" | "file" | "path" | "repo" | "text";

export function KnowledgeView({ client, providers, events }: { client: CoreClient; providers: ProviderStatus[]; events: number }) {
  const [collections, setCollections] = useState<CollectionView[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<MemoryNote[]>([]);
  const [view, setView] = useState<"collections" | "memory">("collections");

  const [newName, setNewName] = useState("");
  const [embProvider, setEmbProvider] = useState("");
  const [embModel, setEmbModel] = useState("");
  const [mode, setMode] = useState<AddMode>("url");
  const [value, setValue] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [noteText, setNoteText] = useState("");

  const current = collections.find((c) => c.collection.id === selected) ?? null;

  const loadCollections = useCallback(async () => {
    try {
      const { collections } = await client.collections();
      setCollections(collections);
      setSelected((s) => (s && collections.some((c) => c.collection.id === s) ? s : collections[0]?.collection.id ?? null));
    } catch (e) { setError(message(e)); }
  }, [client]);

  const loadSources = useCallback(async () => {
    if (!selected) { setSources([]); return; }
    try { setSources((await client.sources(selected)).sources); } catch (e) { setError(message(e)); }
  }, [client, selected]);

  const loadNotes = useCallback(async () => {
    try { setNotes((await client.memory()).notes); } catch (e) { setError(message(e)); }
  }, [client]);

  useEffect(() => { void loadCollections(); void loadNotes(); }, [loadCollections, loadNotes, events]);
  useEffect(() => { void loadSources(); setResult(null); }, [loadSources, events]);

  async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(label); setError(null);
    try { const r = await fn(); await loadCollections(); await loadSources(); return r; }
    catch (e) { setError(message(e)); }
    finally { setBusy(null); }
  }

  async function createCollection(e: React.FormEvent) {
    e.preventDefault();
    const c = await run("Creating…", () => client.createCollection({
      name: newName.trim(),
      ...(embProvider && embModel.trim() ? { embeddingProviderId: embProvider, embeddingModel: embModel.trim() } : {}),
    }));
    if (c) { setNewName(""); setSelected(c.id); }
  }

  async function addSource(e: React.FormEvent) {
    e.preventDefault();
    if (!current) return;
    const id = current.collection.id;
    const ok = await run("Adding…", async () => {
      if (mode === "file") {
        const files = Array.from(fileRef.current?.files ?? []);
        if (files.length === 0) throw new Error("Choose a file first.");
        for (const f of files) await client.uploadSource(id, f);
      } else if (mode === "text") await client.addSource(id, { kind: "text", title: title.trim(), text });
      else if (mode === "path") await client.addSource(id, { kind: "path", path: value.trim() });
      else await client.addSource(id, { kind: mode, url: value.trim() });
      return true;
    });
    if (ok) { setValue(""); setTitle(""); setText(""); if (fileRef.current) fileRef.current.value = ""; }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setError(null);
    try { setResult(await client.searchKnowledge(query.trim(), current?.collection.id)); } catch (err) { setError(message(err)); }
  }

  const embedProviders = providers.filter((p) => p.enabled && ["openAI", "ollama", "openAICompatible"].includes(p.kind));
  const hasEmbedding = !!current?.collection.embeddingModel;

  return (
    <div className="projects">
      <aside className="side">
        <section className="card">
          <div className="seg" role="tablist">
            <button className={view === "collections" ? "active" : ""} onClick={() => setView("collections")}>Collections</button>
            <button className={view === "memory" ? "active" : ""} onClick={() => setView("memory")}>Memory ({notes.length})</button>
          </div>
          {view === "collections" && (collections.length === 0 ? <p className="muted small">No collections yet.</p> : (
            <ul className="plist">
              {collections.map((c) => (
                <li key={c.collection.id}>
                  <button className={c.collection.id === selected ? "item active" : "item"} onClick={() => setSelected(c.collection.id)}>
                    {c.collection.name} <span className="muted small">· {c.sourceCount}</span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </section>
        {view === "collections" && (
          <form className="card form" onSubmit={createCollection}>
            <h2>New collection</h2>
            <label>Name<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Product docs" /></label>
            <label>Embeddings <span className="muted">(optional)</span>
              <select value={embProvider} onChange={(e) => setEmbProvider(e.target.value)} aria-label="Embedding provider">
                <option value="">Keyword search only</option>
                {embedProviders.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
              </select>
            </label>
            {embProvider && <label>Embedding model<input value={embModel} onChange={(e) => setEmbModel(e.target.value)} placeholder="text-embedding-3-small or nomic-embed-text" /></label>}
            <div><button className="primary" type="submit" disabled={!newName.trim() || !!busy}>Create collection</button></div>
          </form>
        )}
      </aside>

      <div className="stack">
        {error && <div className="banner error" role="alert">{error}</div>}

        {view === "memory" ? (
          <section className="card">
            <h2>Memory</h2>
            <p className="muted small">Notes the agent sees in every session. Notes the agent wrote itself are marked <b>cited</b> (it pointed at real sources) or <b>unverified</b>.</p>
            <form className="row" onSubmit={async (e) => {
              e.preventDefault();
              await run("Saving…", async () => { await client.addMemory({ text: noteText.trim(), scope: "user" }); setNoteText(""); await loadNotes(); });
            }}>
              <input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Add a note, e.g. “I prefer TypeScript over JavaScript”" aria-label="New note" />
              <button className="primary" type="submit" disabled={!noteText.trim()}>Save note</button>
            </form>
            {notes.length === 0 ? <p className="muted small">No notes yet.</p> : (
              <ul className="notes">
                {notes.map((n) => (
                  <li key={n.id}>
                    <span className={`badge note-${n.status}`}>{n.status}</span>{" "}
                    <span className="muted small">{n.scope === "project" ? "project" : "all projects"} · {n.origin}</span>
                    <div>{n.text}</div>
                    {n.citations.length > 0 && <div className="muted small">Sources: {n.citations.map((c) => c.title || c.uri).join("; ")}</div>}
                    <button className="link" onClick={() => void run("Deleting…", async () => { await client.deleteMemory(n.id); await loadNotes(); })}>Delete</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : !current ? (
          <section className="card empty"><p className="muted">Create a collection, then add documents, web pages or repositories. Shift indexes them so chat and agents can search and cite them.</p></section>
        ) : (
          <>
            <section className="card">
              <div className="row">
                <h2>{current.collection.name}</h2>
                <span className="muted small">{current.sourceCount} {current.sourceCount === 1 ? "source" : "sources"} · {current.chunkCount} passages{hasEmbedding ? ` · ${current.embeddedChunks} embedded` : " · keyword search"}</span>
                <span className="spacer" />
                {hasEmbedding && <button disabled={!!busy} onClick={() => void run("Embedding…", () => client.embedCollection(current.collection.id))}>Compute embeddings</button>}
                <button disabled={!!busy} onClick={async () => {
                  if (window.confirm(`Delete collection “${current.collection.name}” and its ${current.sourceCount} sources? Your original files are not touched.`))
                    await run("Deleting…", () => client.deleteCollection(current.collection.id));
                }}>Delete</button>
              </div>
              <form className="form" onSubmit={addSource}>
                <div className="seg" role="tablist" aria-label="Source type">
                  {(["url", "file", "path", "repo", "text"] as AddMode[]).map((m) => (
                    <button type="button" key={m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
                      {{ url: "Web page", file: "Upload files", path: "Folder or file path", repo: "Git repository", text: "Paste text" }[m]}
                    </button>
                  ))}
                </div>
                {mode === "file" ? <input ref={fileRef} type="file" multiple aria-label="Files" accept=".pdf,.docx,.txt,.md,.html,.htm,.json,.yml,.yaml,.csv,.cs,.ts,.tsx,.js,.py,.rs,.go,.java,.kt" />
                  : mode === "text" ? (<>
                    <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Title" />
                    <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Paste text or notes" aria-label="Text" />
                  </>) : (
                    <input value={value} onChange={(e) => setValue(e.target.value)} aria-label="Source address"
                      placeholder={{ url: "https://example.com/docs/page", path: "/home/me/project or C:\\Users\\me\\Documents\\paper.pdf", repo: "https://github.com/owner/repo", file: "", text: "" }[mode]} />
                  )}
                <div className="row">
                  <button className="primary" type="submit" disabled={!!busy}>{busy ?? "Add to collection"}</button>
                  <span className="muted small">PDF, DOCX, HTML, Markdown, text and source code. Credential-like files are never read.</span>
                </div>
              </form>
            </section>

            <section className="card">
              <h2>Sources</h2>
              {sources.length === 0 ? <p className="muted small">Nothing here yet.</p> : (
                <table className="table">
                  <thead><tr><th>Title</th><th>Type</th><th>Passages</th><th>Retrieved</th><th>Reliability</th><th /></tr></thead>
                  <tbody>
                    {sources.map((s) => (
                      <tr key={s.id}>
                        <td><b>{s.title}</b><div className="muted small uri">{s.uri}</div>{s.note && <div className="small warn">{s.note}</div>}</td>
                        <td>{s.kind}</td><td>{s.chunkCount}</td><td>{day(s.retrievedAt)}</td>
                        <td><ReliabilityBadge {...s.reliability} /></td>
                        <td className="actions">
                          <button disabled={!!busy} onClick={() => void run("Refreshing…", () => client.refreshSource(s.id))}>Refresh</button>
                          <button disabled={!!busy} onClick={() => void run("Removing…", () => client.deleteSource(s.id))}>Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="card">
              <h2>Search</h2>
              <form className="row" onSubmit={search}>
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this collection…" aria-label="Search knowledge" />
                <button className="primary" type="submit" disabled={!query.trim()}>Search</button>
              </form>
              {result && (
                <div className="results">
                  <p className="muted small">{result.hits.length} results · {result.mode} search{result.warning ? ` · ${result.warning}` : ""}</p>
                  {result.hits.map((h) => (
                    <article key={h.chunkId} className="hit">
                      <div className="row"><b>{h.sourceTitle}</b>{h.location && <span className="muted small">{h.location}</span>}<span className="spacer" /><ReliabilityBadge {...h.reliability} /></div>
                      <div className="muted small uri">{h.sourceUri} · retrieved {day(h.retrievedAt)}</div>
                      <p>{h.excerpt}</p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
