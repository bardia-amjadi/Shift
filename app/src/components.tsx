import type { ModelSelection } from "./core/useModelSelection";

/** Provider and model dropdowns plus the Local/Online badge. */
export function ModelPicker({ sel }: { sel: ModelSelection }) {
  const { usable, provider, providerId, setProviderId, model, setModel, models, modelsError } = sel;
  return (
    <>
      <select value={providerId} onChange={(e) => setProviderId(e.target.value)} aria-label="Provider">
        {usable.map((p) => (
          <option key={p.id} value={p.id}>{p.displayName}</option>
        ))}
      </select>
      <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model" disabled={models.length === 0}>
        {models.length === 0 && <option value="">{modelsError ? "Models unavailable" : "Loading models…"}</option>}
        {models.map((m) => (
          <option key={m.id} value={m.id}>{m.displayName}</option>
        ))}
      </select>
      {provider && (
        <span
          className={`badge ${provider.isLocal ? "local" : "online"}`}
          title={provider.isLocal ? "Runs on this computer or your network" : "Sends your messages to an online service"}
        >
          {provider.isLocal ? "Local" : "Online"}
        </span>
      )}
    </>
  );
}
