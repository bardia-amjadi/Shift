import { useCallback, useEffect, useRef, useState } from "react";
import type { ApprovalDecision, CoreClient, GitStatus, TaskStatus, TaskStep, TaskView } from "../core/client";
import type { ModelSelection } from "../core/useModelSelection";
import { ModelPicker } from "../components";
import { Rich } from "../rich/Rich";
import { LiveView } from "./LiveView";
import { Terminal } from "./Terminal";
import { useVoice } from "../voice/useVoice";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ACTIVE: TaskStatus[] = ["running", "paused", "waitingApproval"];

/** Plain-language names for what the assistant did, so the thread reads like a conversation, not a log. */
const ACTIVITY: Record<string, string> = {
  web_search: "Searched the web", web_fetch: "Read a web page", search_knowledge: "Searched your library",
  add_to_knowledge: "Saved to your library", remember: "Remembered something", recall: "Checked its notes",
  write_file: "Wrote a file", edit_file: "Edited a file", read_file: "Read a file", list_directory: "Looked at the files",
  search_files: "Searched the files", run_command: "Ran a command", delete_path: "Deleted something",
  start_process: "Started a process", process_output: "Checked a process", stop_process: "Stopped a process", list_processes: "Looked at running processes",
  screenshot_page: "Took a screenshot", git_commit: "Committed changes", git_push: "Pushed to the remote",
  check_project: "Checked the project", bundle_project: "Bundled the project into a zip", deliver_file: "Prepared a file for you",
  github_create_repo: "Created a GitHub repository", github_create_pull_request: "Opened a pull request",
};

interface Props {
  client: CoreClient;
  conversationId: string | null;
  sel: ModelSelection;
  onCreated: (id: string) => void;
  openSettings: (section?: "local" | "guides") => void;
  openWizard: () => void;
}

const SUGGESTIONS = [
  "Research how SQLite compares with PostgreSQL for a desktop app, with sources",
  "Create a small Python script that prints a greeting, run it, and show me the output",
  "What do my attached documents say about …?",
];

