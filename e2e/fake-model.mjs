// A tiny OpenAI-compatible server with SCRIPTED replies. It exists only so the screenshot/e2e run is
// deterministic and needs no API key. It is a test fixture, not part of Shift.
import { VISUAL_FINAL } from "./visual-reply.mjs";
import { DECK_FINAL } from "./deck-reply.mjs";
import http from "node:http";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PY = process.platform === "win32" ? "python" : "python3";

const AGENT_SCRIPT = [
  { text: "I'll plan the work first.", call: ["update_plan", { items: [
    { text: "Write hello.py", status: "in_progress" }, { text: "Run it and check the output", status: "pending" }] }] },
  { call: ["write_file", { path: "hello.py", content: "print('Hello from Shift')\n" }] },
  { call: ["run_command", { command: `${PY} hello.py` }] },
  { call: ["update_plan", { items: [
    { text: "Write hello.py", status: "done" }, { text: "Run it and check the output", status: "done" }] }] },
];
const FINAL = "I created hello.py and ran it. The output was: Hello from Shift.";
const CHAT_REPLY = "Hello! I'm the scripted demo model used for Shift's screenshots. Add a real provider in Providers to chat with an actual AI model.";

const BASE = "http://127.0.0.1:47900";
const GUIDE_URL = `${BASE}/docs/guide.html`;
const GUIDE_HTML = `<html><head><title>Shift user guide</title></head><body><main>
<h1>Approvals</h1>
<p>Shift asks for your approval before it runs a command that could change something on your computer, and before it deletes anything. Read-only commands such as git status run without asking. You can approve a single command, approve normal commands for the rest of a task, or deny it.</p>
<h1>Knowledge</h1>
<p>Collections hold documents, web pages and repositories. Shift splits them into passages, indexes them, and cites the passages it uses. Every source shows when it was retrieved.</p>
</main></body></html>`;

// Research script: used when the model is offered the web_search tool.
const RESEARCH_SCRIPT = [
  { text: "I'll start by planning the research.", call: ["update_plan", { items: [
    { text: "Find sources on approvals", status: "in_progress" }, { text: "Read the best one", status: "pending" }, { text: "Write the report", status: "pending" }] }] },
  { call: ["web_search", { query: "Shift approvals before commands" }] },
  { call: ["web_fetch", { url: GUIDE_URL }] },
  { call: ["add_to_knowledge", { collection: "Shift guide", url: GUIDE_URL }] },
  { call: ["remember", { text: "Shift asks for approval before running commands that change anything and before deleting files.", scope: "project", citations: [GUIDE_URL] }] },
  { call: ["update_plan", { items: [
    { text: "Find sources on approvals", status: "done" }, { text: "Read the best one", status: "done" }, { text: "Write the report", status: "done" }] }] },
];
const RESEARCH_FINAL = `Shift asks for approval before running commands that could change your computer, and before deleting anything [1]. Read-only commands such as git status run without asking [1]. You can approve one command, approve normal commands for the rest of the conversation, or deny it [1].

Sources
[1] Shift user guide, ${GUIDE_URL}, retrieved today. Reliability: unrated (domain hint only).

Confidence and gaps: this rests on a single source (the product's own guide), so I could not cross-check it with an independent one.`;

function embed(text) {
  const v = new Array(32).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 32;
    v[h] += 1;
  }
  return v;
}

function sse(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }

async function streamText(res, text) {
  for (const word of text.split(/(?<= )/)) {
    sse(res, { choices: [{ delta: { content: word } }] });
    await sleep(25);
  }
}

// The scenario is chosen from the conversation's first user message, so one scripted model can play every screenshot.
const LIBRARY_SCRIPT = [{ call: ["search_knowledge", { query: "approval commands" }] }];
const LIBRARY_FINAL = "The attached guide says Shift asks for your approval before it runs a command that could change something on your computer, and before it deletes anything [1]. Read-only commands such as git status run without asking [1]. You can approve one command, approve normal commands for the rest of the conversation, or deny it.";

