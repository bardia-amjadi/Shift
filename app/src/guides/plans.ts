import type { ModelInfo } from "../core/client";
import { CONNECTION_GUIDES, type ConnectionGuide, type ConnectionId } from "./guides";

export type PlanId = "company" | "personal";

export interface Slot {
  id: "main" | "second" | "backup" | "offline";
  title: string;
  why: string;
  /** Providers offered for this slot, best first. */
  options: ConnectionId[];
  optional: boolean;
  /** A model on this computer can fill this slot (every slot: nothing here forces an online model). */
  allowLocal?: boolean;
}

export interface Plan {
  id: PlanId;
  title: string;
  tagline: string;
  cost: string;
  bullets: string[];
  slots: Slot[];
  searchNote: string;
}

export const PLANS: Plan[] = [
  {
    id: "company", title: "Company", tagline: "The most capable setup. Paid API usage.",
    cost: "You pay per use. A single big coding task on the strongest models has been measured at roughly $2 to $15 in public benchmarks, so set a spending limit in each provider's console.",
    bullets: [
      "Main model: Claude Sonnet-class for everyday work, with a Claude Opus-class planner for hard tasks",
      "Second opinion: a GPT model from OpenAI reviews the finished work",
      "Backups: other providers take over if one is down or out of credit",
      "Best for: client work, large projects, anything where mistakes cost money",
    ],
    slots: [
      { id: "main", title: "Main model and planner", why: "Does the work and plans hard tasks. Claude is the strongest all-round choice for coding and agent work; a GPT model is a good alternative.", options: ["anthropic", "openai", "deepseek", "mistral", "xai"], optional: false, allowLocal: true },
      { id: "second", title: "Second opinion", why: "A different company's model reviews the result, which catches mistakes the main model is blind to. Pick a provider different from the main one.", options: ["openai", "anthropic", "gemini", "mistral", "deepseek"], optional: true, allowLocal: true },
      { id: "backup", title: "Backup", why: "Takes over automatically when your main provider is down, rate-limited or out of credit.", options: ["gemini", "openrouter", "deepseek", "mistral", "xai", "groq"], optional: true, allowLocal: true },
      { id: "offline", title: "Offline backup", why: "A small model on this computer, so you can still work with no internet. Optional.", options: [], optional: true, allowLocal: true },
    ],
    searchNote: "Web search: Brave Search is the best quality, and needs a card on file (it includes about $5 of credit a month, roughly 1,000 searches). Until you add it, Shift uses Wikipedia, which is free.",
  },
  {
    id: "personal", title: "Personal", tagline: "Powerful and free. Online and offline together.",
    cost: "Free. The free plans have daily limits, and Google may use free-tier requests to improve its products, so avoid private or confidential material there. Limits change, so check each console.",
    bullets: [
      "Main model: Gemini Flash on Google's free tier, or any other free provider or a model on this computer if Google is blocked where you live",
      "Second opinion and fast backup: Groq's free plan (open models, very fast)",
      "Extra backup: OpenRouter's free models",
      "Offline: local models through Ollama can be the main model, a reviewer or a backup, so Shift keeps working with no internet",
      "Web search: Wikipedia, set up for you",
    ],
    slots: [
      { id: "main", title: "Main model", why: "Does the work. Gemini Flash has a free tier with no card, but Google blocks some regions: if it does not work for you, choose Groq, OpenRouter, Mistral or a model on this computer instead. Nothing in this plan needs Gemini or any online service.", options: ["gemini", "groq", "openrouter", "cerebras", "mistral"], optional: false, allowLocal: true },
      { id: "second", title: "Second opinion", why: "A different company's free model reviews the work. Groq is fast and free.", options: ["groq", "openrouter", "cerebras", "mistral", "gemini"], optional: true, allowLocal: true },
      { id: "backup", title: "Extra backup", why: "Free plans run out. A third provider keeps you going when the first two reach their daily limit.", options: ["openrouter", "cerebras", "groq", "mistral", "gemini"], optional: true, allowLocal: true },
      { id: "offline", title: "Offline backup", why: "A model on this computer that never runs out and works with no internet. Smaller and less accurate, so Shift checks the web for it.", options: [], optional: true, allowLocal: true },
    ],
    searchNote: "Web search: Wikipedia is switched on for you (free, no key). It is good for facts about people, places and things, not for news or prices. Settings → Web search has options for more.",
  },
];

