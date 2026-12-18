import { VoiceSettingsView } from "./VoiceSettingsView";
import { useState } from "react";
import type { CoreClient, ProviderKindInfo, ProviderStatus } from "../core/client";
import type { Connection } from "../core/useEngine";
import type { EngineEvent, EngineVersion } from "../core/client";
import { ProvidersView } from "./ProvidersView";
import { KnowledgeView } from "./KnowledgeView";
import { WebSearchSettings } from "./WebSearchSettings";
import { EngineView } from "./EngineView";
import type { ThemeChoice } from "../core/theme";

type Section = "models" | "library" | "search" | "voice" | "appearance" | "engine";
const SECTIONS: { id: Section; label: string }[] = [
  { id: "models", label: "Models" },
  { id: "library", label: "Library & memory" },
  { id: "search", label: "Web search" },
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
  setTheme: (t: ThemeChoice) => void;
  onClose: () => void;
  initial?: Section;
}

export function SettingsView({ client, providers, kinds, storage, refresh, connection, version, events, theme, setTheme, onClose, initial }: Props) {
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
        {section === "models" && <ProvidersView client={client} providers={providers} kinds={kinds} storage={storage} refresh={refresh} />}
        {section === "library" && <KnowledgeView client={client} providers={providers} events={events.length} />}
        {section === "search" && <WebSearchSettings client={client} />}
        {section === "appearance" && (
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
        )}
        {section === "voice" && <VoiceSettingsView client={client} providers={providers} />}
        {section === "engine" && <EngineView connection={connection} version={version} events={events} />}
      </div>
    </div>
  );
}
