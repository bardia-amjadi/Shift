import type { ModelInfo } from "../core/client";
import { CONNECTION_GUIDES, type ConnectionGuide, type ConnectionId } from "./guides";

// ---- roles ------------------------------------------------------------------------------------------------------------
// A plan is a list of models for each ROLE. The first pick is the main one, the others are alternates Shift can fall back to.

export type RoleId = "general" | "backup" | "coding" | "analysis" | "image" | "speech" | "search";
export type PlanId = "company" | "personal" | "offline" | "custom";
export type Tier = "light" | "mid" | "full";

export interface Role {
  id: RoleId;
  title: string;
  what: string;
  /** now: Shift uses it today. partly: some of it works today. later: the choice is saved, but Shift cannot use it yet. */
  works: "now" | "partly" | "later";
  note: string;
}

export const ROLES: Role[] = [
  { id: "general", title: "General", what: "Answers your messages and does everyday work.", works: "now", note: "The model the chat starts on." },
  { id: "backup", title: "Backup general", what: "Takes over when the main model is down, blocked in your region or out of credit.", works: "now", note: "Tried in order. Only plans with an online main model have one." },
  { id: "coding", title: "Coding", what: "Plans hard tasks and writes code.", works: "now", note: "Used as the planner in Settings → Model team." },
  { id: "analysis", title: "Image analysis", what: "Reads pictures, screenshots and documents.", works: "later", note: "Saved in your plan. The chat cannot send pictures to a model yet." },
  { id: "image", title: "Image creation", what: "Draws pictures from a description.", works: "later", note: "Saved in your plan. Shift cannot create images yet." },
  { id: "speech", title: "Speech", what: "Listens to you and reads answers aloud.", works: "partly", note: "Voice works today with your browser's speech or an OpenAI voice. Whisper and Kokoro on this computer come later." },
  { id: "search", title: "Web search", what: "Looks things up on the web.", works: "now", note: "Wikipedia needs no key. Tavily and Brave need one." },
];

export const roleOf = (id: RoleId): Role => ROLES.find((r) => r.id === id)!;

// ---- the models Shift supports ---------------------------------------------------------------------------------------

export interface Choice {
  id: string;
  title: string;
  roles: RoleId[];
  kind: "online" | "local" | "search" | "later" | "browser";
  /** online: which service and which of its models (see the connection guide's pick rules). */
  provider?: ConnectionId;
  rule?: "main" | "best";
  /** local: the Ollama name. */
  tag?: string;
  /** search: which backend. */
  backend?: "tavily" | "brave" | "wikipedia" | "searxng";
  note: string;
  free?: boolean;
  /** Plain-words requirement, shown next to the model. */
  needs?: string;
}