export function ConversationView({ client, conversationId, sel, onCreated, openSettings, openWizard }: Props) {
  const [task, setTask] = useState<TaskView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const loading = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const assistantSteps = (task?.steps ?? []).filter((s) => s.kind === "assistant").map((s) => ({ id: s.id, text: s.text }));
  const isActive = !!task && ACTIVE.includes(task.status);
  const voice = useVoice({ client, onUtterance: (t) => void send(t), steps: assistantSteps, active: isActive || busy });

  const prevId = useRef<string | null>(conversationId);
  useEffect(() => {
    if (prevId.current && prevId.current !== conversationId && voice.on) voice.toggle(false);
    prevId.current = conversationId;
  }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    if (!conversationId || loading.current) return;
    loading.current = true;
    try { setTask(await client.task(conversationId)); setError(null); }
    catch (e) { setError(message(e)); }
    finally { loading.current = false; }
  }, [client, conversationId]);

  useEffect(() => {
    setTask(null); setError(null);
    if (!conversationId) return;
    void load();
    return client.subscribe({
      onEvent: (e) => {
        const d = e.data as { taskId?: string; stepId?: number; text?: string } | undefined;
        if (d?.taskId !== conversationId) return;
        if (e.type === "task.delta" && d.stepId !== undefined && d.text) {
          setTask((t) => t && { ...t, steps: t.steps.map((s) => (s.id === d.stepId ? { ...s, text: s.text + d.text } : s)) });
        } else if (e.type === "task.changed" || e.type === "approval.requested") void load();
      },
    });
  }, [client, conversationId, load]);

  useEffect(() => {
    if (!task || !ACTIVE.includes(task.status)) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [task?.status, load]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [task?.steps.length, task?.pendingApproval, task?.status]);

  async function send(spoken?: string) {
    const typed = (spoken ?? text).trim();
    if ((!typed && (spoken !== undefined || files.length === 0)) || busy) return;
    if (voice.on) voice.beforeSend();
    if (!conversationId && (!sel.provider || !sel.model)) return;
    setBusy(true); setError(null);
    try {
      let body = typed;
      if (files.length > 0) {
        for (const f of files) await client.uploadToLibrary(f);
        const names = files.map((f) => f.name).join(", ");
        body = `[Attached and saved to my library: ${names}]\n\n${typed || "Please read the attached file(s) and tell me what they contain."}`;
      }
      if (conversationId) setTask(await client.sendTaskMessage(conversationId, body));
      else onCreated((await client.startConversation({ text: body, providerId: sel.provider!.id, model: sel.model })).id);
      if (spoken === undefined) { setText(""); setFiles([]); }
    } catch (e) { setError(message(e)); if (voice.on) voice.resume(); }
    finally { setBusy(false); }
  }

  async function act(fn: () => Promise<TaskView>) {
    try { setTask(await fn()); setError(null); } catch (e) { setError(message(e)); }
  }

  const addFiles = (list: FileList | File[]) => { const picked = Array.from(list); setFiles((f) => [...f, ...picked].slice(0, 10)); };
  const active = !!task && ACTIVE.includes(task.status);
  const approval = task?.pendingApproval;
  const decide = (d: ApprovalDecision) => approval && task && act(() => client.decideApproval(task.id, approval.id, d));
  const title = task ? task.goal.split("\n").find((l) => l.trim() && !l.startsWith("[Attached"))?.trim() ?? task.goal : "";

  const [terminal, setTerminal] = useState(false);
  const [live, setLive] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const ask = useCallback((t: string) => { setText(t); setTimeout(() => { const el = composerRef.current; if (el) { el.focus(); el.setSelectionRange(t.length, t.length); } }, 0); }, []);
  const [git, setGit] = useState<GitStatus | null>(null);
  const projectId = task?.projectId;
  const stepCount = task?.steps.length ?? 0;
  useEffect(() => {
    setGit(null);
    if (!projectId) return;
    let live = true;
    client.gitStatus(projectId).then((g) => { if (live) setGit(g); }, () => undefined);
    return () => { live = false; };
  }, [client, projectId, stepCount, task?.status]);

  const blocks = task ? groupSteps(task.steps) : [];
  const lastActivity = [...blocks].reverse().find((b) => b.type === "activity");

  return (
    <div
      className={dragging ? "conv dragging" : "conv"}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}
    >
      {conversationId && (
        <header className="conv-head">
          <strong className="grow ellipsis" title={title}>{title || "Conversation"}</strong>
          {git?.isRepo && (
            <span className="chip git" title={git.upstream ? `Tracking ${git.upstream}` : "No upstream branch"}>
              ⎇ {git.branch ?? "detached"}{git.changed.length > 0 ? ` · ${git.changed.length} change${git.changed.length === 1 ? "" : "s"}` : ""}
              {git.ahead > 0 ? ` · ↑${git.ahead}` : ""}
            </span>
          )}
          {task && <button className={live ? "icon on" : "icon"} title="Live view" aria-label="Live view" aria-pressed={live} onClick={() => setLive((v) => !v)}>◉</button>}
          {projectId && <button className={terminal ? "icon on" : "icon"} title="Terminal" aria-label="Terminal" aria-pressed={terminal} onClick={() => setTerminal((t) => !t)}>&gt;_</button>}
          {task && <span className="muted small">{task.model}</span>}
        </header>
      )}
      {live && task && <LiveView task={task} client={client} onClose={() => setLive(false)} />}
      {terminal && projectId && <Terminal client={client} projectId={projectId} onClose={() => setTerminal(false)} />}

      <div className="thread">
        {!conversationId ? (
          <div className="welcome">
            <h1>What can I help with?</h1>
            <p className="muted">Ask anything. Shift searches the web, reads your files, builds and runs code, and remembers what matters, all from here.</p>
            {sel.usable.length === 0 ? (
              <div className="card setup">
                <h2>One quick setup</h2>
                <p className="muted">Connect an AI model to get started, or download a small free one that runs on your computer.</p>
                <div className="row">
                  <button className="primary" onClick={openWizard}>Set up a model</button>
                  <button onClick={() => openSettings("guides")}>Read the guides</button>
                </div>
              </div>
            ) : (
              <div className="suggest">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => setText(s)}>{s}</button>)}
              </div>
            )}
          </div>
        ) : !task ? (
          <p className="muted center">{error ?? "Loading…"}</p>
        ) : (
          <>
            {blocks.map((b, i) => {
              if (b.type === "user") {
                const m = /^\[Attached and saved to my library: ([^\]]+)\]\n*/.exec(b.step.text);
                const names = m ? m[1].split(", ") : [];
                return (
                  <div key={i} className="msg user"><div className="bubble">
                    {names.length > 0 && <div className="chips">{names.map((n) => <span key={n} className="chip">📎 {n}</span>)}</div>}
                    {m ? b.step.text.slice(m[0].length) : b.step.text}
                  </div></div>
                );
              }
              if (b.type === "assistant") return <div key={i} className="msg assistant">{b.step.text ? <Rich text={b.step.text} client={client} taskId={task.id} onAsk={ask} /> : (active ? "…" : "")}</div>;
              if (b.type === "team") return <TeamCard key={i} step={b.step} />;
              if (b.type === "note") return <div key={i} className="msg note">{b.step.text}</div>;
              if (b.type !== "activity") return null;
              return <Activity key={i} steps={b.steps} live={active && b === lastActivity && i === blocks.length - 1} plan={b === lastActivity ? task.plan : []} />;
            })}
            {task.fileChanges.length > 0 && !active && (
              <div className="chips" aria-label="Files changed">
                {task.fileChanges.map((f, i) => <span key={i} className="chip"><code>{f.path}</code> {f.action}</span>)}
              </div>
            )}
            {approval && (
              <div className={`approval ${approval.risk}`} role="alertdialog" aria-label="Approval needed">
                <div className="approval-title">{approval.risk === "high" ? "High-risk action needs your approval" : "Approval needed"}</div>
                <div>{approval.summary}</div>
                {approval.detail && <pre>{approval.detail}</pre>}
                <div className="row">
                  <button className="primary" onClick={() => void decide("approve")}>Approve</button>
                  {approval.risk === "normal" && approval.tool === "run_command" && (
                    <button onClick={() => void decide("approveForTask")}>Approve commands for this conversation</button>
                  )}
                  <button onClick={() => void decide("deny")}>Deny</button>
                </div>
              </div>
            )}
            {task.error && <div className="banner error" role="alert">{task.error}</div>}
            {(task.status === "interrupted" || task.status === "failed") && (
              <div className="banner">
                {task.status === "interrupted" ? "Shift was closed while working on this." : "This stopped with an error."}{" "}
                <button onClick={() => void act(() => client.taskAction(task.id, "resume"))}>Continue</button>
              </div>
            )}
          </>
        )}
        <div ref={endRef} />
      </div>

      {error && conversationId && task && <div className="banner error" role="alert">{error}</div>}
      {error && !conversationId && <div className="banner error" role="alert">{error}</div>}

      <form className="composer-box" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {files.length > 0 && (
          <div className="chips">
            {files.map((f, i) => (
              <span key={i} className="chip">{f.name}
                <button type="button" className="x" aria-label={`Remove ${f.name}`} onClick={() => setFiles((all) => all.filter((_, j) => j !== i))}>×</button>
              </span>
            ))}
          </div>
        )}
        {voice.on && (
          <div className={`voicebar ${voice.state}`} role="status" aria-live="polite">
            <i className="voice-dot" aria-hidden />
            <span className="grow">
              {voice.state === "listening" ? (voice.interim ? `“${voice.interim}”` : "Listening… just talk")
                : voice.state === "speaking" ? "Speaking…"
                : voice.support.listen ? "Thinking…" : "Voice replies on. Type your message."}
            </span>
            {(voice.state === "speaking" || voice.state === "thinking") && voice.support.listen && <button type="button" onClick={voice.interrupt}>Interrupt</button>}
            <button type="button" onClick={() => voice.toggle(false)}>End voice</button>
          </div>
        )}
        {voice.error && <div className="banner error" role="alert">{voice.error}</div>}
        <textarea
          ref={composerRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          rows={2}
          aria-label="Message"
          placeholder={conversationId ? (active ? "Add an instruction. Shift reads it before its next step…" : "Reply…") : "Message Shift…"}
        />
        <div className="composer-row">
          <input ref={fileRef} type="file" multiple hidden aria-label="Attach files" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <button type="button" className="icon" title="Attach files" aria-label="Attach" onClick={() => fileRef.current?.click()}>＋</button>
          {(voice.support.listen || voice.support.speak) && (
            <button type="button" className={voice.on ? "icon mic on" : "icon mic"} title={voice.on ? "End voice conversation" : "Talk to Shift"} aria-label="Voice conversation" aria-pressed={voice.on}
              disabled={!conversationId && !sel.model} onClick={() => voice.toggle(!voice.on)}>🎙</button>
          )}
          {!conversationId && sel.usable.length > 0 && <ModelPicker sel={sel} />}
          <span className="grow" />
          {active && task && <button type="button" onClick={() => void act(() => client.taskAction(task.id, "cancel"))}>Stop</button>}
          <button type="submit" className="primary" disabled={busy || (!text.trim() && files.length === 0) || (!conversationId && !sel.model)}>
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
      {dragging && <div className="dropzone">Drop files to add them to your library</div>}
    </div>
  );
}

