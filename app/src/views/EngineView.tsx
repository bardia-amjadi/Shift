import type { Connection } from "../core/useEngine";
import type { EngineEvent, EngineVersion } from "../core/client";

interface Props {
  connection: Connection;
  version: EngineVersion | null;
  events: EngineEvent[];
}

export function EngineView({ connection, version, events }: Props) {
  return (
    <div className="stack">
      <section className="card">
        <h2>Engine</h2>
        {version ? (
          <dl>
            <dt>Version</dt>
            <dd>{version.version}</dd>
            <dt>API</dt>
            <dd>{version.apiVersion}</dd>
            <dt>Platform</dt>
            <dd>{version.os} · {version.architecture}</dd>
          </dl>
        ) : (
          <p className="muted">
            {connection === "offline"
              ? "Start the engine (see README) or reinstall Shift if this keeps happening."
              : "Waiting for the engine…"}
          </p>
        )}
      </section>

      <section className="card">
        <h2>Live events</h2>
        {events.length === 0 ? (
          <p className="muted">No events yet. The engine sends a heartbeat every 5 seconds.</p>
        ) : (
          <ul className="events">
            {events.map((e, i) => (
              <li key={`${e.timestamp}-${i}`}>
                <time>{new Date(e.timestamp).toLocaleTimeString()}</time>
                <code>{e.type}</code>
                {e.data !== undefined && <span className="muted">{JSON.stringify(e.data)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