export const CHOICES: Choice[] = [
  // Online language models
  { id: "claude-main", title: "Claude, everyday (Sonnet class)", roles: ["general", "backup", "coding", "analysis"], kind: "online", provider: "anthropic", rule: "main", note: "Strong all-round model. Paid per use." },
  { id: "claude-best", title: "Claude, strongest (Opus class)", roles: ["general", "coding", "analysis"], kind: "online", provider: "anthropic", rule: "best", note: "The strongest Claude. Costs the most per use." },
  { id: "gpt-best", title: "OpenAI GPT, current best", roles: ["general", "backup", "coding", "analysis"], kind: "online", provider: "openai", rule: "best", note: "Paid per use." },
  { id: "gemini-best", title: "Google Gemini, strongest", roles: ["general", "backup", "coding", "analysis"], kind: "online", provider: "gemini", rule: "best", note: "The strongest Gemini. The free tier may not include it." },
  { id: "gemini-flash", title: "Google Gemini Flash", roles: ["general", "backup", "coding", "analysis"], kind: "online", provider: "gemini", rule: "main", free: true, note: "Fast, with a free tier. Google blocks some regions." },
  { id: "groq-fast", title: "Groq, open models", roles: ["general", "backup", "coding"], kind: "online", provider: "groq", rule: "main", free: true, note: "Very fast open models with a free plan." },
  { id: "openrouter-free", title: "OpenRouter, free models", roles: ["general", "backup", "coding"], kind: "online", provider: "openrouter", rule: "main", free: true, note: "Free models, with small daily limits." },
  { id: "deepseek-api", title: "DeepSeek (online service)", roles: ["general", "backup", "coding"], kind: "online", provider: "deepseek", rule: "main", note: "Low price. Your messages go to DeepSeek's servers." },
  // Models on this computer (Ollama)
  { id: "l-qwen25-15b", title: "Qwen 2.5 1.5B", roles: ["general", "backup"], kind: "local", tag: "qwen2.5:1.5b", free: true, needs: "4 GB of memory", note: "Tiny and fast. For slow computers." },
  { id: "l-qwen35-4b", title: "Qwen 3.5 4B", roles: ["general", "backup", "coding"], kind: "local", tag: "qwen3.5:4b", free: true, needs: "8 GB of memory, no graphics card needed", note: "A good everyday model for most laptops." },
  { id: "l-qwen35-9b", title: "Qwen 3.5 9B", roles: ["general", "backup", "coding"], kind: "local", tag: "qwen3.5:9b", free: true, needs: "16 GB of memory, or an 8 GB graphics card", note: "Stronger everyday model." },
  { id: "l-gptoss-20b", title: "gpt-oss 20B", roles: ["general", "backup", "coding"], kind: "local", tag: "gpt-oss:20b", free: true, needs: "16 GB of free memory", note: "Reasoning model with tool use and a long memory." },
  { id: "l-devstral", title: "Devstral Small 2", roles: ["coding", "general"], kind: "local", tag: "devstral-small-2", free: true, needs: "16 GB of free memory", note: "Built for coding agents." },
  { id: "l-qwen3vl-4b", title: "Qwen3-VL 4B", roles: ["analysis"], kind: "local", tag: "qwen3-vl:4b", free: true, needs: "8 GB of memory", note: "Reads pictures. Light." },
  { id: "l-qwen3vl-8b", title: "Qwen3-VL 8B", roles: ["analysis"], kind: "local", tag: "qwen3-vl:8b", free: true, needs: "12 GB graphics card or 16 GB of memory", note: "Reads pictures more accurately." },
  // Web search
  { id: "s-wikipedia", title: "Wikipedia", roles: ["search"], kind: "search", backend: "wikipedia", free: true, note: "Free, no key. Facts about people, places and things. Not news or prices." },
  { id: "s-tavily", title: "Tavily", roles: ["search"], kind: "search", backend: "tavily", note: "Search built for AI. A free monthly allowance, then paid. Needs a key." },
  { id: "s-brave", title: "Brave Search", roles: ["search"], kind: "search", backend: "brave", note: "Good quality. Needs a key and a card on file." },
  { id: "s-searxng", title: "SearXNG (your own)", roles: ["search"], kind: "search", backend: "searxng", free: true, note: "Free if you run it yourself." },
  // Speech
  { id: "sp-browser", title: "Your browser's voice", roles: ["speech"], kind: "browser", free: true, note: "Works today. Quality depends on your system." },
  { id: "sp-whisper", title: "Whisper (listening, on this computer)", roles: ["speech"], kind: "later", free: true, needs: "8 GB of memory", note: "Free and private. Not built into Shift yet." },
  { id: "sp-kokoro", title: "Kokoro (speaking, on this computer)", roles: ["speech"], kind: "later", free: true, needs: "runs on a normal processor", note: "Free and private. Not built into Shift yet." },
  { id: "sp-elevenlabs", title: "ElevenLabs (listening and speaking)", roles: ["speech"], kind: "later", note: "Paid online voice. Not built into Shift yet." },
  // Picture creation
  { id: "img-gpt", title: "OpenAI GPT Image", roles: ["image"], kind: "later", note: "Paid online. Not built into Shift yet." },
  { id: "img-nano", title: "Gemini image (Nano Banana)", roles: ["image"], kind: "later", note: "Paid online, about 3 cents a picture. Not built into Shift yet." },
  { id: "img-flux", title: "FLUX.2 klein", roles: ["image"], kind: "later", free: true, needs: "a graphics card", note: "Free and runs on this computer. Not built into Shift yet." },
  { id: "img-sdxl", title: "Stable Diffusion XL", roles: ["image"], kind: "later", free: true, needs: "a graphics card with 6 to 8 GB", note: "Free and runs on this computer. Not built into Shift yet." },
];

