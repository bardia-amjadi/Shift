import { describe, expect, it } from "vitest";
import { DEFAULT_DESIGN, applyDesign, contrast, onAccent, parseDesign, parseDesignText, readableAccent } from "./design";

describe("design", () => {
  it("accepts a complete valid design and fills in missing fields with defaults", () => {
    expect(parseDesign({ accent: "#0D9488", font: "serif" })).toEqual({ ...DEFAULT_DESIGN, accent: "#0d9488", font: "serif" });
    expect(parseDesign({})).toEqual(DEFAULT_DESIGN);
  });

  it("rejects anything outside the fixed lists, so a shared design cannot break the layout", () => {
    expect(parseDesign({ accent: "red" })).toBeNull();
    expect(parseDesign({ accent: "#12345" })).toBeNull();
    expect(parseDesign({ font: "Comic Sans" })).toBeNull();
    expect(parseDesign({ textSize: "huge" })).toBeNull();
    expect(parseDesign({ chatWidth: "9999px" })).toBeNull();
    expect(parseDesign("nope")).toBeNull();
    expect(parseDesignText("{not json")).toBeNull();
    expect(parseDesignText('{"radius":"round"}')?.radius).toBe("round");
  });

  it("keeps the accent readable in both themes", () => {
    for (const hex of ["#ffff00", "#4f46e5", "#e11d48", "#0d9488", "#bbbbbb", "#111111"]) {
      expect(contrast(readableAccent(hex, "#fafaf9", false), "#fafaf9")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(readableAccent(hex, "#131211", true), "#131211")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("picks white or dark text for a filled button, whichever reads better", () => {
    expect(onAccent("#4f46e5")).toBe("#ffffff");
    expect(onAccent("#fde68a")).toBe("#1c1917");
    for (const hex of ["#4f46e5", "#fde68a", "#0d9488", "#e11d48"]) expect(contrast(hex, onAccent(hex))).toBeGreaterThanOrEqual(4.5);
  });

  it("applies variables and clears the accent for the default", () => {
    const vars = new Map<string, string>();
    const attrs = new Map<string, string>();
    const root = {
      style: { setProperty: (k: string, v: string) => vars.set(k, v), removeProperty: (k: string) => vars.delete(k), getPropertyValue: (k: string) => vars.get(k) ?? "" },
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      getAttribute: (k: string) => attrs.get(k) ?? null,
    } as unknown as HTMLElement;
    applyDesign({ ...DEFAULT_DESIGN, accent: "#0d9488", textSize: "large", radius: "sharp", chatWidth: "wide", density: "compact" }, false, root);
    expect(root.style.getPropertyValue("--fs")).toBe("1.12");
    expect(root.style.getPropertyValue("--r")).toBe("0.35");
    expect(root.style.getPropertyValue("--chat-width")).toBe("980px");
    expect(root.getAttribute("data-density")).toBe("compact");
    expect(root.style.getPropertyValue("--accent")).toMatch(/^#[0-9a-f]{6}$/);
    applyDesign(DEFAULT_DESIGN, false, root);
    expect(root.style.getPropertyValue("--accent")).toBe("");
  });
});
