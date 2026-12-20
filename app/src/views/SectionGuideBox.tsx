import { useState } from "react";
import { SECTION_GUIDES } from "../guides/sections";

export function SectionGuideBox({ id }: { id: string }) {
  const g = SECTION_GUIDES[id];
  const [open, setOpen] = useState(false);
  if (!g) return null;
  return (
    <div className="section-guide">
      <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide guide" : "Guide: " + g.title}</button>
      {open && (
        <div className="guide-body">
          <ol className="guide-list">{g.steps.map((x) => <li key={x}>{x}</li>)}</ol>
          {g.tips.map((x) => <p key={x} className="small muted">{x}</p>)}
        </div>
      )}
    </div>
  );
}