export const choiceOf = (id: string): Choice | undefined => CHOICES.find((c) => c.id === id);
export const choicesFor = (role: RoleId): Choice[] => CHOICES.filter((c) => c.roles.includes(role));

// ---- plans -------------------------------------------------------------------------------------------------------------

export type Picks = Record<RoleId, string[]>;

export interface Plan {
  id: PlanId;
  title: string;
  tagline: string;
  cost: string;
  bullets: string[];
  needsInternet: boolean;
  picks: Picks;
}

const none = (): Picks => ({ general: [], backup: [], coding: [], analysis: [], image: [], speech: [], search: [] });

const COMPANY: Picks = {
  general: ["claude-main", "gpt-best", "gemini-best"],
  backup: ["gpt-best", "gemini-flash", "l-qwen35-4b"],
  coding: ["claude-best", "gpt-best", "gemini-best"],
  analysis: ["claude-main", "gpt-best", "gemini-flash"],
  image: ["img-gpt", "img-nano", "img-flux"],
  speech: ["sp-browser", "sp-elevenlabs"],
  search: ["s-tavily", "s-brave", "s-wikipedia"],
};
const PERSONAL: Picks = {
  general: ["gemini-flash", "openrouter-free", "l-qwen35-4b"],
  backup: ["l-qwen35-4b", "groq-fast"],
  coding: ["gemini-flash", "openrouter-free", "l-devstral"],
  analysis: ["gemini-flash", "l-qwen3vl-4b"],
  image: ["img-nano", "img-flux"],
  speech: ["sp-browser", "sp-whisper", "sp-kokoro"],
  search: ["s-tavily", "s-wikipedia"],
};

/** The Offline plan depends on what the computer can run. */
export function offlinePicks(tier: Tier): Picks {
  const base = none();
  base.speech = ["sp-browser", "sp-whisper", "sp-kokoro"];
  base.search = ["s-wikipedia", "s-searxng"];
  if (tier === "light") {
    return { ...base, general: ["l-qwen35-4b", "l-qwen25-15b"], coding: ["l-qwen35-4b"], analysis: ["l-qwen3vl-4b"] };
  }
  if (tier === "mid") {
    return { ...base, general: ["l-qwen35-9b", "l-qwen35-4b"], coding: ["l-devstral", "l-qwen35-9b"], analysis: ["l-qwen3vl-4b"] };
  }
  return { ...base, general: ["l-gptoss-20b", "l-qwen35-4b"], coding: ["l-devstral", "l-gptoss-20b"], analysis: ["l-qwen3vl-8b", "l-qwen3vl-4b"], image: ["img-flux", "img-sdxl"] };
}

export const TIER_TEXT: Record<Tier, { title: string; text: string }> = {
  light: { title: "Light computer", text: "Small models for chat, coding help and reading pictures. No picture creation." },
  mid: { title: "Mid computer", text: "Stronger models for chat and coding, with 16 GB of memory." },
  full: { title: "Full computer", text: "The complete offline set: strong chat and coding models, picture reading and picture creation." },
};

