import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient, ProcessInfo } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Props { client: CoreClient; projectId: string; onClose: () => void }

/**
 * A command panel for the conversation's project folder. Not a full terminal: commands run without a TTY,
 * input is sent a line at a time, and full-screen programs do not work. Processes the assistant started show up here too.
 */
export function Terminal({ client, projectId, onClose }: Props) {
  const [list, setList] = useState<ProcessInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [out, setOut] = useState("");
  const [command, setCommand] = useState("");
  const [line, setLine] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sandboxed, setSandboxed] = useState(false);
  useEffect(() => { client.sandboxStatus().then((s) => setSandboxed(s.settings.enabled), () => undefined); }, [client]);
  const next = useRef(0);
  const logRef = useRef<HTMLPreElement>(null);

  const refreshList = useCallback(async () => {
    try {
      const l = await client.processes(projectId);
      setList(l);
      setSelected((cur) => cur ?? l[l.length - 1]?.id ?? null);
    } catch (e) { setError(message(e)); }
  }, [client, projectId]);

  useEffect(() => { void refreshList(); const t = setInterval(() => void refreshList(), 2000); return () => clearInterval(t); }, [refreshList]);

  useEffect(() => {
    next.current = 0; setOut("");
    if (!selected) return;
    let live = true;
    const poll = async () => {
      try {
        const r = await client.processOutput(selected, next.current);
        if (!live) return;
        if (r.output.text) setOut((o) => (o + r.output.text).slice(-60_000));
        next.current = r.output.next;
      } catch (e) { if (live) setError(message(e)); }
    };
    void poll();
    const t = setInterval(() => void poll(), 700);
    return () => { live = false; clearInterval(t); };
  }, [client, selected]);

  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight; }, [out]);

  const current = list.find((p) => p.id === selected);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    const c = command.trim();
    if (!c) return;
    try { const p = await client.startProcess(projectId, c); setCommand(""); setSelected(p.id); setError(null); await refreshList(); }
    catch (err) { setError(message(err)); }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try { await client.sendProcessInput(selected, line); setLine(""); } catch (err) { setError(message(err)); }
  }
  async function stop() {
    if (!selected) return;
    try { await client.stopProcess(selected); await refreshList(); } catch (err) { setError(message(err)); }
  }

  return (
    <section className="terminal" aria-label="Terminal">
      <header>
        <strong>Terminal</strong>
        <span className="muted small">{sandboxed ? "runs in the Docker sandbox" : "runs in the project folder on this computer"}</span>
        <span className="grow" />
        <button className="icon" aria-label="Close terminal" onClick={onClose}>×</button>
      </header>
      <div className="term-body">
        <ul className="term-list" aria-label="Processes">
          {list.length === 0 && <li className="muted small">Nothing running yet.</li>}
          {list.map((p) => (
            <li key={p.id}>
              <button className={p.id === selected ? "active" : ""} onClick={() => setSelected(p.id)} title={p.command}>
                <span className={`dot ${p.status}`} aria-hidden />
                <span className="ellipsis">{p.command}</span>
                {p.source === "assistant" && <span className="tag">Shift</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="term-main">
          <pre ref={logRef} className="term-log" aria-label="Output" tabIndex={0}>{out || (current ? "(no output yet)" : "Run a command below, for example: npm run dev")}</pre>
          {current && (
            <div className="term-status small muted">
              {current.status === "running" ? "Running" : `${current.status}${current.exitCode != null ? ` (exit code ${current.exitCode})` : ""}`}
              {current.status === "running" && <button className="link" onClick={() => void stop()}>Stop</button>}
            </div>
          )}
          {current?.status === "running" && (
            <form onSubmit={send} className="term-line">
              <input value={line} onChange={(e) => setLine(e.target.value)} placeholder="Send a line of input to this process" aria-label="Input line" />
              <button>Send</button>
            </form>
          )}
          <form onSubmit={run} className="term-line">
            <span aria-hidden className="prompt">$</span>
            <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Run a command" aria-label="Command" spellCheck={false} />
            <button className="primary" disabled={!command.trim()}>Run</button>
          </form>
          {error && <div className="banner error" role="alert">{error}</div>}
        </div>
      </div>
    </section>
  );
}
