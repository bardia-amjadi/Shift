import { VoiceSettingsView } from "./VoiceSettingsView";
import { useState } from "react";
import type { CoreClient, ProviderKindInfo, ProviderStatus } from "../core/client";
import type { Connection } from "../core/useEngine";
import type { EngineEvent, EngineVersion } from "../core/client";
import { ProvidersView } from "./ProvidersView";
import { KnowledgeView } from "./KnowledgeView";
import { WebSearchSettings } from "./WebSearchSettings";
import { GitHubSettings } from "./GitHubSettings";
import { SandboxSettings } from "./SandboxSettings";
import { TeamSettingsView } from "./TeamSettings";
import { LocalModelSettings } from "./LocalModelSettings";
import { SectionGuideBox } from "./SectionGuideBox";
import { GuidesView } from "./GuidesView";
import { EngineView } from "./EngineView";
import type { ThemeChoice } from "../core/theme";
import type { Design } from "../core/design";
import { DesignSettings } from "./DesignSettings";

type Section = "models" | "local" | "guides" | "team" | "library" | "search" | "github" | "sandbox" | "voice" | "appearance" | "engine";
const SECTIONS: { id: Section; label: string }[] = [
  { id: "models", label: "Models" },
  { id: "local", label: "Local model" },
  { id: "guides", label: "Setup guides" },
  { id: "team", label: "Model team" },
  { id: "library", label: "Library & memory" },
  { id: "search", label: "Web search" },
  { id: "sandbox", label: "Sandbox" },
  { id: "github", label: "GitHub" },
  { id: "voice", label: "Voice" },
  { id: "appearance", label: "Appearance" },
  { id: "engine", label: "Engine" },
];

interface Props {
  client: CoreClient;
  providers: ProviderStatus[];
  kinds: ProviderKindInfo[];
  storage: { description: string; osBacked: boolean } | null;
  refresh: () => Promise<void>;
  connection: Connection;
  version: EngineVersion | null;
  events: EngineEvent[];
  theme: ThemeChoice;
  design: Design;
  setDesign: (d: Design) => void;
  resetDesign: () => void;
  setTheme: (t: ThemeChoice) => void;
  onClose: () => void;
  initial?: Section;
  openWizard: () => void;
}

export function SettingsView({ client, providers, kinds, storage, refresh, connection, version, events, theme, setTheme, design, setDesign, resetDesign, onClose, initial, openWizard }: Props) {
  const [section, setSection] = useState<Section>(initial ?? "models");
  return (
    <div className="settings" role="dialog" aria-label="Settings">
      <nav className="settings-nav">
        <button className="back" onClick={onClose}>← Back to chat</button>
        <h2>Settings</h2>
        {SECTIONS.map((s) => (
          <button key={s.id} className={section === s.id ? "item active" : "item"} onClick={() => setSection(s.id)}>{s.label}</button>
        ))}
      </nav>
      <div className="settings-body">
        <SectionGuideBox id={section} key={section} />
        {section === "models" && <ProvidersView client={client} providers={providers} kinds={kinds} storage={storage} refresh={refresh} />}
        {section === "library" && <KnowledgeView client={client} providers={providers} events={events.length} />}
        {section === "search" && <WebSearchSettings client={client} />}
        {section === "appearance" && (
          <>
          <section className="card">
            <h2>Appearance</h2>
            <div className="seg" role="radiogroup" aria-label="Theme">
              {(["system", "light", "dark"] as ThemeChoice[]).map((t) => (
                <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? "active" : ""} onClick={() => setTheme(t)}>
                  {t === "system" ? "Match system" : t === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
          </section>
          <DesignSettings design={design} setDesign={setDesign} reset={resetDesign} />
          </>
        )}
        {section === "local" && <LocalModelSettings client={client} refresh={refresh} />}
        {section === "guides" && <GuidesView openWizard={openWizard} />}
        {section === "team" && <TeamSettingsView client={client} providers={providers} />}
        {section === "sandbox" && <SandboxSettings client={client} />}
        {section === "github" && <GitHubSettings client={client} />}
        {section === "voice" && <VoiceSettingsView client={client} providers={providers} />}
        {section === "engine" && <EngineView connection={connection} version={version} events={events} />}
      </div>
    </div>
  );
}