function scenario(body) {
  const first = body.messages.find((m) => m.role === "user")?.content ?? "";
  if (first.includes("hello.py")) return { script: AGENT_SCRIPT, final: FINAL };
  if (first.startsWith("Research")) return { script: RESEARCH_SCRIPT, final: RESEARCH_FINAL };
  if (first.startsWith("Make a presentation")) return { script: [], final: DECK_FINAL };
  if (first.startsWith("Show me")) return { script: [], final: VISUAL_FINAL };
  if (first.includes("Attached and saved")) return { script: LIBRARY_SCRIPT, final: LIBRARY_FINAL };
  return { script: [], final: CHAT_REPLY };
}

async function handleChat(req, res, body) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const usage = { prompt_tokens: 120, completion_tokens: 40 };
  const system = body.messages.find((m) => m.role === "system")?.content ?? "";
  if (!body.tools?.length && system.includes("Numbered sources")) {
    await streamText(res, "Shift asks for your approval before it runs a command that could change something [1].");
    sse(res, { choices: [{ delta: {}, finish_reason: "stop" }] });
  } else {
    const { script, final } = scenario(body);
    const lastUser = body.messages.map((m) => m.role).lastIndexOf("user");
    const done = body.messages.slice(lastUser + 1).filter((m) => m.role === "tool").length;
    const step = script[done];
    if (!step) {
      await streamText(res, final);
      sse(res, { choices: [{ delta: {}, finish_reason: "stop" }] });
    } else {
      if (step.text) await streamText(res, step.text + " ");
      const [name, args] = step.call;
      const json = JSON.stringify(args);
      sse(res, { choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${done}`, type: "function", function: { name, arguments: "" } }] } }] });
      sse(res, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: json } }] } }] });
      sse(res, { choices: [{ delta: {}, finish_reason: "tool_calls" }] });
    }
  }
  sse(res, { choices: [], usage });
  res.write("data: [DONE]\n\n");
  res.end();
}

// 0.3 s of silence as a valid WAV file, so the speech path has real audio bytes to carry.
function silentWav() {
  const rate = 8000, n = Math.floor(rate * 0.3), data = Buffer.alloc(n * 2), h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

export function startFakeModel(port = 47900) {
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url?.endsWith("/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "demo-model" }] }));
    }
    if (req.method === "POST" && req.url?.endsWith("/audio/transcriptions")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString("latin1");
      const ok = (req.headers["content-type"] ?? "").startsWith("multipart/form-data") && /name="?file"?[;\r\n]/.test(body) && /name="?model"?[;\r\n]/.test(body) && chunks.length > 0;
      res.writeHead(ok ? 200 : 400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(ok ? { text: "Hello, what can you do?" } : { error: { message: "expected multipart with file and model" } }));
    }
    if (req.method === "POST" && req.url?.endsWith("/audio/speech")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      let j = {}; try { j = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
      if (!j.input || !j.voice || !j.model) { res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: { message: "input, voice and model are required" } })); }
      res.writeHead(200, { "Content-Type": "audio/wav" });
      return res.end(silentWav());
    }
    if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
      let raw = "";
      for await (const c of req) raw += c;
      return handleChat(req, res, JSON.parse(raw));
    }
    if (req.method === "POST" && req.url?.endsWith("/embeddings")) {
      let raw = "";
      for await (const c of req) raw += c;
      const input = [].concat(JSON.parse(raw).input);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: input.map((t, index) => ({ index, embedding: embed(String(t)) })) }));
    }
    if (req.method === "GET" && req.url?.startsWith("/docs/guide.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(GUIDE_HTML);
    }
    // SearXNG-style JSON search, so the research screenshots need no search account.
    if (req.method === "GET" && req.url?.startsWith("/search")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ results: [{ title: "Shift user guide", url: GUIDE_URL, content: "Shift asks for your approval before it runs a command that could change something." }] }));
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
