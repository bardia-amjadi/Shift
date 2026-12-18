// Talks to a REAL model through the real engine. Run by the "Real model check" workflow (manual).
// Env: ENGINE (default http://127.0.0.1:47821), KIND, MODEL, API_KEY, BASE_URL (optional).
// It prints the model's own answers and exits non-zero on any failure. Nothing here is scripted.
const E = process.env.ENGINE ?? "http://127.0.0.1:47821";
const { KIND, MODEL, API_KEY, BASE_URL } = process.env;
if (!KIND || !MODEL) { console.error("KIND and MODEL are required"); process.exit(2); }
const j = async (m, p, b) => {
  const r = await fetch(E + "/v1" + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${m} ${p} -> ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
};
const id = "real-check";
await j("PUT", `/providers/${id}`, { kind: KIND, displayName: "Real check", ...(BASE_URL ? { baseUrl: BASE_URL } : {}), enabled: true });
if (API_KEY) await j("PUT", `/providers/${id}/key`, { apiKey: API_KEY });
const test = await j("POST", `/providers/${id}/test`);
console.log("provider test:", JSON.stringify(test));
if (!test.ok) process.exit(1);

// 1. A plain question with a checkable answer.
const a = (async () => {
  const r = await fetch(E + "/v1/chat/stream", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId: id, model: MODEL, messages: [{ role: "user", content: "What is 17 * 23? Reply with only the number." }] }) });
  if (!r.ok) throw new Error("chat/stream " + r.status + " " + (await r.text()).slice(0, 300));
  return await r.text();
})();
const raw = await a;
console.log("chat stream (first 400 chars):", raw.slice(0, 400));
if (!raw.includes("391")) { console.error("FAIL: expected 391 in the model's answer"); process.exit(1); }

// 2. Tool use: the assistant must write a file through the agent loop.
const t = await j("POST", "/conversations", { text: "Create a file named proof.txt containing exactly the word shift, then tell me you did it.", providerId: id, model: MODEL });
let v = t;
for (let i = 0; i < 90 && !["completed", "failed", "cancelled"].includes(v.status); i++) {
  await new Promise((r) => setTimeout(r, 2000));
  v = await j("GET", `/tasks/${t.id}`);
  if (v.status === "waitingApproval" && v.pendingApproval) await j("POST", `/tasks/${t.id}/approvals/${v.pendingApproval.id}`, { decision: "approve" });
}
console.log("agent status:", v.status);
console.log("tools used:", v.steps.filter((s) => s.kind === "tool" || s.tool).map((s) => s.tool).join(", "));
console.log("final answer:", v.steps.filter((s) => s.kind === "assistant").at(-1)?.text);
if (v.status !== "completed" || !v.fileChanges?.some((f) => f.path.includes("proof.txt"))) { console.error("FAIL: agent did not complete the file task"); process.exit(1); }
console.log("REAL MODEL CHECK PASSED for", KIND, MODEL);
