import { useCallback, useEffect, useState } from "react";
import type { CoreClient, GitHubStatus } from "../core/client";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function GitHubSettings({ client }: { client: CoreClient }) {
  const [status, setStatus] = useState<GitHubStatus | null>(null);
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await client.githubStatus()); setError(null); } catch (e) { setError(message(e)); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { setStatus(await client.setGithubToken(token.trim())); setToken(""); setError(null); }
    catch (err) { setError(message(err)); await load().catch(() => undefined); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    try { await client.clearGithubToken(); setStatus({ connected: false }); setError(null); } catch (e) { setError(message(e)); }
  }

  return (
    <section className="card">
      <h2>GitHub</h2>
      <p className="muted small">Lets Shift create repositories, push commits and open pull requests for you, always after you approve each action. Create a personal access token on GitHub with the <code>repo</code> scope and paste it here. It is stored encrypted on this computer and never shown again or sent to any AI model.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      {status?.connected ? (
        <div className="row">
          <span className="badge online">Connected</span>
          <span className="muted small">{status.login ? `as ${status.login}` : ""}</span>
          <span className="grow" />
          <button onClick={() => void disconnect()}>Disconnect</button>
        </div>
      ) : (
        <form onSubmit={save} className="gh-form">
          <label>Personal access token
            <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ghp_… or github_pat_…" />
          </label>
          <div className="row"><button className="primary" disabled={busy || token.trim().length < 20}>{busy ? "Checking…" : "Connect"}</button></div>
        </form>
      )}
    </section>
  );
}
