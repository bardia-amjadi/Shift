import { useCallback, useEffect, useState } from "react";
import type { CheckReport, CoreClient, TaskView } from "../core/client";

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** A live picture of the current task, rebuilt from the task state on every event: stage, plan, files, latest results, problems. */
function ProjectCheck({ task, client }: { task: TaskView; client: CoreClient }) {
  const [report, setReport] = useState<CheckReport | null>(null);
  const [canCheck, setCanCheck] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checks = task.steps.filter((s) => s.tool === "check_project").length;

  const load = useCallback(async () => {
    try { const r = await client.latestCheck(task.projectId); setReport(r.report); setCanCheck(r.canCheck); } catch { /* shown as nothing yet */ }
  }, [client, task.projectId]);
  useEffect(() => { void load(); }, [load, checks, task.status]);

  async function run() {
    setRunning(true); setError(null);
    try { setReport(await client.runCheck(task.projectId)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setRunning(false); }
  }

  return (
    <div className="live-check">
      <h4>Project check</h4>
      {report ? (
        <>
          <p className={`small check-${report.passed === true ? "ok" : report.passed === false ? "bad" : "none"}`}>
            <strong>{report.passed === true ? "Passed" : report.passed === false ? "Failed" : "Not run"}</strong> · {report.projectType} · {report.where}
          </p>
          <ul className="live-steps">
            {report.steps.map((s) => (
              <li key={s.name} className={s.status}>
                <span aria-hidden>{s.status === "passed" ? "✓" : s.status === "failed" ? "✕" : "–"}</span> {s.name}
                {s.status === "failed" && s.output && <pre>{s.output.slice(-300)}</pre>}
              </li>
            ))}
          </ul>
          {report.steps.length === 0 && <p className="muted small">{report.summary}</p>}
        </>
      ) : <p className="muted small">{canCheck ? "Not checked yet." : "Nothing to check yet: no project files Shift recognises."}</p>}
      <button disabled={running || !canCheck} onClick={() => void run()}>{running ? "Checking…" : "Check now"}</button>
      {error && <p className="viz-error small" role="alert">{error}</p>}
    </div>
  );
}

export function LiveView({ task, client, onClose }: { task: TaskView; client: CoreClient; onClose: () => void }) {
  const done = task.plan.filter((p) => p.status === "done").length;
  const current = task.plan.find((p) => p.status === "in_progress");
  const upcoming = task.plan.filter((p) => p.status === "pending");
  const tools = task.steps.filter((s) => s.kind === "tool");
  const results = tools.filter((s) => ["run_command", "start_process", "git_commit", "git_push", "screenshot_page"].includes(s.tool ?? "")).slice(-4).reverse();
  const problems = tools.filter((s) => s.status === "error" || s.status === "denied").slice(-4).reverse();
  const active = task.status === "running" || task.status === "waitingApproval";
  const pct = task.plan.length ? Math.round((done / task.plan.length) * 100) : null;

  return (
    <section className="liveview" aria-label="Live view of the work">
      <header>
        <strong>Live view</strong>
        <span className={`badge ${active ? "online" : ""}`}>{task.status === "waitingApproval" ? "Waiting for you" : active ? "Working" : task.status}</span>
        <span className="grow" />
        <button className="icon" aria-label="Close live view" onClick={onClose}>×</button>
      </header>
      <div className="live-grid">
        <div>
          <h4>Stage</h4>
          {task.plan.length === 0 ? <p className="muted small">No plan yet. {active ? "Shift is deciding what to do." : ""}</p> : (
            <>
              <div className="progress" role="progressbar" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label="Plan progress"><i style={{ width: `${pct}%` }} /></div>
              <p className="small muted">{done} of {task.plan.length} steps done{current ? ` · now: ${current.text}` : ""}</p>
              <ul className="live-plan">
                {task.plan.map((p, i) => <li key={i} className={p.status}><span aria-hidden>{p.status === "done" ? "✓" : p.status === "in_progress" ? "●" : "○"}</span> {p.text}</li>)}
              </ul>
            </>
          )}
          {upcoming.length > 0 && current && <p className="small muted">Up next: {upcoming[0].text}</p>}
        </div>
        <div>
          <h4>Files</h4>
          {task.fileChanges.length === 0 ? <p className="muted small">No files changed yet.</p> : (
            <ul className="live-files">{task.fileChanges.slice(-10).reverse().map((f, i) => <li key={i}><span className="tag">{f.action}</span> <code>{f.path}</code></li>)}</ul>
          )}
          <h4>Latest results</h4>
          {results.length === 0 ? <p className="muted small">Nothing has been run yet.</p> : (
            <ul className="live-results">{results.map((s) => <li key={s.id}><span className={`dot ${s.status}`} aria-hidden /> {clip(s.text, 70)}{s.result ? <pre>{clip(s.result.trim(), 200)}</pre> : null}</li>)}</ul>
          )}
        </div>
        <div>
          <ProjectCheck task={task} client={client} />
          <h4>Problems</h4>
          {problems.length === 0 && !task.error ? <p className="muted small">None so far.</p> : (
            <ul className="live-problems">
              {task.error && <li>{task.error}</li>}
              {problems.map((s) => <li key={s.id}>{clip(s.text, 70)}{s.result ? <pre>{clip(s.result.trim(), 200)}</pre> : null}</li>)}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