// ---- choosing a model from a provider's own list -------------------------------------------------

/** Compares names so that newer versions sort first: "gpt-6.3" before "gpt-6.1", "gemini-3.8-flash" before "gemini-3.6-flash". */
export function newestFirst(a: string, b: string): number {
  const ta = a.match(/\d+|\D+/g) ?? [];
  const tb = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ta.length, tb.length); i++) {
    const x = ta[i], y = tb[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return Number(y) - Number(x);
    return x < y ? -1 : 1;
  }
  return ta.length - tb.length; // the shorter name (usually the plain, non-dated one) first
}

/** The first rule that matches any model wins; within it the newest version. Returns null when nothing usable exists. */
export function pickModel(models: ModelInfo[], rules: string[], exclude: string): string | null {
  const bad = exclude ? new RegExp(exclude, "i") : null;
  const ok = models.map((m) => m.id).filter((id) => !bad || !bad.test(id));
  for (const r of rules) {
    let re: RegExp;
    try { re = new RegExp(r, "i"); } catch { continue; }
    const hits = ok.filter((id) => re.test(id)).sort(newestFirst);
    if (hits.length) return hits[0];
  }
  return null;
}

export const guideFor = (id: ConnectionId): ConnectionGuide | undefined => CONNECTION_GUIDES.find((g) => g.id === id);

export interface Connected { slot: Slot["id"]; providerId: string; guideId: ConnectionId | "ollama"; title: string; localModel?: string }
export interface PlannedTeam {
  main: { providerId: string; model: string } | null;
  planner: { providerId: string; model: string } | null;
  reviewer: { providerId: string; model: string } | null;
  backups: { providerId: string; model: string }[];
  notes: string[];
}

/** Turns what was connected into the chat model and the model team. `models` maps a provider id to its model list. */
export function planTeam(plan: Plan, connected: Connected[], models: Record<string, ModelInfo[]>): PlannedTeam {
  const notes: string[] = [];
  const pickFor = (c: Connected, kind: "main" | "best") => {
    if (c.guideId === "ollama") return c.localModel ? { providerId: c.providerId, model: c.localModel } : null;
    const g = guideFor(c.guideId);
    const list = models[c.providerId] ?? [];
    const rules = g?.pick?.[kind] ?? [];
    const id = pickModel(list, rules, g?.pick?.exclude ?? "") ?? (kind === "main" && list.length ? list.map((m) => m.id).sort()[0] : null);
    if (!id) { notes.push(`${c.title}: no suitable model was found. Choose one in Settings → Model team.`); return null; }
    return { providerId: c.providerId, model: id };
  };
  const bySlot = (s: Slot["id"]) => connected.find((c) => c.slot === s);
  const mainC = bySlot("main");
  const main = mainC ? pickFor(mainC, "main") : null;
  // Company: the strongest model of the main provider plans; Personal: the main model plans.
  const planner = mainC ? (plan.id === "company" ? pickFor(mainC, "best") : main) : null;
  const secondC = bySlot("second");
  const reviewer = secondC ? pickFor(secondC, "best") : null;
  const backups: { providerId: string; model: string }[] = [];
  for (const s of ["backup", "offline"] as const) {
    const c = bySlot(s);
    const m = c ? pickFor(c, "main") : null;
    if (m) backups.push(m);
  }
  // The same model never appears twice, and the working model is not its own backup.
  const seen = new Set<string>(main ? [`${main.providerId}|${main.model}`] : []);
  for (let i = 0; i < backups.length; i++) {
    const k = `${backups[i].providerId}|${backups[i].model}`;
    if (seen.has(k)) { backups.splice(i--, 1); continue; }
    seen.add(k);
  }
  // A reviewer that is also the first choice for backups would be tried twice; keep it as a backup only if it is a different model.
  if (reviewer && !(main && reviewer.providerId === main.providerId && reviewer.model === main.model) && !backups.some((b) => b.providerId === reviewer.providerId && b.model === reviewer.model)) backups.unshift(reviewer);
  return { main, planner, reviewer, backups, notes };
}
