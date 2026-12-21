import { useCallback, useEffect, useState } from "react";
import type { CoreClient, LocalModelsResponse, ModelInfo, OllamaSetupInfo, ProviderStatus, SystemInfo } from "../core/client";
import { CONNECTION_GUIDES, MODEL_GUIDES, WINDOWS_OLLAMA_NOTES, type ConnectionGuide, type ConnectionId } from "../guides/guides";
import {
  CHOICES, PLANS, REGION_NOTICE, ROLES, TIER_TEXT, choiceOf, choicesFor, guideFor, looksRegionBlocked, needsOf, offlinePicks, planOf, planTeam,
  savePlan, savedForLater, type Choice, type PlanId, type Picks, type PlannedTeam, type RoleId, type Tier,
} from "../guides/plans";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const mb = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1e6)) + " MB");

interface Props {
  client: CoreClient;
  providers: ProviderStatus[];
  refresh: () => Promise<void>;
  onClose: () => void;
  /** Called when a plan has chosen the chat model, so the chat starts on it. */
  onMainModel?: (providerId: string, model: string) => void;
  /** Close the wizard and open Settings → Model team. */
  onOpenTeam?: () => void;
  /** Shown as the Shift setup window outside the chat (started by the installer). */
  installerMode?: boolean;
}

export function RegionNotice({ open }: { open?: boolean }) {
  return (
    <details className="notice" open={open}>
      <summary><i aria-hidden>⚠</i> {REGION_NOTICE.title}</summary>
      <ul className="guide-list">{REGION_NOTICE.points.map((p) => <li key={p}>{p}</li>)}</ul>
    </details>
  );
}

const PRICE_PILL = (c: Choice) => (c.kind === "later" ? <span className="pill later">Saved for later</span> : c.free ? <span className="pill free">Free</span> : c.kind === "online" || c.backend === "tavily" || c.backend === "brave" ? <span className="pill paid">Paid</span> : null);