type Block =
  | { type: "user" | "assistant" | "note" | "team"; step: TaskStep }
  | { type: "activity"; steps: TaskStep[] };

const TEAM_TITLE: Record<string, string> = { planner: "Planner", reviewer: "Reviewer", fallback: "Backup model" };

function TeamCard({ step }: { step: TaskStep }) {
  const role = step.tool ?? "";
  const verdict = role === "reviewer" ? (step.status === "approved" ? "no problems found" : "found problems") : role === "planner" ? "suggested an approach" : "took over";
  return (
    <details className={`team-card ${role} ${step.status}`} open={step.status === "issues" || undefined}>
      <summary><i aria-hidden>{role === "reviewer" ? (step.status === "approved" ? "✓" : "!") : role === "planner" ? "◇" : "↪"}</i> <b>{TEAM_TITLE[role] ?? "Model team"}</b> <span className="muted small">{step.result} · {verdict}</span></summary>
      <div className="team-text">{step.text}</div>
    </details>
  );
}

function groupSteps(steps: TaskStep[]): Block[] {
  const out: Block[] = [];
  for (const s of steps) {
    if (s.kind === "tool") {
      const last = out[out.length - 1];
      if (last?.type === "activity") last.steps.push(s); else out.push({ type: "activity", steps: [s] });
    } else if (s.kind === "user" || s.kind === "assistant") {
      if (s.kind === "assistant" && !s.text.trim() && s !== steps[steps.length - 1]) continue;
      out.push({ type: s.kind, step: s });
    } else if (s.kind === "team") out.push({ type: "team", step: s });
    else out.push({ type: "note", step: s });
  }
  return out;
}

