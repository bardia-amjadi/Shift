import { useCallback, useEffect, useRef, useState } from "react";
import { useEngine, useProviders } from "./core/useEngine";
import { useModelSelection } from "./core/useModelSelection";
import { useTheme } from "./core/theme";
import { useDesign } from "./core/design";
import type { ConversationSummary } from "./core/client";
import { ConversationView } from "./views/ConversationView";
import { SetupWizard } from "./views/SetupWizard";
import { SettingsView } from "./views/SettingsView";

export function App() {
  const { client, connection, version, events } = useEngine();
  const { providers, kinds, storage, error, refresh } = useProviders(client, connection === "online");
  const [theme, setTheme] = useTheme();
  const [design, setDesign, resetDesign] = useDesign(theme);
  const [openId, setOpenId] = useState<string | null>(null);
  const [settings, setSettings] = useState<false | "models" | "local" | "guides" | "team">(false);
  const [wizard, setWizard] = useState(false);
  const [installerSetup, setInstallerSetup] = useState(false);
  useEffect(() => {
    (async () => {
      try { const { invoke } = await import("@tauri-apps/api/core"); if (await invoke<boolean>("setup_mode")) { setInstallerSetup(true); setWizard(true); } } catch { /* not running inside the desktop shell */ }
    })();
  }, []);
  const [wizardSeen, setWizardSeen] = useState(() => { try { return localStorage.getItem("shift.setup.dismissed") === "1"; } catch { return false; } });
  const [list, setList] = useState<ConversationSummary[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const sel = useModelSelection(client, providers, kinds);

  const reload = useCallback(() => {
    if (!client) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      client.conversations().then((l) => { setList(l); setListError(null); }).catch((e) => setListError(e instanceof Error ? e.message : String(e)));
    }, 200);
  }, [client]);

  useEffect(() => {
    if (!client || connection !== "online") return;
    reload();
    return client.subscribe({
      onEvent: (e) => { if (e.type === "task.created" || e.type === "task.changed" || e.type === "approval.requested") reload(); },
    });
  }, [client, connection, reload]);

  const closeWizard = () => {
    setWizard(false); setWizardSeen(true);
    try { localStorage.setItem("shift.setup.dismissed", "1"); } catch { /* the wizard may show again next time */ }
  };
  // First run: no provider yet and the person has not skipped setup.
  const firstRun = connection === "online" && providers.length === 0 && !wizardSeen && !error;
  if (client && (wizard || firstRun)) {
    return <SetupWizard client={client} providers={providers} refresh={refresh} onClose={closeWizard} onMainModel={(p, m) => { sel.setProviderId(p); sel.setModel(m); }} onOpenTeam={() => { closeWizard(); setSettings("team"); }} installerMode={installerSetup} />;
  }

  if (client && settings) {
    return (
      <>
        {error && <div className="banner error">{error}</div>}
        <SettingsView client={client} providers={providers} kinds={kinds} storage={storage} refresh={refresh}
          connection={connection} version={version} events={events} theme={theme} setTheme={setTheme} design={design} setDesign={setDesign} resetDesign={resetDesign} initial={settings} openWizard={() => { setSettings(false); setWizard(true); }} onClose={() => setSettings(false)} />
      </>
    );
  }

  const label = connection === "online" ? "Ready" : connection === "connecting" ? "Connecting…" : "Engine not running";

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><i className="logo" aria-hidden>S</i> Shift</div>
        <button className="primary new" onClick={() => setOpenId(null)}>New chat</button>
        <nav className="convs" aria-label="Conversations">
          {list.length === 0 && connection === "online" && <p className="muted small pad">Your conversations appear here.</p>}
          {list.map((c) => (
            <div key={c.id} className={c.id === openId ? "conv-item active" : "conv-item"}>
              <button className="grow ellipsis" onClick={() => setOpenId(c.id)} title={c.title}>
                {(c.status === "running" || c.status === "waitingApproval") && <i className={c.status === "waitingApproval" ? "dot warn" : "pulse"} aria-label={c.status === "waitingApproval" ? "Needs approval" : "Working"} />}
                {c.title}
              </button>
              <button className="x" aria-label={`Delete ${c.title}`} title="Delete conversation" onClick={async () => {
                if (!window.confirm(`Delete “${c.title}”? Files it created are kept.`)) return;
                try { await client?.deleteConversation(c.id); if (openId === c.id) setOpenId(null); reload(); } catch { /* shown on next refresh */ }
              }}>×</button>
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <span className={`status ${connection}`} role="status"><i aria-hidden /> {label}</span>
          <button className="icon" aria-label="Settings" title="Settings" onClick={() => setSettings("models")}>⚙</button>
        </div>
      </aside>

      <main className="main">
        {listError && <div className="banner error">{listError}</div>}
        {connection !== "online" || !client ? (
          <section className="card empty">
            <h2>{connection === "connecting" ? "Connecting to the engine…" : "The engine is not running"}</h2>
            <p className="muted">
              {connection === "connecting" ? "This should only take a moment." : "Restart Shift. If it keeps happening, open Settings → Engine for details."}
            </p>
          </section>
        ) : (
          <ConversationView client={client} conversationId={openId} sel={sel}
            onCreated={(id) => { setOpenId(id); reload(); }} openSettings={(section) => setSettings(section ?? "models")} openWizard={() => setWizard(true)} />
        )}
      </main>
    </div>
  );
}
