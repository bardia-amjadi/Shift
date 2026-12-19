import { useCallback, useEffect, useState } from "react";
import type { ThemeChoice } from "./theme";

/** The person's own look for Shift. Only values from fixed lists plus one accent colour, so a design can never break layout or readability. */
export interface Design {
  accent: string | null; // "#rrggbb", or null for the built-in accent
  font: "system" | "serif" | "mono" | "rounded";
  textSize: "small" | "medium" | "large";
  density: "compact" | "comfortable" | "spacious";
  radius: "sharp" | "soft" | "round";
  chatWidth: "narrow" | "medium" | "wide";
}

export const DEFAULT_DESIGN: Design = { accent: null, font: "system", textSize: "medium", density: "comfortable", radius: "soft", chatWidth: "medium" };

export const FONTS: Record<Design["font"], { label: string; stack: string }> = {
  system: { label: "Clean (system)", stack: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif' },
  serif: { label: "Book", stack: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif' },
  mono: { label: "Code", stack: 'ui-monospace, "SF Mono", "Cascadia Code", Menlo, Consolas, monospace' },
  rounded: { label: "Soft", stack: 'ui-rounded, "SF Pro Rounded", "Nunito", "Segoe UI", system-ui, sans-serif' },
};
export const TEXT_SCALE = { small: 0.92, medium: 1, large: 1.12 } as const;
export const RADIUS_SCALE = { sharp: 0.35, soft: 1, round: 1.6 } as const;
export const CHAT_WIDTH = { narrow: 660, medium: 780, wide: 980 } as const;
export const SWATCHES: { name: string; value: string }[] = [
  { name: "Indigo", value: "#4f46e5" }, { name: "Teal", value: "#0d9488" }, { name: "Rose", value: "#e11d48" },
  { name: "Amber", value: "#b45309" }, { name: "Green", value: "#15803d" }, { name: "Slate", value: "#475569" },
];

const KEY = "shift.design";
const HEX = /^#[0-9a-fA-F]{6}$/;

/** Accepts only known values; anything else is rejected, never guessed at. Used for stored designs and for pasted ones. */
export function parseDesign(input: unknown): Design | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  const pick = <K extends keyof Design>(key: K, allowed: readonly string[]): Design[K] | undefined =>
    o[key] === undefined ? (DEFAULT_DESIGN[key]) : allowed.includes(o[key] as string) ? (o[key] as Design[K]) : undefined;
  const accent = o.accent === undefined || o.accent === null ? null : typeof o.accent === "string" && HEX.test(o.accent) ? o.accent.toLowerCase() : undefined;
  const font = pick("font", Object.keys(FONTS));
  const textSize = pick("textSize", Object.keys(TEXT_SCALE));
  const density = pick("density", ["compact", "comfortable", "spacious"]);
  const radius = pick("radius", Object.keys(RADIUS_SCALE));
  const chatWidth = pick("chatWidth", Object.keys(CHAT_WIDTH));
  if (accent === undefined || !font || !textSize || !density || !radius || !chatWidth) return null;
  return { accent, font, textSize, density, radius, chatWidth };
}

export function parseDesignText(text: string): Design | null {
  try { return parseDesign(JSON.parse(text)); } catch { return null; }
}

// ---- colour maths (WCAG 2 relative luminance) ----
const toRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const mix = (hex: string, withHex: string, t: number) => { const a = toRgb(hex), b = toRgb(withHex); return toHex(a.map((v, i) => v + (b[i] - v) * t)); };

/** Moves a colour toward black (light theme) or white (dark theme) until it reads at least `min`:1 against `bg`. */
export function readableAccent(hex: string, bg: string, dark: boolean, min = 4.5): string {
  let c = hex;
  for (let i = 0; i < 20 && contrast(c, bg) < min; i++) c = mix(c, dark ? "#ffffff" : "#000000", 0.1);
  return c;
}
/** Text colour for a button filled with `bg`: white or near-black, whichever reads better. */
export function onAccent(bg: string): string {
  return contrast(bg, "#ffffff") >= contrast(bg, "#1c1917") ? "#ffffff" : "#1c1917";
}

export function load(): Design {
  try { return parseDesign(JSON.parse(localStorage.getItem(KEY) ?? "null")) ?? DEFAULT_DESIGN; } catch { return DEFAULT_DESIGN; }
}

export function applyDesign(d: Design, dark: boolean, root: HTMLElement = document.documentElement): void {
  const s = root.style;
  s.setProperty("--font", FONTS[d.font].stack);
  s.setProperty("--fs", String(TEXT_SCALE[d.textSize]));
  s.setProperty("--r", String(RADIUS_SCALE[d.radius]));
  s.setProperty("--chat-width", CHAT_WIDTH[d.chatWidth] + "px");
  root.setAttribute("data-density", d.density);
  if (d.accent) {
    const page = dark ? "#131211" : "#fafaf9";
    const accent = readableAccent(d.accent, page, dark);
    s.setProperty("--accent", accent);
    s.setProperty("--on-accent", onAccent(accent));
  } else {
    s.removeProperty("--accent");
    s.removeProperty("--on-accent");
  }
}

export function useDesign(theme: ThemeChoice): [Design, (d: Design) => void, () => void] {
  const [design, setDesign] = useState<Design>(load);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = () => setSystemDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const dark = theme === "dark" || (theme === "system" && systemDark);
  useEffect(() => {
    applyDesign(design, dark);
    try { localStorage.setItem(KEY, JSON.stringify(design)); } catch { /* storage unavailable */ }
  }, [design, dark]);
  const reset = useCallback(() => setDesign(DEFAULT_DESIGN), []);
  return [design, setDesign, reset];
}
