import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { VAD, defaultVoiceSettings, providerSpeaker, vadStep } from "./engines";

describe("vadStep", () => {
  const start = { floor: 0.005, speechStart: null as number | null, lastLoud: 0 };
  it("ignores noise below the threshold", () => {
    const r = vadStep(start, 0.01, 1000);
    expect(r.event).toBe("none"); expect(r.state.speechStart).toBeNull();
  });
  it("adapts the threshold to a noisy room", () => {
    // floor 0.02 → threshold 0.06; 0.04 is still just noise
    expect(vadStep({ ...start, floor: 0.02 }, 0.04, 1000).event).toBe("none");
    expect(vadStep({ ...start, floor: 0.02 }, 0.07, 1000).event).toBe("speech");
  });
  it("detects speech, then finishes after enough silence", () => {
    let s = vadStep(start, 0.2, 1000); expect(s.event).toBe("speech");
    s = vadStep(s.state, 0.2, 1500); expect(s.event).toBe("none");
    s = vadStep(s.state, 0.001, 1500 + VAD.silenceMs - 100); expect(s.event).toBe("none");
    s = vadStep(s.state, 0.001, 1500 + VAD.silenceMs); expect(s.event).toBe("done");
  });
  it("does not finish on a click shorter than the minimum speech length", () => {
    let s = vadStep(start, 0.3, 1000); expect(s.event).toBe("speech");
    s = vadStep(s.state, 0.001, 1000 + VAD.silenceMs + 10);
    expect(s.event).toBe("none");
  });
});

describe("providerSpeaker", () => {
  const plays: string[] = [];
  const ends: Array<() => void> = [];
  class FakeAudio {
    onplay: (() => void) | null = null; onended: (() => void) | null = null; onerror: (() => void) | null = null;
    constructor(public src: string) {}
    play() { plays.push(this.src); this.onplay?.(); ends.push(() => this.onended?.()); return Promise.resolve(); }
    pause() { /* stopped */ }
  }
  afterEach(() => { plays.length = 0; ends.length = 0; vi.unstubAllGlobals(); });

  function setup() {
    vi.stubGlobal("Audio", FakeAudio);
    URL.createObjectURL = vi.fn(() => `blob:${plays.length}`); URL.revokeObjectURL = vi.fn();
    const spoken: string[] = [];
    const client = { speak: vi.fn(async (o: { input: string }) => { spoken.push(o.input); return new Blob([o.input]); }) } as unknown as CoreClient;
    const onStart = vi.fn(), onError = vi.fn();
    const sp = providerSpeaker(client, { ...defaultVoiceSettings(), engine: "provider", providerId: "p" }, onStart, onError);
    return { sp, spoken, client, onStart, onError };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("plays sentences one after another and reports busy until done", async () => {
    const { sp, onStart } = setup();
    sp.speak("One."); sp.speak("Two.");
    await tick(); expect(plays.length).toBe(1); expect(sp.busy()).toBe(true); expect(onStart).toHaveBeenCalled();
    ends.shift()!(); await tick(); expect(plays.length).toBe(2);
    ends.shift()!(); await tick(); expect(sp.busy()).toBe(false);
  });
  it("cancel stops playback, drops the queue and still works afterwards", async () => {
    const { sp } = setup();
    sp.speak("One."); sp.speak("Two."); await tick();
    sp.cancel(); await tick();
    expect(sp.busy()).toBe(false);
    sp.speak("Three."); await tick(); await tick();
    expect(plays.length).toBe(2); // One, then Three — Two was dropped
  });
  it("reports a failed request once and clears the queue", async () => {
    vi.stubGlobal("Audio", FakeAudio);
    const client = { speak: vi.fn(async () => { throw new Error("Authentication failed (401)"); }) } as unknown as CoreClient;
    const onError = vi.fn();
    const sp = providerSpeaker(client, { ...defaultVoiceSettings(), engine: "provider", providerId: "p" }, vi.fn(), onError);
    sp.speak("Hi."); await tick(); await tick();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain("Authentication failed");
    expect(sp.busy()).toBe(false);
  });
});
