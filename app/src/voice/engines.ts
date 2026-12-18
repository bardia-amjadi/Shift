import type { CoreClient } from "../core/client";

export interface VoiceSettings {
  /** "system" uses the platform's speech engines; "provider" goes through the user's model provider via the engine. */
  engine: "system" | "provider";
  voiceURI: string; rate: number; lang: string;
  providerId: string; sttModel: string; ttsModel: string; ttsVoice: string;
}
export const defaultVoiceSettings = (): VoiceSettings => ({
  engine: "system", voiceURI: "", rate: 1, lang: navigator.language || "en-US",
  providerId: "", sttModel: "whisper-1", ttsModel: "tts-1", ttsVoice: "alloy",
});

export interface RecognizerHandlers {
  onInterim(text: string): void;
  onFinal(text: string): void;
  /** fatal errors turn voice mode off (e.g. microphone denied, bad key); others just end this listening turn. */
  onError(message: string, fatal: boolean): void;
  /** Always called last, once, when this listening turn is over. */
  onEnd(): void;
}
export interface Recognizer { start(): void; abort(): void }
export interface Speaker { speak(sentence: string): void; cancel(): void; busy(): boolean }

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- system (Web Speech)

interface RecEvent { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }
interface Rec {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: RecEvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; abort(): void;
}
type RecCtor = new () => Rec;
const recCtor = (): RecCtor | null => {
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export function systemRecognizer(s: VoiceSettings, h: RecognizerHandlers): Recognizer {
  const Ctor = recCtor()!;
  const r = new Ctor();
  r.lang = s.lang; r.continuous = false; r.interimResults = true;
  let finalText = "", ended = false;
  const end = () => { if (ended) return; ended = true; h.onEnd(); };
  r.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript;
    }
    h.onInterim((finalText + interim).trim());
  };
  r.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    if (e.error === "not-allowed" || e.error === "service-not-allowed") h.onError("Microphone access was denied. Allow it in your system or browser settings.", true);
    else if (e.error === "network") h.onError("Speech recognition needs an internet connection on this platform. You can switch to your model provider in Settings → Voice.", true);
    else h.onError(`Speech recognition error: ${e.error}`, false);
  };
  r.onend = () => { if (finalText.trim()) h.onFinal(finalText.trim()); end(); };
  return { start: () => { try { r.start(); } catch { /* already started */ } }, abort: () => { r.onend = null; r.onresult = null; r.onerror = null; try { r.abort(); } catch { /* stopped */ } } };
}

export function systemSpeaker(s: VoiceSettings, onStart: () => void): Speaker {
  let queued = 0;
  return {
    speak(sentence) {
      const synth = window.speechSynthesis;
      const u = new SpeechSynthesisUtterance(sentence);
      u.rate = s.rate; u.lang = s.lang;
      const v = s.voiceURI ? synth.getVoices().find((x) => x.voiceURI === s.voiceURI) : undefined;
      if (v) { u.voice = v; u.lang = v.lang; }
      queued++;
      u.onstart = onStart;
      const done = () => { queued = Math.max(0, queued - 1); };
      u.onend = done; u.onerror = done;
      synth.speak(u);
    },
    cancel() { window.speechSynthesis?.cancel(); queued = 0; },
    busy() { const x = window.speechSynthesis; return queued > 0 || !!x?.speaking || !!x?.pending; },
  };
}

// ---------------------------------------------------------------- provider (through the engine)

export const providerListenSupported = () => !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
const pickMime = () => ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "";

export const VAD = { startRms: 0.02, noiseFactor: 3, silenceMs: 1100, minSpeechMs: 250, noSpeechMs: 15000, maxMs: 60000 };

/** Pure decision step of the voice-activity detector, so it can be tested without a microphone. */
export function vadStep(state: { floor: number; speechStart: number | null; lastLoud: number }, rms: number, now: number): { state: typeof state; event: "none" | "speech" | "done" } {
  const threshold = Math.max(VAD.startRms, state.floor * VAD.noiseFactor);
  let { speechStart, lastLoud } = state;
  let event: "none" | "speech" | "done" = "none";
  if (rms >= threshold) {
    lastLoud = now;
    if (speechStart === null) { speechStart = now; event = "speech"; }
  } else if (speechStart !== null && now - lastLoud >= VAD.silenceMs && lastLoud - speechStart >= VAD.minSpeechMs) {
    event = "done";
  }
  return { state: { floor: state.floor, speechStart, lastLoud }, event };
}

