import { useState } from "react";
import type { CoreClient, ProviderKind, ProviderKindInfo, ProviderStatus, ProvidersResponse } from "../core/client";

interface Props {
  client: CoreClient;
  providers: ProviderStatus[];
  kinds: ProviderKindInfo[];
  storage: ProvidersResponse["secretStorage"] | null;
  refresh: () => Promise<void>;
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ProvidersView({ client, providers, kinds, storage, refresh }: Props) {
  const [kind, setKind] = useState<ProviderKind>("anthropic");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [keyEdit, setKeyEdit] = useState<Record<string, string>>({});

  const info = kinds.find((k) => k.kind === kind);
  const say = (ok: boolean, text: string) => setNotice({ ok, text });

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const label = name.trim() || info?.label || kind;
    let id = slug(label) || kind.toLowerCase();
    // Avoid clobbering an existing provider with the same slug.
    const taken = new Set(providers.map((p) => p.id));
    for (let n = 2; taken.has(id); n++) id = `${slug(label)}-${n}`;

    setBusy(true);
    setNotice(null);
    try {
      await client.saveProvider(id, { kind, displayName: label, baseUrl: baseUrl.trim() || undefined });
      if (apiKey.trim()) await client.setApiKey(id, apiKey.trim());
      setName("");
      setBaseUrl("");
      setApiKey("");
      await refresh();
      say(true, `Added ${label}. Use “Test” to check the connection.`);
    } catch (err) {
      say(false, message(err));
    } finally {
      setBusy(false);
    }
  }

  async function test(p: ProviderStatus) {
    setBusy(true);
    try {
      const r = await client.testProvider(p.id);
      say(r.ok, r.ok ? `${p.displayName}: connected, ${r.modelCount} models available.` : `${p.displayName}: ${r.error.message}`);
    } catch (err) {
      say(false, message(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveKey(p: ProviderStatus) {
    const value = (keyEdit[p.id] ?? "").trim();
    if (!value) return;
    try {
      await client.setApiKey(p.id, value);
      setKeyEdit((k) => ({ ...k, [p.id]: "" }));
      await refresh();
      say(true, `Key saved for ${p.displayName}.`);
    } catch (err) {
      say(false, message(err));
    }
  }

  async function removeKey(p: ProviderStatus) {
    try {
      await client.clearApiKey(p.id);
      await refresh();
    } catch (err) {
      say(false, message(err));
    }
  }

  async function remove(p: ProviderStatus) {
    if (!window.confirm(`Remove ${p.displayName} and its stored key?`)) return;
    try {
      await client.deleteProvider(p.id);
      await refresh();
    } catch (err) {
      say(false, message(err));
    }
  }

  return (
    <div className="stack">
      {notice && <div className={`banner ${notice.ok ? "ok" : "error"}`} role="status">{notice.text}</div>}

      <section className="card">
        <h2>Providers</h2>
        {providers.length === 0 ? (
          <p className="muted">No providers yet. Add one below.</p>
        ) : (
          <ul className="providers">
            {providers.map((p) => {
              const needsKey = kinds.find((k) => k.kind === p.kind)?.requiresApiKey ?? true;
              return (
                <li key={p.id}>
                  <div className="row">
                    <strong>{p.displayName}</strong>
                    <span className={`badge ${p.isLocal ? "local" : "online"}`}>{p.isLocal ? "Local" : "Online"}</span>
                    <span className="muted small">{p.baseUrl}</span>
                    <span className="spacer" />
                    <span className={`small ${p.hasKey || !needsKey ? "okc" : "badc"}`}>
                      {p.hasKey ? "Key stored" : needsKey ? "Key missing" : "No key needed"}
                    </span>
                    <button disabled={busy} onClick={() => void test(p)}>Test</button>
                    <button onClick={() => void remove(p)}>Remove</button>
                  </div>
                  <div className="row">
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder={p.hasKey ? "Replace API key…" : "API key"}
                      value={keyEdit[p.id] ?? ""}
                      onChange={(e) => setKeyEdit((k) => ({ ...k, [p.id]: e.target.value }))}
                    />
                    <button disabled={!(keyEdit[p.id] ?? "").trim()} onClick={() => void saveKey(p)}>Save key</button>
                    {p.hasKey && <button onClick={() => void removeKey(p)}>Delete key</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {storage && (
          <p className="muted small">
            Keys are stored with: {storage.description}.{" "}
            {storage.osBacked ? "" : "This protects keys at rest but not from other programs running as your user."}
          </p>
        )}
      </section>

      <form className="card form" onSubmit={add}>
        <h2>Add provider</h2>
        <label>
          Type
          <select value={kind} onChange={(e) => { setKind(e.target.value as ProviderKind); setBaseUrl(""); }}>
            {kinds.map((k) => (
              <option key={k.kind} value={k.kind}>{k.label}</option>
            ))}
          </select>
        </label>
        {info && <p className="muted small">{info.notes}</p>}
        <label>
          Name <span className="muted">(optional)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={info?.label} />
        </label>
        <label>
          Base URL {info?.defaultBaseUrl ? <span className="muted">(default is fine)</span> : null}
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={info?.defaultBaseUrl || "https://…/v1"} />
        </label>
        <label>
          API key {info && !info.requiresApiKey ? <span className="muted">(optional)</span> : null}
          <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        <div><button className="primary" type="submit" disabled={busy || !info}>Add provider</button></div>
      </form>
    </div>
  );
}
