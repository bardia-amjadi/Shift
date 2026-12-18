import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient } from "../core/client";
import { speakable, takeSentences } from "../rich/parse";
import {
  defaultVoiceSettings, providerListenSupported, providerRecognizer, providerSpeaker, systemRecognizer, systemSpeaker,
  type Recognizer, type Speaker, type VoiceSettings,
} from "./engines";

export { defaultVoiceSettings, type VoiceSettings } from "./engines";

const KEY = "shift.voice";
export function loadVoiceSettings(): VoiceSettings {
  try { return { ...defaultVoiceSettings(), ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<VoiceSettings>) }; } catch { return defaultVoiceSettings(); }
}
export function saveVoiceSettings(s: VoiceSettings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }

const hasSystemRecognition = () => {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(w.SpeechRecognition ?? w.webkitSpeechRecognition);
};
const hasSystemSpeech = () => "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

/** What this window can do with the chosen engine. */
export function voiceSupport(s: VoiceSettings = loadVoiceSettings()) {
  if (s.engine === "provider") return { listen: providerListenSupported() && !!s.providerId, speak: !!s.providerId };
  return { listen: hasSystemRecognition(), speak: hasSystemSpeech() };
}
export const systemVoiceSupport = () => ({ listen: hasSystemRecognition(), speak: hasSystemSpeech() });

export type VoiceState = "off" | "listening" | "thinking" | "speaking";
export interface AssistantStep { id: number; text: string }

interface Options {
  client: CoreClient;
  /** Called with a finished utterance; the caller sends it as a message. */
  onUtterance: (text: string) => void;
  /** All assistant steps of the conversation, in order. */
  steps: AssistantStep[];
  /** True while the assistant is still working (the last step may still grow). */
  active: boolean;
}

/**
 * Hands-free conversation: listen, send, speak the reply sentence by sentence as it streams, listen again.
 * The listening and speaking engines are either the platform's (Web Speech) or the user's model provider via the engine.
 */
export function useVoice({ client, onUtterance, steps, active }: Options) {
  const [settings, setSettings] = useState<VoiceSettings>(loadVoiceSettings);
  const support = voiceSupport(settings);
  const [on, setOn] = useState(false);
  const [state, setState] = useState<VoiceState>("off");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);

  const recRef = useRef<Recognizer | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const onRef = useRef(false);
  const stateRef = useRef<VoiceState>("off");
  const baseline = useRef(-1);
  const spoken = useRef(new Map<number, number>());
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const cb = useRef(onUtterance); cb.current = onUtterance;
  const stepsRef = useRef(steps); stepsRef.current = steps;
  const set = (s: VoiceState) => { stateRef.current = s; setState(s); };

  const stopListening = useCallback(() => { const r = recRef.current; recRef.current = null; r?.abort(); }, []);
  const listenRef = useRef<() => void>(() => undefined);

  const speaker = useCallback((): Speaker => {
    if (!speakerRef.current) {
      const st = settingsRef.current;
      const started = () => { if (onRef.current) set("speaking"); };
      speakerRef.current = st.engine === "provider"
        ? providerSpeaker(client, st, started, (m) => setError(m))
        : systemSpeaker(st, started);
    }
    return speakerRef.current;
  }, [client]);
  const resetSpeaker = () => { speakerRef.current?.cancel(); speakerRef.current = null; };

  const turnOff = useCallback(() => { onRef.current = false; setOn(false); stopListening(); resetSpeaker(); set("off"); setInterim(""); }, [stopListening]);

  const listen = useCallback(() => {
    const st = settingsRef.current;
    if (!onRef.current) return;
    if (!voiceSupport(st).listen) { set("thinking"); return; }
    stopListening();
    let gotFinal = false;
    const h = {
      onInterim: (t: string) => setInterim(t),
      onFinal: (t: string) => { gotFinal = true; setInterim(""); set("thinking"); cb.current(t); },
      onError: (m: string, fatal: boolean) => { setError(m); if (fatal) turnOff(); },
      onEnd: () => {
        if (recRef.current !== r) return;
        recRef.current = null;
        if (!gotFinal && onRef.current && stateRef.current === "listening") setTimeout(() => { if (onRef.current && stateRef.current === "listening") listenRef.current(); }, 250);
      },
    };
    const r: Recognizer = st.engine === "provider" ? providerRecognizer(client, st, h) : systemRecognizer(st, h);
    recRef.current = r;
    set("listening"); setError(null);
    r.start();
  }, [client, stopListening, turnOff]);
  listenRef.current = listen;

  const arm = useCallback(() => {
    baseline.current = stepsRef.current.length ? Math.max(...stepsRef.current.map((s) => s.id)) : -1;
    spoken.current.clear();
  }, []);

  const toggle = useCallback((next: boolean) => {
    setError(null);
    if (next) {
      resetSpeaker();
      onRef.current = true; setOn(true); arm();
      if (voiceSupport(settingsRef.current).listen) listen(); else set("thinking");
    } else turnOff();
  }, [arm, listen, turnOff]);

  /** Call right before sending a message so the reply to it is the only thing spoken. */
  const beforeSend = useCallback(() => { speakerRef.current?.cancel(); arm(); }, [arm]);

  // Read new assistant text aloud as it streams.
  useEffect(() => {
    if (!on || !support.speak) return;
    for (const [idx, s] of steps.entries()) {
      if (s.id <= baseline.current) continue;
      const consumed = spoken.current.get(s.id) ?? 0;
      const fresh = speakable(s.text).slice(consumed);
      const isLast = idx === steps.length - 1;
      const { sentences, rest } = takeSentences(fresh, !isLast || !active);
      sentences.forEach((x) => speaker().speak(x));
      spoken.current.set(s.id, consumed + fresh.length - rest.length);
      if (rest.trim()) break;
    }
  }, [steps, active, on, support.speak, speaker]);

  // When the reply is finished and everything is spoken, listen again.
  useEffect(() => {
    if (!on || active) return;
    const t = setInterval(() => {
      if (!onRef.current) return;
      const talking = support.speak && !!speakerRef.current?.busy();
      const replied = stepsRef.current.some((x) => x.id > baseline.current);
      const waiting = stateRef.current === "thinking" && !replied;
      if (!talking && !waiting && (stateRef.current === "speaking" || stateRef.current === "thinking") && support.listen) listen();
    }, 300);
    return () => clearInterval(t);
  }, [on, active, listen, support.listen, support.speak]);

  /** Stop talking now and listen (the voice-mode "interrupt"). */
  const interrupt = useCallback(() => { speakerRef.current?.cancel(); arm(); if (onRef.current && voiceSupport(settingsRef.current).listen) listen(); }, [arm, listen]);

  useEffect(() => () => { onRef.current = false; recRef.current?.abort(); speakerRef.current?.cancel(); }, []);

  const update = (patch: Partial<VoiceSettings>) => setSettings((s) => { const n = { ...s, ...patch }; saveVoiceSettings(n); return n; });
  return { support, on, state, interim, error, settings, update, toggle, interrupt, beforeSend, resume: listen };
}