/** The plan as a table: one row per role, the first model is the main one and the others are alternates. */
export function RoleTable({ picks }: { picks: Picks }) {
  return (
    <div className="table-wrap">
      <table className="role-table">
        <thead><tr><th>Role</th><th>Models, main one first</th></tr></thead>
        <tbody>
          {ROLES.map((r) => {
            const list = (picks[r.id] ?? []).map(choiceOf).filter((c): c is Choice => !!c);
            return (
              <tr key={r.id}>
                <th scope="row">
                  {r.title}
                  <span className={`works ${r.works}`}>{r.works === "now" ? "works today" : r.works === "partly" ? "partly works today" : "saved for later"}</span>
                </th>
                <td>
                  {list.length === 0 ? <span className="muted small">{r.id === "backup" ? "None. The second general model is the backup." : r.id === "image" ? "Needs a graphics card" : "None"}</span> : (
                    <ol className="picks">
                      {list.map((c, i) => <li key={c.id} className={i === 0 ? "lead" : ""}><b>{c.title}</b> {PRICE_PILL(c)}{c.needs && <span className="muted small"> · needs {c.needs}</span>}</li>)}
                    </ol>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Custom plan: add, remove and reorder the models in every role. */
export function RoleEditor({ picks, onChange }: { picks: Picks; onChange: (p: Picks) => void }) {
  const set = (role: RoleId, ids: string[]) => onChange({ ...picks, [role]: ids });
  return (
    <div className="role-editor">
      {ROLES.map((r) => {
        const chosen = picks[r.id] ?? [];
        const more = choicesFor(r.id).filter((c) => !chosen.includes(c.id));
        return (
          <fieldset key={r.id} className="role-row">
            <legend>{r.title} <span className={`works ${r.works}`}>{r.works === "now" ? "works today" : r.works === "partly" ? "partly works today" : "saved for later"}</span></legend>
            <p className="muted small">{r.what} {r.note}</p>
            <ol className="picks">
              {chosen.map((id, i) => {
                const c = choiceOf(id);
                if (!c) return null;
                return (
                  <li key={id} className={i === 0 ? "lead" : ""}>
                    <b>{c.title}</b> {PRICE_PILL(c)}
                    <span className="grow" />
                    <button type="button" className="icon" aria-label={`Move ${c.title} earlier`} disabled={i === 0} onClick={() => { const n = [...chosen]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set(r.id, n); }}>↑</button>
                    <button type="button" className="icon" aria-label={`Remove ${c.title}`} onClick={() => set(r.id, chosen.filter((x) => x !== id))}>×</button>
                  </li>
                );
              })}
              {chosen.length === 0 && <li className="muted small">Nothing chosen.</li>}
            </ol>
            {more.length > 0 && (
              <div className="adds">
                {more.map((c) => <button key={c.id} type="button" title={c.note + (c.needs ? ` Needs ${c.needs}.` : "")} onClick={() => set(r.id, [...chosen, c.id])}>+ {c.title}</button>)}
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

type Step = "welcome" | "plan";

export function SetupWizard({ client, providers, refresh, onClose, onMainModel, onOpenTeam, installerMode }: Props) {
  const [step, setStep] = useState<Step>("welcome");
  const [planId, setPlanId] = useState<PlanId>("personal");

  return (
    <div className={installerMode ? "wizard installer" : "wizard"} role="dialog" aria-label="Set up Shift">
      <div className="wizard-card">
        <header className="wizard-head">
          <span className="brand"><i className="logo" aria-hidden>S</i> Shift{installerMode && <span className="muted small"> · Setup</span>}</span>
          <span className="grow" />
          <button className="link" onClick={onClose}>{installerMode ? "Finish later" : "Skip for now"}</button>
        </header>

        {step === "welcome" && (
          <section>
            <h1>Let's get Shift ready</h1>
            <p className="muted">Shift needs AI models to think with. Choose a plan. Each one picks a model for every job, from everyday chat to coding, pictures, speech and web search, and sets up backups. A guide is shown at every step. You can change everything later in Settings.</p>
            {providers.length > 0 && <p className="banner ok" role="status">You already have {providers.length} model provider{providers.length === 1 ? "" : "s"} connected.</p>}
            <div className="choice-grid four">
              {PLANS.map((p) => (
                <button key={p.id} className="choice" onClick={() => { setPlanId(p.id); setStep("plan"); }}>
                  <b>{p.title}</b>
                  <span>{p.tagline}</span>
                  <em>{p.id === "company" ? "Paid, online" : p.id === "personal" ? "Free or cheap, mostly online" : p.id === "offline" ? "Free, runs on this computer" : "You choose everything"}</em>
                </button>
              ))}
            </div>
            <RegionNotice />
            <p className="muted small">Shift does not include a model. Nothing is installed, downloaded or paid for until you press a button.</p>
          </section>
        )}

        {step === "plan" && (
          <PlanWizard client={client} planId={planId} existing={providers} refresh={refresh} onBack={() => setStep("welcome")} onFinish={onClose} onMainModel={onMainModel} onOpenTeam={onOpenTeam} installerMode={installerMode} />
        )}
      </div>
    </div>
  );
}

export function OllamaStep({ client, onBack, onReady }: { client: CoreClient; onBack: () => void; onReady: () => void }) {
  const [info, setInfo] = useState<OllamaSetupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try { setInfo(await client.ollamaSetup()); setError(null); } catch (e) { setError(message(e)); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const phase = info?.install.phase;
  const working = phase === "downloading" || phase === "verifying" || phase === "installing" || phase === "starting";
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 800);
    return () => clearInterval(t);
  }, [working, load]);

  async function install() {
    setError(null);
    try { await client.installOllama(); await load(); } catch (e) { setError(message(e)); }
  }
  async function start() {
    try { setInfo(await client.startOllama()); } catch (e) { setError(message(e)); }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* the command is visible to copy by hand */ }
  }

  const i = info?.install;
  const pct = i && i.total > 0 ? Math.min(100, Math.round((i.downloaded / i.total) * 100)) : 0;
  const label: Record<string, string> = { downloading: "Downloading Ollama", verifying: "Checking the download", installing: "Installing", starting: "Starting Ollama" };

  return (
    <section>
      <h1>Install Ollama</h1>
      <p className="muted">Ollama is a free program that runs AI models on your computer. Shift uses it for local models.</p>
      {error && <div className="banner error" role="alert">{error}</div>}

      {info?.running && (
        <>
          <p className="banner ok" role="status">Ollama is installed and running.</p>
          <div className="row"><button onClick={onBack}>Back</button><button className="primary" onClick={onReady}>Continue</button></div>
        </>
      )}

      {info && !info.running && info.installed && (
        <>
          <p className="banner" role="status">Ollama is installed but not running.</p>
          <div className="row"><button onClick={onBack}>Back</button><button className="primary" onClick={() => void start()}>Start Ollama</button></div>
        </>
      )}

      {info && !info.running && !info.installed && info.canAutoInstall && !working && (
        <>
          <ul className="guide-list">{WINDOWS_OLLAMA_NOTES.map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="small muted">Shift will download the official installer from ollama.com over a secure connection, check it, and run it quietly.</p>
          {i?.phase === "failed" && <div className="banner error" role="alert">{i.error} <button onClick={() => void install()}>Try again</button></div>}
          {i?.phase === "cancelled" && <p className="muted small">Install cancelled.</p>}
          <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I agree to install Ollama on this computer.</label>
          <div className="row">
            <button onClick={onBack}>Back</button>
            <button className="primary" disabled={!agreed} onClick={() => void install()}>Install Ollama</button>
            <button onClick={() => void load()}>I installed it myself, check again</button>
          </div>
        </>
      )}

      {info && !info.running && !info.installed && !info.canAutoInstall && (
        <>
          <p>Shift can't install Ollama by itself on this system, because it needs administrator rights. Open a terminal and run:</p>
          <pre className="cmd"><code>{info.manualCommand ?? "See ollama.com/download"}</code></pre>
          <div className="row">
            {info.manualCommand && <button onClick={() => void copy(info.manualCommand!)}>{copied ? "Copied" : "Copy command"}</button>}
            <button onClick={onBack}>Back</button>
            <button className="primary" onClick={() => void load()}>Check again</button>
          </div>
          <p className="muted small">Official instructions: ollama.com/download</p>
        </>
      )}

      {working && i && (
        <div>
          <p role="status"><b>{label[i.phase]}…</b> {i.phase === "downloading" && i.total > 0 ? `${mb(i.downloaded)} of ${mb(i.total)}` : ""}</p>
          <div className="local-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Installing Ollama">
            <div style={{ width: `${i.phase === "downloading" ? pct : 100}%` }} />
          </div>
          {i.notice && <p className="muted small">{i.notice}</p>}
          <div className="row"><button onClick={() => void client.cancelOllamaInstall().then(load)}>Cancel</button></div>
        </div>
      )}
      {i?.phase === "done" && !info?.running && <p className="muted small">Finishing…</p>}
      {i?.notice && !working && <p className="muted small">{i.notice}</p>}
    </section>
  );
}

export function ModelGuideBody({ name }: { name: string }) {
  const g = MODEL_GUIDES.find((x) => x.name === name);
  if (!g) return null;
  return (
    <div className="guide-body">
      <p><b>Good for:</b></p><ul className="guide-list">{g.goodFor.map((x) => <li key={x}>{x}</li>)}</ul>
      <p><b>Not good for:</b></p><ul className="guide-list">{g.notGoodFor.map((x) => <li key={x}>{x}</li>)}</ul>
      <p className="small"><b>Download:</b> {g.size} · <b>Memory:</b> {g.memory} · <b>Tools:</b> {g.tools === "yes" ? "can use Shift's tools" : "chat only"} · <b>License:</b> {g.license}</p>
      <p className="small muted">Tip: {g.tip}</p>
    </div>
  );
}

export function ConnectionGuideBody({ guide }: { guide: ConnectionGuide }) {
  return (
    <div className="guide-body">
      <p className="small"><b>Cost:</b> {guide.cost}</p>
      <ol className="guide-list">{guide.steps.map((x) => <li key={x}>{x}</li>)}</ol>
      {guide.keyUrl && <p className="small">Key page: <a href={guide.keyUrl} target="_blank" rel="noreferrer noopener">{guide.keyUrl}</a></p>}
      {guide.notes.map((n) => <p key={n} className="small muted">{n}</p>)}
    </div>
  );
}

function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "provider"; }

export function ConnectStep({ client, guide, providers, refresh, onBack, onDone, onSkip }: { client: CoreClient; guide: ConnectionGuide; providers: ProviderStatus[]; refresh: () => Promise<void>; onBack: () => void; onDone: (name: string, providerId: string) => void; onSkip?: () => void }) {
  const [url, setUrl] = useState(guide.baseUrl ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const taken = new Set(providers.map((p) => p.id));
    let id = slug(guide.id);
    for (let n = 2; taken.has(id); n++) id = `${slug(guide.id)}-${n}`;
    try {
      await client.saveProvider(id, { kind: guide.kind, displayName: guide.title, baseUrl: url.trim() || undefined });
      if (key.trim()) await client.setApiKey(id, key.trim());
      const r = await client.testProvider(id);
      if (!r.ok) {
        // Do not leave a half-working provider behind.
        await client.deleteProvider(id).catch(() => undefined);
        setError(r.error.message);
        return;
      }
      await refresh();
      onDone(guide.title, id);
    } catch (err) { setError(message(err)); } finally { setBusy(false); }
  }

  const ready = (!guide.needsKey || key.trim().length > 0) && (!guide.needsUrl || url.trim().length > 0);
  return (
    <section>
      <h1>Connect {guide.title}</h1>
      <ConnectionGuideBody guide={guide} />
      <form className="form" onSubmit={connect}>
        {guide.needsUrl && <label>Address<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://…/v1" /></label>}
        <label>API key {guide.needsKey ? "" : <span className="muted">(only if the service gave you one)</span>}
          <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={guide.keyHint} />
        </label>
        {error && (
          <div className="banner error" role="alert">
            Could not connect: {error}
            <br /><span className="small">{looksRegionBlocked(error) ? "This looks like a region block. " : ""}If the key was rejected, check it and try again. If the service is blocked where you live, skip it and use a model on this computer instead.</span>
          </div>
        )}
        {error && looksRegionBlocked(error) && <RegionNotice open />}
        <div className="row"><button type="button" onClick={onBack}>Back</button>{onSkip && <button type="button" onClick={onSkip}>Skip this service</button>}<button className="primary" type="submit" disabled={busy || !ready}>{busy ? "Connecting…" : "Connect"}</button></div>
      </form>
    </section>
  );
}



// ---- the plan flow ---------------------------------------------------------------------------------------------------------

type Phase = "intro" | "roles" | "connect" | "ollama" | "models" | "search" | "apply" | "summary";

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "provider";
/** Provider ids are made from the guide id, with -2, -3 when a second one is added. */
const providerFor = (providers: ProviderStatus[], id: ConnectionId) => providers.find((p) => p.id === slugOf(id) || p.id.startsWith(slugOf(id) + "-"));

interface Summary { team: PlannedTeam; labels: Record<string, string>; search: string; picks: Picks; skipped: string[] }

export function PlanWizard({ client, planId, existing, refresh, onBack, onFinish, onMainModel, onOpenTeam, installerMode }: {
  client: CoreClient; planId: PlanId; existing: ProviderStatus[]; refresh: () => Promise<void>; onBack: () => void; onFinish: () => void;
  onMainModel?: (providerId: string, model: string) => void; onOpenTeam?: () => void; installerMode?: boolean;
}) {
  const plan = planOf(planId);
  const [phase, setPhase] = useState<Phase>("intro");
  const [tier, setTier] = useState<Tier>("light");
  const [sys, setSys] = useState<SystemInfo | null>(null);
  const [sysError, setSysError] = useState(false);
  const [picks, setPicks] = useState<Picks>(plan.picks);
  const [providers, setProviders] = useState<ProviderStatus[]>(existing);
  const [queue, setQueue] = useState<ConnectionId[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [searchKey, setSearchKey] = useState("");
  const [searchUrl, setSearchUrl] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The Offline plan depends on what the computer can run.
  useEffect(() => {
    if (planId !== "offline") return;
    client.systemInfo().then((s) => { setSys(s); setTier(s.tier); setPicks(offlinePicks(s.tier)); }, () => { setSysError(true); setPicks(offlinePicks("light")); });
  }, [client, planId]);
  const chooseTier = (t: Tier) => { setTier(t); setPicks(offlinePicks(t)); };

  const needs = needsOf(picks);
  const refreshProviders = useCallback(async () => { const r = await client.providers(); setProviders(r.providers); return r.providers; }, [client]);

  // Where to go after the roles are final: connect each missing service, then local models, then search, then apply.
  const afterRoles = async () => {
    const fresh = await refreshProviders().catch(() => providers);
    const missing = needs.providers.filter((id) => !providerFor(fresh, id));
    setQueue(missing);
    next("connect", missing, fresh);
  };
  const next = (from: Phase | "ollama-skip", q: ConnectionId[] = queue, _list: ProviderStatus[] = providers) => {
    if (from === "connect" && q.length > 0) { setPhase("connect"); return; }
    if ((from === "connect" || from === "roles" || from === "intro") && needs.localTags.length > 0) { setPhase("ollama"); return; }
    if (from === "ollama") { setPhase("models"); return; }
    if (from === "ollama-skip") { setPhase(needs.search && needs.search.backend !== "wikipedia" ? "search" : "apply"); return; }
    if (needs.search && needs.search.backend !== "wikipedia" && from !== "search") { setPhase("search"); return; }
    setPhase("apply");
  };

  async function apply() {
    setError(null);
    try {
      const fresh = await refreshProviders();
      const connected: Partial<Record<ConnectionId, string>> = {};
      for (const g of CONNECTION_GUIDES) { const p = providerFor(fresh, g.id); if (p && p.kind !== "ollama") connected[g.id] = p.id; }
      const models: Record<string, ModelInfo[]> = {};
      for (const id of Object.values(connected)) { try { models[id!] = await client.models(id!); } catch { models[id!] = []; } }
      const local = await client.localModels().catch(() => null);
      const ollama = fresh.find((p) => p.kind === "ollama") ?? null;
      const team = planTeam(picks, { connected, models, ollamaProviderId: ollama?.id ?? null, installed: local?.status.installed ?? [] }, planId === "offline");

      if (team.main) onMainModel?.(team.main.providerId, team.main.model);
      const member = (r: { providerId: string; model: string } | null) => (r ? { providerId: r.providerId, model: r.model } : null);
      const backups = team.backups.map(member).filter(Boolean) as { providerId: string; model: string }[];
      const extra = backups.slice(1, 6);
      if (team.planner || team.reviewer || backups.length > 0) {
        await client.setTeamSettings({ enabled: true, planner: member(team.planner), reviewer: member(team.reviewer), fallback: backups[0] ?? null, moreBackups: extra, when: "complex" });
      }

      // Web search: the first backend that can work now.
      let search = "Wikipedia (free, no key).";
      const chosen = needs.search;
      try {
        if (chosen?.backend === "tavily" && searchKey.trim()) { await client.setSearchSettings({ backend: "tavily", apiKey: searchKey.trim() }); search = "Tavily."; }
        else if (chosen?.backend === "brave" && searchKey.trim()) { await client.setSearchSettings({ backend: "brave", apiKey: searchKey.trim() }); search = "Brave Search."; }
        else if (chosen?.backend === "searxng" && searchUrl.trim()) { await client.setSearchSettings({ backend: "searxng", searxngUrl: searchUrl.trim() }); search = "Your SearXNG server."; }
        else {
          const cur = await client.searchSettings();
          if (cur.configured) search = "Your existing web search.";
          else await client.setSearchSettings({ backend: "wikipedia" });
        }
      } catch (e) { search = `Not set up: ${message(e)}`; }
      await client.setLightweight({ searchFirst: true }).catch(() => undefined);

      const labels: Record<string, string> = {};
      for (const p of fresh) labels[p.id] = p.kind === "ollama" ? "This computer" : p.displayName;
      savePlan({ plan: planId, picks, tier: planId === "offline" ? tier : undefined });
      await refresh();
      setSummary({ team, labels, search, picks, skipped });
      setPhase("summary");
    } catch (e) { setError(message(e)); }
  }
  useEffect(() => { if (phase === "apply") void apply(); }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const crumbs: { id: string; label: string; on: boolean }[] = [
    { id: "plan", label: "Plan", on: phase === "intro" || phase === "roles" },
    { id: "connect", label: "Connect", on: phase === "connect" || phase === "search" },
    { id: "local", label: "This computer", on: phase === "ollama" || phase === "models" },
    { id: "ready", label: "Ready", on: phase === "apply" || phase === "summary" },
  ];
  const progress = (
    <ol className="wizard-steps" aria-label="Progress">
      {crumbs.filter((c) => c.id !== "connect" || needs.providers.length > 0 || needs.search?.backend !== "wikipedia").filter((c) => c.id !== "local" || needs.localTags.length > 0)
        .map((c) => <li key={c.id} className={c.on ? "on" : ""}>{c.label}</li>)}
    </ol>
  );

  if (phase === "intro") {
    const online = plan.needsInternet || planId === "custom";
    return (
      <section>
        {progress}
        <h1>{plan.title} plan</h1>
        <p className="muted">{plan.tagline}</p>
        {planId === "offline" && (
          <div className="tier-card">
            <b>Your computer</b>
            {sys ? <p className="small">{sys.ramGb.toFixed(0)} GB of memory{sys.gpu ? ` · ${sys.gpu}${sys.gpuMemoryGb ? ` (${sys.gpuMemoryGb.toFixed(0)} GB${sys.sharedMemory ? ", shared with memory" : ""})` : ""}` : " · no NVIDIA graphics card found"}</p>
              : sysError ? <p className="small muted">Shift could not check your computer. Choose what fits below.</p> : <p className="small muted" role="status">Checking your computer…</p>}
            <div className="tiers" role="radiogroup" aria-label="Computer size">
              {(["light", "mid", "full"] as Tier[]).map((t) => (
                <label key={t} className={tier === t ? "tier on" : "tier"}>
                  <input type="radio" name="tier" checked={tier === t} onChange={() => chooseTier(t)} />
                  <b>{TIER_TEXT[t].title}</b><span className="small muted">{TIER_TEXT[t].text}</span>
                </label>
              ))}
            </div>
            <p className="small muted">Only NVIDIA cards are detected. If you have another card, choose the size yourself. Picture creation needs a graphics card.</p>
          </div>
        )}
        <RoleTable picks={picks} />
        <ul className="guide-list">{plan.bullets.map((b) => <li key={b}>{b}</li>)}</ul>
        <p className="small"><b>Cost:</b> {plan.cost}</p>
        {online && <RegionNotice open={planId !== "custom"} />}
        <p className="small muted">Roles marked "saved for later" are recorded in your plan, but Shift cannot use them yet. Nothing is downloaded or connected for them.</p>
        <div className="row">
          <button onClick={onBack}>Back</button>
          {planId !== "custom" && <button onClick={() => setPhase("roles")}>Change the models</button>}
          <button className="primary" onClick={() => planId === "custom" ? setPhase("roles") : void afterRoles()}>{planId === "custom" ? "Choose models" : "Start"}</button>
        </div>
      </section>
    );
  }

  if (phase === "roles") {
    return (
      <section>
        {progress}
        <h1>Choose the models</h1>
        <p className="muted">For each role, add the models you want. The first one is the main one; the others are alternates. Each model shows what it needs.</p>
        <RoleEditor picks={picks} onChange={setPicks} />
        {(needs.providers.length > 0 || planId === "custom") && <RegionNotice />}
        <div className="row"><button onClick={() => setPhase("intro")}>Back</button><button className="primary" onClick={() => void afterRoles()}>Continue</button></div>
      </section>
    );
  }

  if (phase === "connect") {
    const id = queue[0];
    const g = id ? guideFor(id) : undefined;
    if (!g) { next("connect", []); return null; }
    const done = () => { setQueue((q) => q.slice(1)); void refreshProviders().then(() => undefined); next("connect", queue.slice(1)); };
    return (
      <section>
        {progress}
        <p className="muted small">Connect {needs.providers.length - queue.length + 1} of {needs.providers.length}</p>
        <ConnectStep client={client} guide={g} providers={providers} refresh={refresh} onBack={onBack}
          onSkip={() => { setSkipped((s) => [...s, g.title]); done(); }} onDone={() => done()} />
      </section>
    );
  }

  if (phase === "ollama") {
    return (
      <section>
        {progress}
        <OllamaStep client={client} onBack={() => setPhase("intro")} onReady={() => setPhase("models")} />
        {needs.providers.length > 0 && <p className="small muted">A model on this computer is only a backup in this plan. <button className="link" onClick={() => next("ollama-skip")}>Skip it and finish setup</button></p>}
      </section>
    );
  }

  if (phase === "models") {
    return <section>{progress}<LocalPackStep client={client} tags={needs.localTags} optional={needs.providers.length > 0} refresh={refresh} onBack={() => setPhase("ollama")} onContinue={() => next("models")} /></section>;
  }

  if (phase === "search" && needs.search) {
    const c = needs.search;
    const isKey = c.backend === "tavily" || c.backend === "brave";
    return (
      <section>
        {progress}
        <h1>Web search: {c.title}</h1>
        <p className="muted">{c.note}</p>
        {isKey && (
          <ol className="guide-list">
            {c.backend === "tavily"
              ? <><li>Open tavily.com and create a free account.</li><li>Copy your API key from the dashboard.</li><li>Paste it below. The free monthly allowance is small, so Shift uses search when it needs to.</li></>
              : <><li>Open api-dashboard.search.brave.com and create an account.</li><li>Subscribe to a search plan. A card is needed even for the credit it includes.</li><li>Copy the key and paste it below.</li></>}
          </ol>
        )}
        {c.backend === "searxng" && <p className="small muted">Run SearXNG yourself (it is free) and turn on its JSON format, then enter its address.</p>}
        <form className="form" onSubmit={(e) => { e.preventDefault(); next("search"); }}>
          {isKey && <label>API key<input type="password" autoComplete="off" value={searchKey} onChange={(e) => setSearchKey(e.target.value)} aria-label={`${c.title} API key`} /></label>}
          {c.backend === "searxng" && <label>Address<input value={searchUrl} onChange={(e) => setSearchUrl(e.target.value)} placeholder="http://localhost:8080" /></label>}
          <p className="small muted">Leave it empty to use Wikipedia for now. Settings → Web search can change this at any time.</p>
          <div className="row"><button type="button" onClick={() => setPhase(needs.localTags.length ? "models" : "intro")}>Back</button><button className="primary" type="submit">{(isKey && searchKey.trim()) || (c.backend === "searxng" && searchUrl.trim()) ? "Save and continue" : "Use Wikipedia for now"}</button></div>
        </form>
      </section>
    );
  }

  if (phase === "apply") {
    return (
      <section>
        {progress}
        <h1>Putting it together</h1>
        {error ? (
          <>
            <div className="banner error" role="alert">{error}</div>
            <div className="row"><button className="primary" onClick={() => void apply()}>Try again</button><button onClick={onFinish}>Skip for now</button></div>
          </>
        ) : <p className="muted" role="status">Choosing models, setting up backups and web search…</p>}
      </section>
    );
  }

  if (phase === "summary" && summary) {
    const { team, labels } = summary;
    const label = (r: { providerId: string; model: string } | null) => (r ? `${labels[r.providerId] ?? r.providerId} · ${r.model}` : "Not set");
    const later = savedForLater(summary.picks);
    return (
      <section>
        {progress}
        <h1>You're ready</h1>
        <p className="muted">This is what Shift set up. All of it can be changed in Settings → Models and Settings → Model team.</p>
        <dl className="summary">
          <dt>Chat model</dt><dd>{label(team.main)}</dd>
          <dt>Coding planner</dt><dd>{team.planner ? label(team.planner) : "The chat model plans for itself"}</dd>
          <dt>Reviewer</dt><dd>{label(team.reviewer)}</dd>
          <dt>Backups, in order</dt><dd>{team.backups.length ? team.backups.map((b, i) => <div key={i}>{i + 1}. {label(b)}</div>) : "None"}</dd>
          <dt>Web search</dt><dd>{summary.search}</dd>
        </dl>
        {later.length > 0 && (
          <div className="banner" role="status">
            <b>Saved for later.</b> These roles are in your plan, but Shift cannot use them yet:
            <ul className="guide-list">{later.map((l) => <li key={l.role.id}><b>{l.role.title}:</b> {l.choices.map((c) => c.title).join(", ")}</li>)}</ul>
          </div>
        )}
        {[...team.notes, ...summary.skipped.map((s) => `${s} was skipped.`)].map((n) => <p key={n} className="banner" role="status">{n}</p>)}
        <div className="row"><button className="primary" onClick={onFinish}>{installerMode ? "Open Shift" : "Start chatting"}</button>{onOpenTeam && <button onClick={onOpenTeam}>Open Model team</button>}</div>
      </section>
    );
  }
  return null;
}

/** Downloads the plan's local models through Ollama, one after another. */
export function LocalPackStep({ client, tags, optional, refresh, onBack, onContinue }: { client: CoreClient; tags: string[]; optional?: boolean; refresh: () => Promise<void>; onBack: () => void; onContinue: () => void }) {
  const [data, setData] = useState<LocalModelsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<string[]>([]);
  const load = useCallback(async () => { try { setData(await client.localModels()); setError(null); } catch (e) { setError(message(e)); } }, [client]);
  useEffect(() => { void load(); }, [load]);
  const s = data?.status;
  const pulls = s?.pulls ?? [];
  const running = pulls.some((p) => !p.done && !p.error && p.status !== "cancelled");
  useEffect(() => {
    const t = setInterval(() => void load(), running ? 1000 : 4000);
    return () => clearInterval(t);
  }, [running, load]);

  const have = (tag: string) => !!s?.installed.some((n) => n === tag || n === tag + ":latest");
  // Start the next queued model when nothing is downloading.
  useEffect(() => {
    if (!s || running || queued.length === 0) return;
    const [head, ...rest] = queued;
    setQueued(rest);
    if (have(head)) return;
    client.pullModel(head).then(load).catch((e) => setError(message(e)));
  }, [s, running, queued]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (s && !running && queued.length === 0) void refresh(); }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  const installedCount = tags.filter(have).length;
  const missing = tags.filter((t) => !have(t));
  return (
    <section>
      <h1>Download the models</h1>
      <p className="muted">These run on this computer. They download one after another and can take a while. Figures are approximate.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      <div className="local-list">
        {tags.map((tag) => {
          const cat = s?.catalog.find((m) => m.name === tag);
          const g = MODEL_GUIDES.find((x) => x.name === tag);
          const choice = CHOICES.find((c) => c.tag === tag);
          const pull = pulls.find((p) => p.model === tag);
          const on = !!pull && !pull.done && !pull.error && pull.status !== "cancelled";
          const pct = pull && pull.total > 0 ? Math.min(100, Math.round((pull.completed / pull.total) * 100)) : 0;
          return (
            <div key={tag} className="local-model">
              <div className="local-head">
                <b>{g?.title ?? choice?.title ?? tag}</b> <span className="muted small">{g?.size ?? cat?.size ?? ""}</span>
                <span className="grow" />
                {have(tag) ? <span className="pill free">Ready</span>
                  : on ? <button onClick={() => void client.cancelPull(tag).then(load)}>Cancel</button>
                  : queued.includes(tag) ? <span className="muted small">Waiting…</span>
                  : <button disabled={!s?.ollamaRunning} onClick={() => void client.pullModel(tag).then(load).catch((e) => setError(message(e)))}>Download</button>}
              </div>
              <p className="muted small">{g?.summary ?? cat?.note ?? choice?.note}</p>
              {on && <div className="local-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Downloading ${tag}`}><div style={{ width: `${pct}%` }} /><span className="muted small">{pull!.total > 0 ? `${mb(pull!.completed)} of ${mb(pull!.total)} · ${pct}%` : pull!.status}</span></div>}
              {pull?.error && <p className="small bad" role="alert">{pull.error}</p>}
            </div>
          );
        })}
      </div>
      <div className="row">
        <button onClick={onBack}>Back</button>
        {missing.length > 0 && <button disabled={!s?.ollamaRunning || running || queued.length > 0} onClick={() => setQueued(missing)}>Download all</button>}
        <button className="primary" disabled={installedCount === 0 && !optional} onClick={onContinue}>{installedCount === tags.length ? "Continue" : installedCount === 0 ? "Continue without downloading" : `Continue with ${installedCount} of ${tags.length}`}</button>
      </div>
      {installedCount === 0 && !optional && <p className="muted small">Download at least the first model to continue.</p>}
    </section>
  );
}
