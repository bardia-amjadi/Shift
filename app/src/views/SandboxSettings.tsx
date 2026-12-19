import { useCallback, useEffect, useState } from "react";
import type { CoreClient, SandboxStatus } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function SandboxSettings({ client }: { client: CoreClient }) {
  const [st, setSt] = useState<SandboxStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const s = await client.sandboxStatus(); setSt(s); setImage(s.settings.image ?? ""); setError(null); } catch (e) { setError(message(e)); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  async function change(p: Parameters<CoreClient["setSandbox"]>[0]) {
    setBusy(true);
    try { setSt(await client.setSandbox(p)); setError(null); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }

  return (
    <section className="card">
      <h2>Sandbox</h2>
      <p className="muted small">When on, commands and installs the assistant runs (and the Terminal) run in a Docker container that can see only the project folder. Nothing from your environment is passed in, privileges are dropped, and memory and CPU are limited. Packages are only ever installed in the sandbox, never on your computer.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      {st && (
        <>
          <div className="row">
            <span className={`badge ${st.dockerAvailable ? "online" : ""}`}>{st.dockerAvailable ? `Docker ${st.dockerVersion}` : "Docker not available"}</span>
            {!st.dockerAvailable && <span className="muted small">{st.problem} Install and start Docker Desktop or Docker Engine.</span>}
            <span className="grow" />
            <button onClick={() => void load()}>Check again</button>
          </div>
          <label className="check"><input type="checkbox" checked={st.settings.enabled} disabled={busy || (!st.dockerAvailable && !st.settings.enabled)} onChange={(e) => void change({ enabled: e.target.checked })} /> Run commands in the Docker sandbox</label>
          <label className="check"><input type="checkbox" checked={st.settings.network} disabled={busy} onChange={(e) => void change({ network: e.target.checked })} /> Allow network access inside the sandbox (needed to install packages and serve pages)</label>
          <form className="gh-form" onSubmit={(e) => { e.preventDefault(); void change(image.trim() ? { image: image.trim() } : { clearImage: true }); }}>
            <label>Docker image (optional)
              <input value={image} onChange={(e) => setImage(e.target.value)} placeholder={`Automatic, for this kind of project: ${st.defaultImage}`} spellCheck={false} />
            </label>
            <div className="row"><button disabled={busy}>Save image</button></div>
          </form>
          <p className="muted small">The first command pulls the image, which can take a few minutes. The sandbox limits what a command can reach, but the project folder itself is writable, so the assistant can still change your project files. Review its work as usual.</p>
        </>
      )}
    </section>
  );
}
