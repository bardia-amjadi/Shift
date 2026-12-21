import { describe, expect, it } from "vitest";
import { CHOICES, PLANS, ROLES, choiceOf, looksRegionBlocked, needsOf, newestFirst, offlinePicks, pickModel, planOf, planTeam, savedForLater, type ResolveContext } from "./plans";

const m = (...ids: string[]) => ids.map((id) => ({ id, displayName: id }));

describe("pickModel", () => {
  it("prefers the newest version within the first matching rule", () => {
    expect(pickModel(m("gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-pro"), ["flash"], "")).toBe("gemini-3.8-flash");
    expect(pickModel(m("gpt-6.1", "gpt-6.3", "gpt-6.2"), ["^gpt-\\d"], "")).toBe("gpt-6.3");
    expect(pickModel(m("gpt-6.10", "gpt-6.9"), ["^gpt-\\d"], "")).toBe("gpt-6.10");
  });
  it("respects rule order and the exclude list", () => {
    expect(pickModel(m("claude-opus-5-5", "claude-sonnet-5-5"), ["sonnet", "opus"], "")).toBe("claude-sonnet-5-5");
    expect(pickModel(m("gemini-3.8-flash-lite", "gemini-3.6-flash"), ["flash"], "lite")).toBe("gemini-3.6-flash");
  });
  it("returns null when nothing matches and survives a bad pattern", () => {
    expect(pickModel(m("a", "b"), ["zzz"], "")).toBeNull();
    expect(pickModel(m("a"), ["("], "")).toBeNull();
  });
  it("sorts the plain name before its dated variant", () => {
    expect(["gpt-6-2026-01-01", "gpt-6"].sort(newestFirst)[0]).toBe("gpt-6");
  });
});

describe("the plan catalog", () => {
  it("every pick in every plan exists and belongs to its role", () => {
    const all = [...PLANS.map((p) => p.picks), offlinePicks("light"), offlinePicks("mid"), offlinePicks("full")];
    for (const picks of all) for (const role of ROLES) for (const id of picks[role.id]) {
      const c = choiceOf(id);
      expect(c, `${id} exists`).toBeTruthy();
      expect(c!.roles, `${id} fits ${role.id}`).toContain(role.id);
    }
  });
  it("choice ids are unique and local models carry an Ollama name", () => {
    expect(new Set(CHOICES.map((c) => c.id)).size).toBe(CHOICES.length);
    for (const c of CHOICES.filter((x) => x.kind === "local")) expect(c.tag).toBeTruthy();
  });
  it("only plans with an online main model have a backup role, and the offline plan is fully local", () => {
    expect(planOf("company").picks.backup.length).toBeGreaterThan(0);
    expect(planOf("personal").picks.backup.length).toBeGreaterThan(0);
    for (const tier of ["light", "mid", "full"] as const) {
      const p = offlinePicks(tier);
      expect(p.backup).toEqual([]);
      expect(p.general.length).toBeGreaterThanOrEqual(2); // a second model takes over from the first
      for (const role of ["general", "coding", "analysis"] as const) for (const id of p[role]) expect(choiceOf(id)!.kind).toBe("local");
    }
  });
  it("picture creation is only offered to computers that can run it", () => {
    expect(offlinePicks("light").image).toEqual([]);
    expect(offlinePicks("mid").image).toEqual([]);
    expect(offlinePicks("full").image.length).toBeGreaterThan(0);
  });
});

describe("needsOf", () => {
  it("lists only what the working roles need, in order, without duplicates", () => {
    const n = needsOf(planOf("company").picks);
    expect(n.providers).toEqual(["anthropic", "openai", "gemini"]);
    expect(n.localTags).toEqual(["qwen3.5:4b"]);
    expect(n.search?.backend).toBe("tavily");
  });
  it("does not make you connect or download for roles Shift cannot use yet", () => {
    // Claude only appears in analysis here: nothing to connect for it.
    const picks = { ...planOf("personal").picks, general: ["l-qwen35-4b"], backup: [], coding: [], analysis: ["claude-main"], image: ["img-gpt"] };
    const n = needsOf(picks);
    expect(n.providers).toEqual([]);
    expect(n.localTags).toEqual(["qwen3.5:4b"]);
  });
  it("offline plans need no online service", () => {
    expect(needsOf(offlinePicks("full")).providers).toEqual([]);
    expect(needsOf(offlinePicks("full")).localTags).toEqual(["gpt-oss:20b", "qwen3.5:4b", "devstral-small-2"]);
  });
});