export const PLANS: Plan[] = [
  {
    id: "company", title: "Company", tagline: "The most capable setup. Online models, paid per use.",
    cost: "You pay each provider per use. A big coding task on the strongest models has cost roughly $2 to $15 in public benchmarks, so set a spending limit in each provider's console.",
    bullets: ["Claude for everyday work, with the strongest Claude planning hard coding tasks", "OpenAI and Google models as backups from other companies", "A small model on this computer as the very last backup", "Tavily for web search"],
    needsInternet: true, picks: COMPANY,
  },
  {
    id: "personal", title: "Personal", tagline: "Free or cheap. Mostly online, with local models as backup.",
    cost: "Free. The free plans have daily limits, and Google may use free-tier requests to improve its products, so keep private or confidential material out of them.",
    bullets: ["Gemini Flash and OpenRouter free models do the work", "A small model on this computer is the first backup, so Shift keeps working when a free plan runs out", "Tavily's free allowance, or Wikipedia, for web search"],
    needsInternet: true, picks: PERSONAL,
  },
  {
    id: "offline", title: "Offline", tagline: "Everything runs on this computer. Private and never blocked.",
    cost: "Free. It needs a strong computer: the full set wants about 32 GB of memory and a graphics card with 16 GB. Shift checks your computer and picks what fits.",
    bullets: ["No account, key or internet needed to chat", "Two models for general work, so one can take over from the other", "A coding model and a picture-reading model", "Web search through Wikipedia when you are online"],
    needsInternet: false, picks: offlinePicks("full"),
  },
  {
    id: "custom", title: "Custom", tagline: "Choose the model for every role yourself.",
    cost: "Depends on your choices. Each choice shows what it costs and what it needs.",
    bullets: ["Start from the Personal plan and change anything", "Mix online and local models in any role", "Everything is explained at each step"],
    needsInternet: false, picks: PERSONAL,
  },
];

export const planOf = (id: PlanId): Plan => PLANS.find((p) => p.id === id)!;

// ---- regions and VPNs ----------------------------------------------------------------------------------------------------

export const REGION_NOTICE = {
  title: "Before you connect an online service: regions and VPNs",
  points: [
    "Some AI companies, including OpenAI, Anthropic and Google, only serve certain countries. If yours is not covered, signing up or sending requests can fail even with a valid key.",
    "Shift does not include a VPN and cannot tell you whether using one is allowed. Using a VPN to get around a provider's country rules can break its terms, and the provider may close your account. Check the provider's own list of supported countries and its terms first.",
    "A VPN can also make requests slow or cut them off halfway, and payment cards are often checked against your country too.",
    "Nothing in the Offline plan needs any of this. Models on your computer, and Wikipedia search, keep working when online services are blocked.",
  ],
};

const REGION_WORDS = /location|region|country|territor|not supported in|unsupported|not available in|geo|forbidden|403|451/i;
/** Whether a connection error looks like a region block rather than a wrong key. */
export const looksRegionBlocked = (message: string): boolean => REGION_WORDS.test(message);

// ---- choosing a model from a provider's own list --------------------------------------------------------------------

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

// ---- what a set of picks needs, and what it becomes ----------------------------------------------------------------

/** Roles Shift uses today. Picks for the other roles are saved but trigger no downloads and no connections. */
export const ACTIVE_ROLES: RoleId[] = ["general", "backup", "coding", "search"];

export interface Needs { providers: ConnectionId[]; localTags: string[]; search: Choice | null }

export function needsOf(picks: Picks): Needs {
  const providers: ConnectionId[] = [];
  const localTags: string[] = [];
  for (const role of ACTIVE_ROLES) {
    if (role === "search") continue;
    for (const id of picks[role] ?? []) {
      const c = choiceOf(id);
      if (!c) continue;
      if (c.kind === "online" && c.provider && !providers.includes(c.provider)) providers.push(c.provider);
      if (c.kind === "local" && c.tag && !localTags.includes(c.tag)) localTags.push(c.tag);
    }
  }
  const search = (picks.search ?? []).map(choiceOf).find((c) => c?.kind === "search") ?? null;
  return { providers, localTags, search };
}

export interface ResolveContext {
  /** connection guide id → provider id, for services that are connected */
  connected: Partial<Record<ConnectionId, string>>;
  models: Record<string, ModelInfo[]>;
  ollamaProviderId: string | null;
  installed: string[];
}
export interface Resolved { providerId: string; model: string; choice: Choice }

