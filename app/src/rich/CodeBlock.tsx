import { useState } from "react";
import { highlight } from "./highlight";

const LABEL: Record<string, string> = { js: "JavaScript", javascript: "JavaScript", ts: "TypeScript", typescript: "TypeScript", tsx: "TSX", jsx: "JSX", py: "Python", python: "Python", sh: "Shell", bash: "Shell", shell: "Shell", zsh: "Shell", powershell: "PowerShell", ps1: "PowerShell", cs: "C#", csharp: "C#", cpp: "C++", rs: "Rust", rust: "Rust", go: "Go", java: "Java", json: "JSON", yaml: "YAML", yml: "YAML", sql: "SQL", html: "HTML", css: "CSS", diff: "Diff", md: "Markdown", markdown: "Markdown", toml: "TOML", xml: "XML" };

export function CodeBlock({ code, lang, closed = true }: { code: string; lang: string; closed?: boolean }) {
  const [copied, setCopied] = useState(false);
  const lines = highlight(code, lang);
  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* selecting the text by hand still works */ }
  }
  return (
    <figure className="codeblock">
      <figcaption>
        <span>{LABEL[lang.toLowerCase()] ?? (lang || "Code")}</span>
        {!closed && <span className="muted small"> · writing…</span>}
        <span className="grow" />
        <button type="button" className="copy" onClick={() => void copy()} aria-label="Copy code">{copied ? "Copied" : "Copy"}</button>
      </figcaption>
      <pre><code>{lines.map((toks, i) => (
        <span key={i} className={toks.length === 1 && (toks[0].kind === "add" || toks[0].kind === "del") ? `ln ${toks[0].kind}` : "ln"}>
          {toks.map((t, j) => (t.kind && t.kind !== "add" && t.kind !== "del" ? <span key={j} className={`tk-${t.kind}`}>{t.text}</span> : t.text))}
          {"\n"}
        </span>
      ))}</code></pre>
    </figure>
  );
}
