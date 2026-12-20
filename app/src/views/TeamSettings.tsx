import { useEffect, useState } from "react";
import type { CoreClient, ModelInfo, ProviderStatus, TeamMember, TeamSettings } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Role = "planner" | "reviewer" | "fallback";

const ROLES: { id: Role; title: string; help: string }[] = [
  { id: "planner", title: "Planner", help: "Reads a complex request first and suggests an approach before the working model starts." },
  { id: "reviewer", title: "Reviewer", help: "Checks the finished work (changed files, project check, final answer) and sends real problems back for one more try." },
  { id: "fallback", title: "Backup", help: "Takes over for the rest of a run when your main provider is down, rate-limited or rejects its key." },
];

function RoleEditor({ client, providers, title, help, value, onChange }: {
  client: CoreClient; providers: ProviderStatus[]; title: string; help: string;
  value: TeamMember | null; onChange: (m: TeamMember | null) => void;
}) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const providerId = value?.providerId ?? "";
  const provider = providers.find((p) => p.id === providerId);

  useEffect(() => {
    if (!providerId) { setModels([]); return; }
    const ctl = new AbortController();
    setLoading(true); setErr(null);
    client.models(providerId, ctl.signal)
      .then((m) => setModels(m))
      .catch((e) => { if (!ctl.signal.aborted) { setModels([]); setErr(message(e)); } })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
  }, [client, providerId]);

  function pickProvider(id: string) {
    onChange(id ? { providerId: id, model: "" } : null);
  }

  return (
    <div className="team-role">
      <h3>{title}</h3>
      <p className="muted small">{help}</p>
      <div className="row">
        <select aria-label={`${title} provider`} value={providerId} onChange={(e) => pickProvider(e.target.value)}>
          <option value="">Not used</option>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
        </select>
        {value && (models.length > 0 ? (
          <select aria-label={`${title} model`} value={value.model} onChange={(e) => onChange({ ...value, model: e.target.value })}>
            <option value="">Choose a model…</option>
            {models.map((m) => <option key={m.id} value={m.id}>{m.displayName || m.id}</option>)}
          </select>
        ) : (
          <input aria-label={`${title} model`} value={value.model} placeholder={loading ? "Loading models…" : "Model name"} spellCheck={false} onChange={(e) => onChange({ ...value, model: e.target.value })} />
        ))}
        {provider && <span className={`badge ${provider.isLocal ? "online" : ""}`}>{provider.isLocal ? "stays on this computer" : "sent to " + provider.displayName}</span>}
      </div>
      {err && <p className="muted small">Could not list models ({err}). You can type a model name.</p>}
    </div>
  );
}

export function TeamSettingsView({ client, providers }: { client: CoreClient; providers: ProviderStatus[] }) {
  const [t, setT] = useState<TeamSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const usable = providers.filter((p) => p.enabled && (p.hasKey || p.isLocal));

  useEffect(() => { client.teamSettings().then(setT).catch((e) => setError(message(e))); }, [client]);

  function edit(p: Partial<TeamSettings>) { setT((cur) => (cur ? { ...cur, ...p } : cur)); setSaved(false); }

  async function save() {
    if (!t) return;
    setBusy(true);
    try { setT(await client.setTeamSettings(t)); setSaved(true); setError(null); } catch (e) { setError(message(e)); setSaved(false); } finally { setBusy(false); }
  }

  return (
    <section className="card">
      <h2>Model team</h2>
      <p className="muted small">For big tasks, Shift can bring in more than one of your models. The model you pick in the chat does the work and is the only one that uses tools. The others only read text and answer in text, and the assistant treats what they say as suggestions to check, not orders. Shift cannot tell which of your models is strongest, so you choose them here.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      {usable.length < 2 && <p className="muted small">You need at least two models set up in Models (with a key, or running locally) for a team to help. With one, Shift works exactly as before.</p>}
      {t && (
        <>
          <label className="check"><input type="checkbox" checked={t.enabled} onChange={(e) => edit({ enabled: e.target.checked })} /> Use my model team</label>
          {ROLES.map((r) => (
            <RoleEditor key={r.id} client={client} providers={usable} title={r.title} help={r.help} value={t[r.id]} onChange={(m) => edit({ [r.id]: m } as Partial<TeamSettings>)} />
          ))}
          {(t.moreBackups?.length ?? 0) > 0 && (
            <div className="team-role">
              <h3>More backups</h3>
              <p className="muted small">Tried in this order after the backup above, if it also fails.</p>
              <ol className="guide-list">{t.moreBackups!.map((m, i) => <li key={i}>{providers.find((p) => p.id === m.providerId)?.displayName ?? m.providerId} · {m.model}</li>)}</ol>
              <div className="row"><button onClick={() => edit({ moreBackups: [] })}>Remove the extra backups</button></div>
            </div>
          )}
          <label>Use the planner and reviewer for
            <select value={t.when} onChange={(e) => edit({ when: e.target.value as TeamSettings["when"] })}>
              <option value="complex">Bigger tasks only (recommended)</option>
              <option value="always">Every task that changes files or researches</option>
            </select>
          </label>
          <p className="muted small">What an advisor receives is sent to its provider: your request, the contents of the files that changed (files that look like secrets are left out), the project check result and the final answer. Pick a model that stays on this computer for projects you do not want to send out. Each advisor call costs tokens with that provider.</p>
          <div className="row"><button onClick={() => void save()} disabled={busy}>Save team</button>{saved && <span className="muted small" role="status">Saved.</span>}</div>
        </>
      )}
    </section>
  );
}
