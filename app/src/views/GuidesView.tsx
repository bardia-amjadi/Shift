import { useState } from "react";
import { CONNECTION_GUIDES, MODEL_GUIDES } from "../guides/guides";
import { ConnectionGuideBody, ModelGuideBody, RegionNotice } from "./SetupWizard";

export function GuidesView({ openWizard }: { openWizard: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen(open === id ? null : id);
  return (
    <div className="stack">
      <section className="card">
        <h2>Setup guides</h2>
        <p className="muted small">Step-by-step help for every local model and every way of connecting a model. Sizes, prices and limits are approximate and change over time.</p>
        <div className="row"><button className="primary" onClick={openWizard}>Run the setup wizard</button></div>
      </section>
      <section className="card">
        <h2>Regions and VPNs</h2>
        <RegionNotice open />
      </section>
      <section className="card">
        <h2>Local models</h2>
        {MODEL_GUIDES.map((g) => (
          <div key={g.name} className="guide-item">
            <button className="link" aria-expanded={open === g.name} onClick={() => toggle(g.name)}>{g.title}</button>
            <span className="muted small"> {g.size}</span>
            {open === g.name && <><p className="muted small">{g.summary}</p><ModelGuideBody name={g.name} /></>}
          </div>
        ))}
      </section>
      <section className="card">
        <h2>Connecting a model</h2>
        {CONNECTION_GUIDES.map((g) => (
          <div key={g.id} className="guide-item">
            <button className="link" aria-expanded={open === g.id} onClick={() => toggle(g.id)}>{g.title}</button>
            <span className="muted small"> {g.blurb}</span>
            {open === g.id && <ConnectionGuideBody guide={g} />}
          </div>
        ))}
      </section>
    </div>
  );
}