describe("planTeam", () => {
  const ctx = (over: Partial<ResolveContext> = {}): ResolveContext => ({
    connected: { anthropic: "anthropic", openai: "openai", gemini: "gemini" },
    models: {
      anthropic: m("claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"),
      openai: m("gpt-6.2", "gpt-6.3", "gpt-6.3-mini", "text-embedding-4"),
      gemini: m("gemini-3.8-flash", "gemini-3.8-pro"),
    },
    ollamaProviderId: "ollama", installed: ["qwen3.5:4b"], ...over,
  });
  it("company: Sonnet works, Opus plans, another company reviews, a local model is the last backup", () => {
    const t = planTeam(planOf("company").picks, ctx());
    expect(t.main?.model).toBe("claude-sonnet-5-5");
    expect(t.planner?.model).toBe("claude-opus-5-5");
    expect(t.reviewer).toMatchObject({ providerId: "openai", model: "gpt-6.3" });
    expect(t.backups.map((b) => b.providerId)).toEqual(["openai", "gemini", "ollama"]);
    expect(t.notes).toEqual([]);
  });
  it("skips picks whose service is not connected and says so", () => {
    const t = planTeam(planOf("company").picks, ctx({ connected: { anthropic: "anthropic" }, installed: [] }));
    expect(t.main?.model).toBe("claude-sonnet-5-5");
    expect(t.reviewer).toBeNull();
    expect(t.backups).toEqual([]);
    expect(t.notes.some((n) => n.includes("not connected"))).toBe(true);
    expect(t.notes.some((n) => n.includes("not downloaded"))).toBe(true);
  });
  it("personal: Gemini works, the local model is the first backup", () => {
    const t = planTeam(planOf("personal").picks, ctx({ connected: { gemini: "gemini" }, installed: ["qwen3.5:4b"] }));
    expect(t.main?.model).toBe("gemini-3.8-flash");
    expect(t.backups[0]).toMatchObject({ providerId: "ollama", model: "qwen3.5:4b" });
    expect(t.reviewer).toBeNull(); // a local model never counts as the reviewer from another company
  });
  it("offline: the second general model is the backup, and nothing online is needed", () => {
    const t = planTeam(offlinePicks("full"), ctx({ connected: {}, installed: ["gpt-oss:20b", "qwen3.5:4b", "devstral-small-2"] }), true);
    expect(t.main).toMatchObject({ providerId: "ollama", model: "gpt-oss:20b" });
    expect(t.planner?.model).toBe("devstral-small-2");
    expect(t.backups.map((b) => b.model)).toEqual(["qwen3.5:4b"]);
  });
  it("the working model is never its own backup", () => {
    const t = planTeam({ ...offlinePicks("light"), general: ["l-qwen35-4b"], backup: ["l-qwen35-4b"] }, ctx({ connected: {}, installed: ["qwen3.5:4b"] }));
    expect(t.backups).toEqual([]);
  });
  it("reports when no chat model could be set up", () => {
    const t = planTeam(planOf("personal").picks, ctx({ connected: {}, installed: [] }));
    expect(t.main).toBeNull();
    expect(t.notes.some((n) => n.startsWith("No chat model"))).toBe(true);
  });
  it("reports a service with no suitable model instead of guessing", () => {
    const t = planTeam(planOf("company").picks, ctx({ models: { anthropic: [], openai: [], gemini: [] } }));
    expect(t.main).toBeNull();
  });
});

describe("saved for later and region notes", () => {
  it("lists the roles Shift cannot use yet", () => {
    const later = savedForLater(planOf("personal").picks).map((l) => l.role.id);
    expect(later).toEqual(["analysis", "image", "speech"]);
  });
  it("recognises a region block but not a wrong key", () => {
    expect(looksRegionBlocked("User location is not supported for the API use")).toBe(true);
    expect(looksRegionBlocked("Request rejected (403): forbidden")).toBe(true);
    expect(looksRegionBlocked("The key was rejected (401)")).toBe(false);
  });
});
