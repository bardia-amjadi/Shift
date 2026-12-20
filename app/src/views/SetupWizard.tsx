import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient, LocalModelsResponse, OllamaSetupInfo, ProviderStatus } from "../core/client";
import { CONNECTION_GUIDES, MODEL_GUIDES, WINDOWS_OLLAMA_NOTES, type ConnectionGuide } from "../guides/guides";
import { PLANS, guideFor, planTeam, type Connected, type Plan, type PlannedTeam } from "../guides/plans";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const mb = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1e6)) + " MB");

type Step = "welcome" | "plan" | "custom" | "local-ollama" | "local-model" | "cloud-pick" | "cloud-key" | "done";

interface Props {
  client: CoreClient;
  providers: ProviderStatus[];
  refresh: () => Promise<void>;
  onClose: () => void;
  /** Called when a plan has chosen the chat model, so the chat starts on it. */
  onMainModel?: (providerId: string, model: string) => void;
  /** Close the wizard and open Settings → Model team. */
  onOpenTeam?: () => void;
}

export function SetupWizard({ client, providers, refresh, onClose, onMainModel, onOpenTeam }: Props) {
  const [step, setStep] = useState<Step>("welcome");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [guide, setGuide] = useState<ConnectionGuide | null>(null);
  const [doneNote, setDoneNote] = useState("");

  const finish = (note: string) => { setDoneNote(note); setStep("done"); };
  const order: Step[] = ["welcome", step.startsWith("local") ? "local-ollama" : "cloud-pick", step.startsWith("local") ? "local-model" : "cloud-key", "done"];
  const at = Math.max(0, order.indexOf(step));

  return (
    <div className="wizard" role="dialog" aria-label="Set up Shift">
      <div className="wizard-card">
        <header className="wizard-head">
          <span className="brand">Shift</span>
          {(step.startsWith("local") || step.startsWith("cloud")) && <ol className="wizard-steps" aria-label="Progress">
            {["Choose", "Set up", "Pick", "Ready"].map((l, i) => <li key={l} className={i === at ? "on" : i < at ? "past" : ""}>{l}</li>)}
          </ol>}
          <span className="grow" />
          {step !== "done" && <button className="link" onClick={onClose}>Skip for now</button>}
        </header>

        {step === "welcome" && (
          <section>
            <h1>Let's get Shift ready</h1>
            <p className="muted">Shift needs an AI model to think with. Choose a plan. Each one sets up your models, backups and web search for you, with a guide at every step. You can change everything later in Settings.</p>
            {providers.length > 0 && <p className="banner ok" role="status">You already have {providers.length} model provider{providers.length === 1 ? "" : "s"} connected.</p>}
            <div className="choice-grid three">
              {PLANS.map((p) => (
                <button key={p.id} className="choice" onClick={() => { setPlan(p); setStep("plan"); }}>
                  <b>{p.title}</b>
                  <span>{p.tagline}</span>
                  <em>{p.id === "company" ? "Paid: you pay the providers per use" : "Free: online and offline together"}</em>
                </button>
              ))}
              <button className="choice" onClick={() => setStep("custom")}>
                <b>Customize</b>
                <span>Pick your own models and providers, one by one.</span>
                <em>For people who know what they want</em>
              </button>
            </div>
            <p className="muted small">Shift does not include a model. Nothing is installed, downloaded or paid for until you press a button.</p>
          </section>
        )}

        {step === "plan" && plan && <PlanFlow client={client} plan={plan} onBack={() => setStep("welcome")} refresh={refresh} onMainModel={onMainModel} onDone={() => onClose()} />}

        {step === "custom" && (
          <section>
            <h1>Customize</h1>
            <p className="muted">Choose where your model runs. You can add more later in Settings → Models, and the Model team there lets you choose a planner, a reviewer and backups.</p>
            <div className="choice-grid">
              <button className="choice" onClick={() => setStep("local-ollama")}>
                <b>Run a model on this computer</b>
                <span>Free and private. Works offline. Shift installs what is needed and walks you through it.</span>
              </button>
              <button className="choice" onClick={() => setStep("cloud-pick")}>
                <b>Use an online model</b>
                <span>Claude, GPT, Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Cerebras or your own server.</span>
              </button>
            </div>
            <div className="row"><button onClick={() => setStep("welcome")}>Back</button></div>
          </section>
        )}

        {step === "local-ollama" && <OllamaStep client={client} onBack={() => setStep("custom")} onReady={() => setStep("local-model")} />}
        {step === "local-model" && <ModelStep client={client} refresh={refresh} onBack={() => setStep("local-ollama")} onDone={(m) => finish(`${m} is ready on this computer.`)} />}

        {step === "cloud-pick" && (
          <section>
            <h1>Which service?</h1>
            <p className="muted">Each one has a short guide for getting a key.</p>
            <div className="choice-grid">
              {CONNECTION_GUIDES.map((g) => (
                <button key={g.id} className="choice" onClick={() => { setGuide(g); setStep("cloud-key"); }}>
                  <b>{g.title} <span className={`pill ${g.price}`}>{g.price === "paid" ? "Paid" : g.price === "free" ? "Free plan" : "Free or paid"}</span></b><span>{g.blurb}</span>
                </button>
              ))}
            </div>
            <div className="row"><button onClick={() => setStep("custom")}>Back</button></div>
          </section>
        )}
        {step === "cloud-key" && guide && <ConnectStep client={client} guide={guide} providers={providers} refresh={refresh} onBack={() => setStep("cloud-pick")} onDone={(n) => finish(`${n} is connected.`)} />}

        {step === "done" && (
          <section>
            <h1>You're ready</h1>
            <p className="banner ok" role="status">{doneNote}</p>
            <p className="muted">Just type in the chat. Shift picks the tools it needs. Settings has guides for every model and connection if you want to add more.</p>
            <div className="row"><button className="primary" onClick={onClose}>Start chatting</button>{onOpenTeam && <button onClick={onOpenTeam}>Choose planner, reviewer and backups myself</button>}</div>
          </section>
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

export function ModelStep({ client, refresh, onBack, onDone }: { client: CoreClient; refresh: () => Promise<void>; onBack: () => void; onDone: (m: string) => void }) {
  const [data, setData] = useState<LocalModelsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const finished = useRef(false);
  const seenActive = useRef(new Set<string>());

  const load = useCallback(async () => {
    try { setData(await client.localModels()); setError(null); } catch (e) { setError(message(e)); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const pulls = data?.status.pulls ?? [];
  const active = pulls.some((p) => !p.done && !p.error && p.status !== "cancelled");
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(), 1000);
    return () => clearInterval(t);
  }, [active, load]);
  useEffect(() => {
    // Only a download that ran while this step was open counts; an older finished one must not skip the step.
    for (const p of pulls) if (!p.done && !p.error && p.status !== "cancelled") seenActive.current.add(p.model);
    const done = pulls.find((p) => p.done && !p.error && seenActive.current.has(p.model));
    if (done && !finished.current) { finished.current = true; void refresh().then(() => onDone(done.model)); }
  }, [pulls, refresh, onDone]);

  const s = data?.status;
  return (
    <section>
      <h1>Pick a model</h1>
      <p className="muted">Start with the recommended one. You can add others later. Figures are approximate.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      <div className="local-list">
        {s?.catalog.map((m) => {
          const g = MODEL_GUIDES.find((x) => x.name === m.name);
          const pull = pulls.find((p) => p.model === m.name);
          const on = !!pull && !pull.done && !pull.error && pull.status !== "cancelled";
          const pct = pull && pull.total > 0 ? Math.min(100, Math.round((pull.completed / pull.total) * 100)) : 0;
          const have = s.installed.some((n) => n === m.name || n === m.name + ":latest");
          return (
            <div key={m.name} className="local-model">
              <div className="local-head">
                <b>{g?.title ?? m.label}</b> <span className="muted small">{g?.size ?? m.size}</span>
                <span className="grow" />
                {have ? <button className="primary" onClick={() => onDone(m.name)}>Use this</button>
                  : on ? <button onClick={() => void client.cancelPull(m.name).then(load)}>Cancel</button>
                  : <button className="primary" disabled={!s.ollamaRunning} onClick={() => void client.pullModel(m.name).then(load).catch((e) => setError(message(e)))}>Download</button>}
              </div>
              <p className="muted small">{g?.summary ?? m.note}</p>
              {on && <div className="local-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Downloading ${m.name}`}><div style={{ width: `${pct}%` }} /><span className="muted small">{pull!.total > 0 ? `${mb(pull!.completed)} of ${mb(pull!.total)} · ${pct}%` : pull!.status}</span></div>}
              {pull?.error && <p className="small bad" role="alert">{pull.error}</p>}
              {g && <button className="link" onClick={() => setOpen(open === m.name ? null : m.name)}>{open === m.name ? "Hide guide" : "Read the guide"}</button>}
              {g && open === m.name && <ModelGuideBody name={m.name} />}
            </div>
          );
        })}
      </div>
      <div className="row"><button onClick={onBack}>Back</button></div>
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

export function ConnectStep({ client, guide, providers, refresh, onBack, onDone }: { client: CoreClient; guide: ConnectionGuide; providers: ProviderStatus[]; refresh: () => Promise<void>; onBack: () => void; onDone: (name: string, providerId: string) => void }) {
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
        {error && <div className="banner error" role="alert">Could not connect: {error}<br /><span className="small">If this service is blocked in your region, or the key was rejected, go Back and choose another provider or a model on this computer.</span></div>}
        <div className="row"><button type="button" onClick={onBack}>Back</button><button className="primary" type="submit" disabled={busy || !ready}>{busy ? "Connecting…" : "Connect"}</button></div>
      </form>
    </section>
  );
}


type FlowPhase = { kind: "intro" } | { kind: "slot"; index: number } | { kind: "apply" } | { kind: "summary" };

function PlanFlow({ client, plan, onBack, refresh, onMainModel, onDone }: {
  client: CoreClient; plan: Plan; onBack: () => void; refresh: () => Promise<void>;
  onMainModel?: (providerId: string, model: string) => void; onDone: () => void;
}) {
  const [phase, setPhase] = useState<FlowPhase>({ kind: "intro" });
  const [connected, setConnected] = useState<Connected[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);          // a guide id, or "local"
  const [localStage, setLocalStage] = useState<"ollama" | "model">("ollama");
  const [existing, setExisting] = useState<ProviderStatus[]>([]);
  const [result, setResult] = useState<{ team: PlannedTeam; teamOn: boolean; search: string; labels: Record<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { client.providers().then((r) => setExisting(r.providers)).catch(() => undefined); }, [client]);

  const slot = phase.kind === "slot" ? plan.slots[phase.index] : null;
  const next = () => {
    setChosen(null); setLocalStage("ollama");
    if (phase.kind === "slot" && phase.index + 1 < plan.slots.length) setPhase({ kind: "slot", index: phase.index + 1 });
    else setPhase({ kind: "apply" });
  };

  async function apply() {
    setError(null);
    try {
      const fresh = await client.providers();
      const kindOf = (id: string) => fresh.providers.find((p) => p.id === id);
      const models: Record<string, import("../core/client").ModelInfo[]> = {};
      for (const c of connected) {
        if (c.guideId === "ollama") continue;
        try { models[c.providerId] = await client.models(c.providerId); } catch { models[c.providerId] = []; }
      }
      const team = planTeam(plan, connected, models);
      const labels: Record<string, string> = {};
      for (const c of connected) labels[c.providerId] = kindOf(c.providerId)?.displayName ?? c.title;

      // The chat starts on the main model; the planner is skipped when it would be the same model.
      if (team.main) onMainModel?.(team.main.providerId, team.main.model);
      const planner = team.planner && team.main && team.planner.providerId === team.main.providerId && team.planner.model === team.main.model ? null : team.planner;
      const members = [planner, team.reviewer, ...team.backups].filter(Boolean);
      const teamOn = members.length > 0;
      if (teamOn) {
        await client.setTeamSettings({
          enabled: true, planner, reviewer: team.reviewer, fallback: team.backups[0] ?? null,
          moreBackups: team.backups.slice(1), when: "complex",
        });
      }
      // Web search that needs no setup: Wikipedia, unless something better is already configured.
      let search = "Web search was already set up.";
      const cur = await client.searchSettings();
      if (!cur.configured) { await client.setSearchSettings({ backend: "wikipedia" }); search = "Wikipedia (free, no key)."; }
      else search = "Your existing web search.";
      await client.setLightweight({ searchFirst: true }).catch(() => undefined);
      await refresh();
      setResult({ team: { ...team, planner }, teamOn, search, labels });
      setPhase({ kind: "summary" });
    } catch (e) { setError(message(e)); }
  }

  useEffect(() => { if (phase.kind === "apply") void apply(); }, [phase.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const taken = new Set(connected.map((c) => c.guideId));
  const label = (c: { providerId: string; model: string } | null, labels: Record<string, string>) =>
    c ? `${labels[c.providerId] ?? (c.providerId === "ollama" || c.providerId.startsWith("ollama") ? "Ollama (this computer)" : c.providerId)} · ${c.model}` : "Not set";

  if (phase.kind === "intro") {
    return (
      <section>
        <h1>{plan.title} plan</h1>
        <p className="muted">{plan.tagline}</p>
        <ul className="guide-list">{plan.bullets.map((b) => <li key={b}>{b}</li>)}</ul>
        <p className="small"><b>Cost:</b> {plan.cost}</p>
        <p className="small muted">{plan.searchNote}</p>
        <p className="small muted">You will connect up to {plan.slots.length} things, one at a time, each with a short guide. Every step except the first is optional: a plan with only the first still works, and you can add the rest later.</p>
        <div className="row"><button onClick={onBack}>Back</button><button className="primary" onClick={() => setPhase({ kind: "slot", index: 0 })}>Start</button></div>
      </section>
    );
  }

  if (phase.kind === "apply") {
    return (
      <section>
        <h1>Putting it together</h1>
        {error ? (
          <>
            <div className="banner error" role="alert">{error}</div>
            <div className="row"><button className="primary" onClick={() => void apply()}>Try again</button><button onClick={onDone}>Skip for now</button></div>
          </>
        ) : <p className="muted" role="status">Choosing models, setting up backups and web search…</p>}
      </section>
    );
  }

  if (phase.kind === "summary" && result) {
    const { team } = result;
    return (
      <section>
        <h1>You're ready</h1>
        <p className="muted">This is what Shift set up. All of it can be changed in Settings → Models and Settings → Model team.</p>
        <dl className="summary">
          <dt>Chat model</dt><dd>{label(team.main, result.labels)}</dd>
          <dt>Planner (hard tasks)</dt><dd>{team.planner ? label(team.planner, result.labels) : "The chat model plans for itself"}</dd>
          <dt>Reviewer</dt><dd>{label(team.reviewer, result.labels)}</dd>
          <dt>Backups, in order</dt><dd>{team.backups.length ? team.backups.map((b, i) => <div key={i}>{i + 1}. {label(b, result.labels)}</div>) : "None yet"}</dd>
          <dt>Web search</dt><dd>{result.search}</dd>
        </dl>
        {team.notes.map((n) => <p key={n} className="banner" role="status">{n}</p>)}
        {!result.teamOn && <p className="muted small">Add a second provider later and Shift will use it as a reviewer and backup.</p>}
        <div className="row"><button className="primary" onClick={onDone}>Start chatting</button></div>
      </section>
    );
  }

  if (!slot) return null;
  const index = phase.kind === "slot" ? phase.index : 0;
  const options = slot.options.filter((id) => !taken.has(id));
  const head = (
    <>
      <p className="muted small">{plan.title} plan · step {index + 1} of {plan.slots.length}</p>
      <h1>{slot.title}</h1>
      <p className="muted">{slot.why}</p>
    </>
  );

  // The offline slot reuses the Ollama and model steps.
  if (slot.allowLocal && chosen === "local") {
    return localStage === "ollama" ? (
      <section>
        {head}
        <OllamaStep client={client} onBack={() => setChosen(null)} onReady={() => setLocalStage("model")} />
      </section>
    ) : (
      <section>
        {head}
        <ModelStep client={client} refresh={refresh} onBack={() => setLocalStage("ollama")} onDone={async (m) => {
          const list = await client.providers().then((r) => r.providers).catch(() => [] as ProviderStatus[]);
          const o = list.find((p) => p.kind === "ollama");
          if (o) setConnected((c) => [...c, { slot: slot.id, providerId: o.id, guideId: "ollama", title: "Ollama", localModel: m }]);
          next();
        }} />
      </section>
    );
  }

  if (chosen && chosen !== "local") {
    const g = guideFor(chosen as never) as ConnectionGuide;
    return (
      <section>
        {head}
        <ConnectStep client={client} guide={g} providers={existing} refresh={refresh} onBack={() => setChosen(null)}
          onDone={(title, id) => { setConnected((c) => [...c, { slot: slot.id, providerId: id, guideId: g.id, title }]); setExisting((e) => [...e, { id, kind: g.kind, displayName: title, baseUrl: "", enabled: true, hasKey: true, isLocal: false }]); next(); }} />
      </section>
    );
  }

  return (
    <section>
      {head}
      <div className="choice-grid">
        {options.map((id) => {
          const g = guideFor(id)!;
          return (
            <button key={id} className="choice" onClick={() => setChosen(id)}>
              <b>{g.title} <span className={`pill ${g.price}`}>{g.price === "paid" ? "Paid" : g.price === "free" ? "Free plan" : "Free or paid"}</span></b><span>{g.blurb}</span><em>{g.cost.split(". ")[0]}</em>
            </button>
          );
        })}
        {slot.allowLocal && (
          <button className="choice" onClick={() => { setChosen("local"); setLocalStage("ollama"); }}>
            <b>A model on this computer</b><span>Shift installs Ollama (Windows) and downloads a model you choose. Free, private, works with no internet, and never blocked.</span><em>Free · offline</em>
          </button>
        )}
      </div>
      <div className="row">
        <button onClick={() => (index === 0 ? setPhase({ kind: "intro" }) : setPhase({ kind: "slot", index: index - 1 }))}>Back</button>
        {slot.optional ? <button onClick={next}>Skip this step</button> : <span className="muted small">This step is needed. Or choose Back and pick another plan.</span>}
      </div>
    </section>
  );
}