export function providerRecognizer(client: CoreClient, s: VoiceSettings, h: RecognizerHandlers): Recognizer {
  let stream: MediaStream | null = null, ctx: AudioContext | null = null, rec: MediaRecorder | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let aborted = false, finished = false;
  const chunks: Blob[] = [];
  const abortCtl = new AbortController();

  const cleanup = () => {
    if (timer) clearInterval(timer); timer = null;
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
    void ctx?.close().catch(() => undefined); ctx = null;
  };
  const finish = () => { if (finished) return; finished = true; cleanup(); h.onEnd(); };

  async function run() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch { if (!aborted) h.onError("Microphone access was denied or no microphone was found. Allow it in your system settings.", true); return finish(); }
    if (aborted) return finish();

    const mime = pickMime();
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise<void>((res) => { rec!.onstop = () => res(); });

    ctx = new AudioContext();
    const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const rms = () => { analyser.getFloatTimeDomainData(buf); let sum = 0; for (const v of buf) sum += v * v; return Math.sqrt(sum / buf.length); };

    rec.start(250);
    const t0 = performance.now();
    let state = { floor: 0, speechStart: null as number | null, lastLoud: 0 };
    let calibrating = true, floorSamples: number[] = [];
    h.onInterim("");

    const outcome = await new Promise<"done" | "silent" | "aborted">((resolve) => {
      timer = setInterval(() => {
        if (aborted) return resolve("aborted");
        const now = performance.now(), level = rms();
        if (calibrating) { floorSamples.push(level); if (now - t0 >= 300) { calibrating = false; state = { ...state, floor: floorSamples.reduce((a, b) => a + b, 0) / Math.max(1, floorSamples.length) }; floorSamples = []; } return; }
        const step = vadStep(state, level, now);
        state = step.state;
        if (step.event === "speech") h.onInterim("…");
        if (step.event === "done") return resolve("done");
        if (state.speechStart === null && now - t0 >= VAD.noSpeechMs) return resolve("silent");
        if (now - t0 >= VAD.maxMs) return resolve("done");
      }, 60);
    });

    try { if (rec.state !== "inactive") rec.stop(); } catch { /* already stopped */ }
    await stopped;
    cleanup();
    if (outcome !== "done" || aborted) return finish();

    h.onInterim("Transcribing…");
    try {
      const blob = new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" });
      const text = (await client.transcribe(blob, { providerId: s.providerId, model: s.sttModel, language: s.lang }, abortCtl.signal)).trim();
      if (text && !aborted) h.onFinal(text);
    } catch (e) {
      if (!aborted) {
        const m = msg(e);
        h.onError(`Speech-to-text failed: ${m}`, /auth|key|not.?found|invalid|cannot be used/i.test(m));
      }
    }
    finish();
  }

  return {
    start: () => { void run(); },
    abort: () => { aborted = true; abortCtl.abort(); if (rec && rec.state !== "inactive") { try { rec.stop(); } catch { /* stopped */ } } if (!rec) finish(); },
  };
}

export function providerSpeaker(client: CoreClient, s: VoiceSettings, onStart: () => void, onError: (m: string) => void): Speaker {
  const queue: { text: string; blob: Promise<Blob> }[] = [];
  let playing: HTMLAudioElement | null = null, url: string | null = null, running = false, generation = 0;
  let endPlay: (() => void) | null = null;
  const ctl = { current: new AbortController() };

  async function pump(gen: number) {
    if (running) return;
    running = true;
    try {
      while (queue.length && gen === generation) {
        const item = queue[0];
        let blob: Blob;
        try { blob = await item.blob; } catch (e) { if (gen === generation) onError(`Text-to-speech failed: ${msg(e)}`); queue.length = 0; break; }
        if (gen !== generation) break;
        await new Promise<void>((resolve) => {
          url = URL.createObjectURL(blob);
          const a = new Audio(url); playing = a;
          a.onplay = onStart;
          endPlay = resolve;
          a.onended = () => resolve();
          a.onerror = () => resolve();
          a.play().catch(() => resolve());
        });
        if (url) { URL.revokeObjectURL(url); url = null; }
        playing = null;
        if (gen === generation) queue.shift();
      }
    } finally { running = false; endPlay = null; if (queue.length) void pump(generation); }
  }

  return {
    speak(sentence) {
      const signal = ctl.current.signal;
      // Fetch ahead so the next sentence is ready when the current one ends.
      const blob = client.speak({ providerId: s.providerId, model: s.ttsModel, voice: s.ttsVoice, input: sentence.slice(0, 3900) }, signal);
      blob.catch(() => undefined);
      queue.push({ text: sentence, blob });
      void pump(generation);
    },
    cancel() {
      generation++; ctl.current.abort(); ctl.current = new AbortController();
      queue.length = 0;
      if (playing) { playing.pause(); playing = null; }
      endPlay?.();
      if (url) { URL.revokeObjectURL(url); url = null; }
    },
    busy() { return queue.length > 0 || playing !== null; },
  };
}