export function resolveChoice(c: Choice, ctx: ResolveContext): Resolved | null {
  if (c.kind === "local") {
    if (!c.tag || !ctx.ollamaProviderId) return null;
    const have = ctx.installed.some((n) => n === c.tag || n === c.tag + ":latest");
    return have ? { providerId: ctx.ollamaProviderId, model: c.tag, choice: c } : null;
  }
  if (c.kind === "online" && c.provider) {
    const providerId = ctx.connected[c.provider];
    if (!providerId) return null;
    const g = guideFor(c.provider);
    const list = ctx.models[providerId] ?? [];
    const rules = g?.pick?.[c.rule ?? "main"] ?? [];
    const id = pickModel(list, rules, g?.pick?.exclude ?? "") ?? (c.rule !== "best" && list.length ? list.map((m) => m.id).sort()[0] : null);
    return id ? { providerId, model: id, choice: c } : null;
  }
  return null;
}

export interface PlannedTeam {
  main: Resolved | null;
  planner: Resolved | null;
  reviewer: Resolved | null;
  backups: Resolved[];
  notes: string[];
}

const same = (a: { providerId: string; model: string } | null, b: { providerId: string; model: string } | null) => !!a && !!b && a.providerId === b.providerId && a.model === b.model;

/** Turns the picks into the chat model and the model team. A pick that cannot be resolved (not connected, not downloaded) is skipped and reported. */
export function planTeam(picks: Picks, ctx: ResolveContext, offlineOnly = false): PlannedTeam {
  const notes: string[] = [];
  const resolveRole = (role: RoleId): Resolved[] => {
    const out: Resolved[] = [];
    for (const id of picks[role] ?? []) {
      const c = choiceOf(id);
      if (!c || (c.kind !== "online" && c.kind !== "local")) continue;
      const r = resolveChoice(c, ctx);
      if (r) { if (!out.some((o) => same(o, r))) out.push(r); }
      else notes.push(`${c.title} (${roleOf(role).title.toLowerCase()}) was skipped: ${c.kind === "local" ? "it is not downloaded" : "its service is not connected"}.`);
    }
    return out;
  };
  const general = resolveRole("general");
  const main = general[0] ?? null;
  const coding = resolveRole("coding").filter((r) => !same(r, main));
  const planner = coding[0] ?? null;
  // Offline plans have no separate backup role: their second general model is the backup.
  const backupPool = [...resolveRole("backup"), ...(offlineOnly || (picks.backup ?? []).length === 0 ? general.slice(1) : [])];
  const backups: Resolved[] = [];
  for (const b of backupPool) if (!same(b, main) && !backups.some((x) => same(x, b))) backups.push(b);
  // A reviewer from another company catches mistakes the main model is blind to. Only an online model qualifies.
  const reviewer = backups.find((b) => b.choice.kind === "online" && b.providerId !== main?.providerId) ?? null;
  if (!main) notes.push("No chat model could be set up. Connect a service or download a model, then run the setup again.");
  return { main, planner, reviewer, backups, notes };
}

/** A short list of roles that are saved but not usable yet, for the summary. */
export function savedForLater(picks: Picks): { role: Role; choices: Choice[] }[] {
  return ROLES.filter((r) => r.works !== "now").map((role) => ({ role, choices: (picks[role.id] ?? []).map(choiceOf).filter((c): c is Choice => !!c) })).filter((x) => x.choices.length > 0);
}

/** Saved plan, kept on this device only. Never holds a key. */
const KEY = "shift.plan";
export interface SavedPlan { plan: PlanId; picks: Picks; tier?: Tier }
export function loadPlan(): SavedPlan | null {
  try { const raw = localStorage.getItem(KEY); return raw ? (JSON.parse(raw) as SavedPlan) : null; } catch { return null; }
}
export function savePlan(p: SavedPlan): void {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* the plan is only a record of the choices */ }
}
