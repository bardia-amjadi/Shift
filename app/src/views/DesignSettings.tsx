import { useState } from "react";
import { CHAT_WIDTH, DEFAULT_DESIGN, FONTS, SWATCHES, parseDesignText, type Design } from "../core/design";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** The person's own look: accent colour, font, text size, density, corners and chat width. Changes apply instantly and are kept on this computer. */
export function DesignSettings({ design, setDesign, reset }: { design: Design; setDesign: (d: Design) => void; reset: () => void }) {
  const [hex, setHex] = useState(design.accent ?? "");
  const [paste, setPaste] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const set = <K extends keyof Design>(k: K, v: Design[K]) => setDesign({ ...design, [k]: v });
  const custom = design.accent && !SWATCHES.some((s) => s.value === design.accent);

  function pickAccent(value: string | null) { setHex(value ?? ""); set("accent", value); }
  function typeHex(v: string) {
    setHex(v);
    if (HEX.test(v)) set("accent", v.toLowerCase());
  }
  async function copy() {
    try { await navigator.clipboard.writeText(JSON.stringify(design, null, 2)); setNote("Copied. Paste it into another Shift to use the same design."); }
    catch { setNote("Could not copy automatically. Select the text in the box and copy it."); setPaste(JSON.stringify(design, null, 2)); }
  }
  function applyPasted() {
    const d = parseDesignText(paste);
    if (!d) { setNote("That is not a Shift design. Nothing was changed."); return; }
    setDesign(d); setHex(d.accent ?? ""); setNote("Design applied."); setPaste("");
  }

  return (
    <section className="card">
      <h2>Your design</h2>
      <p className="muted small">Make Shift look the way you like. It changes at once and stays on this computer. Colours are kept readable in both light and dark.</p>

      <div role="radiogroup" aria-label="Accent colour" className="swatches">
        <button className="swatch auto" role="radio" aria-checked={design.accent === null} aria-label="Default accent" title="Default" onClick={() => pickAccent(null)} />
        {SWATCHES.map((s) => (
          <button key={s.value} className="swatch" role="radio" aria-checked={design.accent === s.value} aria-label={s.name} title={s.name} style={{ background: s.value }} onClick={() => pickAccent(s.value)} />
        ))}
        <input type="color" aria-label="Pick any colour" value={HEX.test(design.accent ?? "") ? design.accent! : "#4f46e5"} onChange={(e) => pickAccent(e.target.value)} />
        <input aria-label="Accent colour code" className="hex" size={8} placeholder="#4f46e5" value={hex} spellCheck={false} onChange={(e) => typeHex(e.target.value)} />
        {custom && <span className="muted small">custom</span>}
      </div>

      <div className="design-grid">
        <label>Font
          <select value={design.font} onChange={(e) => set("font", e.target.value as Design["font"])}>
            {Object.entries(FONTS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
          </select>
        </label>
        <label>Text size
          <select value={design.textSize} onChange={(e) => set("textSize", e.target.value as Design["textSize"])}>
            <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
          </select>
        </label>
        <label>Spacing
          <select value={design.density} onChange={(e) => set("density", e.target.value as Design["density"])}>
            <option value="compact">Compact</option><option value="comfortable">Comfortable</option><option value="spacious">Spacious</option>
          </select>
        </label>
        <label>Corners
          <select value={design.radius} onChange={(e) => set("radius", e.target.value as Design["radius"])}>
            <option value="sharp">Sharp</option><option value="soft">Soft</option><option value="round">Round</option>
          </select>
        </label>
        <label>Chat width
          <select value={design.chatWidth} onChange={(e) => set("chatWidth", e.target.value as Design["chatWidth"])}>
            {(Object.keys(CHAT_WIDTH) as Design["chatWidth"][]).map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
          </select>
        </label>
      </div>

      <div className="design-preview" aria-label="Preview">
        <div className="msg user"><div className="bubble">How do I back up my notes?</div></div>
        <div className="msg assistant">Copy the folder to a second drive, or keep a zip of it. Want me to bundle it for you?</div>
        <div className="row"><button className="primary">Bundle it</button><button>Not now</button><span className="badge">preview</span></div>
      </div>

      <div className="row">
        <button onClick={() => { reset(); setHex(""); setNote(null); }} disabled={JSON.stringify(design) === JSON.stringify(DEFAULT_DESIGN)}>Reset to default</button>
        <button onClick={() => void copy()}>Copy my design</button>
      </div>
      <div className="design-share">
        <label className="small muted">Use a design someone shared
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder='{"accent":"#0d9488","font":"serif", …}' spellCheck={false} />
        </label>
        <div className="row"><button onClick={applyPasted} disabled={!paste.trim()}>Apply pasted design</button>{note && <span className="muted small" role="status">{note}</span>}</div>
      </div>
      <p className="muted small">Fonts are the ones already on your computer; Shift does not download fonts.</p>
    </section>
  );
}
