import { describe, expect, it } from "vitest";
import { newestFirst, pickModel, planTeam, PLANS } from "./plans";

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
    expect(pickModel(m("whisper-large", "llama-3.3-70b-versatile"), ["llama"], "whisper")).toBe("llama-3.3-70b-versatile");
  });
  it("returns null when nothing matches and survives a bad pattern", () => {
    expect(pickModel(m("a", "b"), ["zzz"], "")).toBeNull();
    expect(pickModel(m("a"), ["("], "")).toBeNull();
  });
  it("sorts the plain name before its dated variant", () => {
    expect(["gpt-6-2026-01-01", "gpt-6"].sort(newestFirst)[0]).toBe("gpt-6");
  });
});

describe("planTeam", () => {
  const company = PLANS.find((p) => p.id === "company")!;
  const personal = PLANS.find((p) => p.id === "personal")!;
  it("company: sonnet works, opus plans, another company reviews, others back up", () => {
    const t = planTeam(company, [
      { slot: "main", providerId: "anthropic", guideId: "anthropic", title: "Anthropic" },
      { slot: "second", providerId: "openai", guideId: "openai", title: "OpenAI" },
      { slot: "backup", providerId: "gemini", guideId: "gemini", title: "Gemini" },
    ], {
      anthropic: m("claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"),
      openai: m("gpt-6.2", "gpt-6.3", "gpt-6.3-mini", "text-embedding-4"),
      gemini: m("gemini-3.8-flash", "gemini-3.8-pro"),
    });
    expect(t.main?.model).toBe("claude-sonnet-5-5");
    expect(t.planner?.model).toBe("claude-opus-5-5");
    expect(t.reviewer).toEqual({ providerId: "openai", model: "gpt-6.3" });
    expect(t.backups.map((b) => b.providerId)).toEqual(["openai", "gemini"]);
  });
  it("personal: free providers plus the local model last", () => {
    const t = planTeam(personal, [
      { slot: "main", providerId: "gemini", guideId: "gemini", title: "Gemini" },
      { slot: "second", providerId: "groq", guideId: "groq", title: "Groq" },
      { slot: "offline", providerId: "ollama", guideId: "ollama", title: "Ollama", localModel: "qwen3:4b" },
    ], { gemini: m("gemini-3.8-flash", "gemini-3.8-flash-lite"), groq: m("llama-3.1-8b-instant", "openai/gpt-oss-120b", "whisper-large-v3") });
    expect(t.main?.model).toBe("gemini-3.8-flash");
    expect(t.reviewer?.model).toBe("openai/gpt-oss-120b");
    expect(t.backups[t.backups.length - 1]).toEqual({ providerId: "ollama", model: "qwen3:4b" });
  });
  it("works with no online provider at all: local models as main, reviewer and backup", () => {
    const t = planTeam(personal, [
      { slot: "main", providerId: "ollama", guideId: "ollama", title: "Ollama", localModel: "qwen3:8b" },
      { slot: "second", providerId: "ollama", guideId: "ollama", title: "Ollama", localModel: "llama3.2:3b" },
      { slot: "offline", providerId: "ollama", guideId: "ollama", title: "Ollama", localModel: "qwen2.5:1.5b" },
    ], {});
    expect(t.main).toEqual({ providerId: "ollama", model: "qwen3:8b" });
    expect(t.reviewer?.model).toBe("llama3.2:3b");
    expect(t.backups.map((b) => b.model)).toEqual(["llama3.2:3b", "qwen2.5:1.5b"]);
  });
  it("reports a provider with no suitable model instead of guessing", () => {
    const t = planTeam(personal, [{ slot: "main", providerId: "g", guideId: "gemini", title: "Gemini" }], { g: [] });
    expect(t.main).toBeNull();
    expect(t.notes[0]).toContain("Gemini");
  });
});
