import { useEffect, useRef, useState } from "react";
import type { CoreClient, ProviderStatus } from "../core/client";
import { providerListenSupported } from "../voice/engines";
import { loadVoiceSettings, saveVoiceSettings, systemVoiceSupport, type VoiceSettings } from "../voice/useVoice";

const SPEECH_KINDS = ["openAI", "openAICompatible"];

export function VoiceSettingsView({ client, providers }: { client: CoreClient; providers: ProviderStatus[] }) {
  const sys = systemVoiceSupport();
  const [st, setSt] = useState<VoiceSettings>(loadVoiceSettings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [note, setNote] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const candidates = providers.filter((p) => SPEECH_KINDS.includes(p.kind) && p.enabled);
  useEffect(() => {
    if (!sys.speak) return;
    const read = () => setVoices(window.speechSynthesis.getVoices());
    read();
    window.speechSynthesis.addEventListener("voiceschanged", read);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", read);
  }, [sys.speak]);

  const update = (patch: Partial<VoiceSettings>) => { setNote(null); setSt((s) => { const n = { ...s, ...patch }; saveVoiceSettings(n); return n; }); };
  const useProvider = st.engine === "provider";

  const sampleSystem = () => {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance("Hello, this is how I will sound.");
    u.rate = st.rate; u.lang = st.lang;
    const v = voices.find((x) => x.voiceURI === st.voiceURI);
    if (v) { u.voice = v; u.lang = v.lang; }
    window.speechSynthesis.speak(u);
  };

  async function testSpeaking() {
    setBusy("speak"); setNote(null);
    try {
      const blob = await client.speak({ providerId: st.providerId, model: st.ttsModel, voice: st.ttsVoice, input: "Hello, this is how I will sound." });
      const url = URL.createObjectURL(blob);
      audioRef.current?.pause();
      const a = new Audio(url); audioRef.current = a;
      a.onended = () => URL.revokeObjectURL(url);
      await a.play().catch(() => undefined);
      setNote({ kind: "ok", text: `Speaking works: received ${Math.max(1, Math.round(blob.size / 1024))} KB of audio from the provider.` });
    } catch (e) { setNote({ kind: "bad", text: `Text-to-speech failed: ${e instanceof Error ? e.message : String(e)}` }); }
    finally { setBusy(null); }
  }

  async function testListening() {
    setBusy("listen"); setNote(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise<void>((r) => { rec.onstop = () => r(); });
      rec.start(500); // hand over audio every half second so a stalled recorder cannot leave the recording empty
      setNote({ kind: "ok", text: "Recording for 4 seconds… say a sentence." });
      await new Promise((r) => setTimeout(r, 4000));
      rec.stop(); await done;
      if (chunks.length === 0) throw new Error("The microphone gave no audio. Check that the right microphone is selected and allowed.");
      setNote({ kind: "ok", text: "Transcribing…" });
      const text = await client.transcribe(new Blob(chunks, { type: rec.mimeType || "audio/webm" }), { providerId: st.providerId, model: st.sttModel, language: st.lang });
      setNote({ kind: "ok", text: text ? `Heard: “${text}”` : "The provider returned no text. Try speaking closer to the microphone." });
    } catch (e) { setNote({ kind: "bad", text: `Speech-to-text failed: ${e instanceof Error ? e.message : String(e)}` }); }
    finally { stream?.getTracks().forEach((t) => t.stop()); setBusy(null); }
  }

  return (
    <section className="card">
      <h2>Voice</h2>
      <p className="muted">Tap the microphone in the chat to talk. Shift listens, answers out loud as it writes, then listens again.</p>

      <div role="radiogroup" aria-label="Voice engine" className="engine-choice">
        <label className={!useProvider ? "on" : ""}>
          <input type="radio" name="engine" checked={!useProvider} onChange={() => update({ engine: "system" })} />
          <span><b>This computer&apos;s speech engines</b><br /><span className="muted small">Free, nothing extra to set up. Listening is not available in every window (for example Linux), and may use an online service run by your OS or browser vendor.</span></span>
        </label>
        <label className={useProvider ? "on" : ""}>
          <input type="radio" name="engine" checked={useProvider} onChange={() => update({ engine: "provider", providerId: st.providerId || candidates[0]?.id || "" })} />
          <span><b>Through my model provider</b><br /><span className="muted small">Works the same on Windows and Linux and sounds natural. Your voice and the text to speak are sent to that provider, using your key and your usage.</span></span>
        </label>
      </div>

      {!useProvider && (
        <>
          <ul className="checks">
            <li className={sys.listen ? "ok" : "no"}>{sys.listen ? "Speech recognition is available." : "Speech recognition is not available in this window. Replies can still be read aloud; or use your model provider."}</li>
            <li className={sys.speak ? "ok" : "no"}>{sys.speak ? "Speaking is available." : "Speaking is not available in this window."}</li>
          </ul>
          <label className="field">Voice
            <select value={st.voiceURI} onChange={(e) => update({ voiceURI: e.target.value })} disabled={!sys.speak}>
              <option value="">System default</option>
              {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang}){v.localService ? "" : " · online"}</option>)}
            </select>
          </label>
          <label className="field">Speed {st.rate.toFixed(1)}×
            <input type="range" min={0.7} max={1.5} step={0.1} value={st.rate} onChange={(e) => update({ rate: Number(e.target.value) })} aria-label="Speaking speed" />
          </label>
          <div className="row"><button onClick={sampleSystem} disabled={!sys.speak}>Hear a sample</button></div>
        </>
      )}

      {useProvider && (
        <>
          {candidates.length === 0 ? (
            <p className="banner warn">Add an OpenAI or OpenAI-compatible provider under Models first. Anthropic, Gemini, OpenRouter and Ollama do not offer speech through Shift yet.</p>
          ) : (
            <>
              <label className="field">Provider
                <select value={st.providerId} onChange={(e) => update({ providerId: e.target.value })} aria-label="Speech provider">
                  {candidates.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                </select>
              </label>
              <label className="field">Speech-to-text model
                <input value={st.sttModel} onChange={(e) => update({ sttModel: e.target.value })} aria-label="Speech-to-text model" />
              </label>
              <label className="field">Text-to-speech model
                <input value={st.ttsModel} onChange={(e) => update({ ttsModel: e.target.value })} aria-label="Text-to-speech model" />
              </label>
              <label className="field">Voice name
                <input value={st.ttsVoice} onChange={(e) => update({ ttsVoice: e.target.value })} aria-label="Voice name" />
              </label>
              <p className="muted small">Model and voice names are those your provider uses. The defaults match OpenAI; other servers name theirs differently.</p>
              {!providerListenSupported() && <p className="banner warn">This window cannot record from a microphone, so only spoken replies will work.</p>}
              <div className="row">
                <button onClick={testSpeaking} disabled={!st.providerId || busy !== null}>{busy === "speak" ? "Working…" : "Test speaking"}</button>
                <button onClick={testListening} disabled={!st.providerId || busy !== null || !providerListenSupported()}>{busy === "listen" ? "Working…" : "Test listening"}</button>
              </div>
            </>
          )}
        </>
      )}

      <label className="field">Language you speak
        <input value={st.lang} onChange={(e) => update({ lang: e.target.value })} placeholder="en-US" aria-label="Recognition language" />
      </label>
      {note && <div className={note.kind === "ok" ? "banner ok" : "banner error"} role="status">{note.text}</div>}
      <p className="muted small">No echo cancellation between speakers and microphone: use headphones for hands-free talking, or tap Interrupt.</p>
    </section>
  );
}