function Activity({ steps, live, plan }: { steps: TaskStep[]; live: boolean; plan: { text: string; status: string }[] }) {
  const visible = steps.filter((s) => s.tool !== "update_plan");
  const last = visible[visible.length - 1] ?? steps[steps.length - 1];
  const label = (s: TaskStep) => (s.tool && ACTIVITY[s.tool]) || s.text;
  const done = plan.filter((p) => p.status === "done").length;
  return (
    <details className={`activity${live ? " live" : ""}`} open={live || undefined}>
      <summary>
        <i className={live ? "pulse" : "dot"} aria-hidden />
        <span>{live ? `${label(last)}…` : `Worked through ${visible.length || steps.length} ${(visible.length || steps.length) === 1 ? "step" : "steps"}`}</span>
        {plan.length > 0 && <span className="muted small"> · {done}/{plan.length} planned steps done</span>}
      </summary>
      {plan.length > 0 && (
        <ul className="plan" aria-label="Plan">
          {plan.map((p, i) => (
            <li key={i} className={p.status}><i aria-hidden>{p.status === "done" ? "✓" : p.status === "in_progress" ? "▸" : "○"}</i><span>{p.text}</span></li>
          ))}
        </ul>
      )}
      <ul className="acts">
        {visible.map((s) => (
          <li key={s.id}>
            <details className={`step tool ${s.status}`}>
              <summary>
                <b>{label(s)}</b> <span className="muted">{s.text}</span>
                {s.status === "denied" && <span className="muted small"> · denied</span>}
                {s.status === "error" && <span className="badc small"> · failed</span>}
              </summary>
              {s.result && <pre>{s.result}</pre>}
            </details>
          </li>
        ))}
      </ul>
    </details>
  );
}
