import { useCallback, useEffect, useState } from "react";
import type { CoreClient, EngineEvent, EngineVersion, ProviderKindInfo, ProviderStatus, ProvidersResponse } from "./client";
import { resolveClient } from "./connection";

export type Connection = "connecting" | "online" | "offline";

const MAX_EVENTS = 100;

export function useEngine() {
  const [client, setClient] = useState<CoreClient | null>(null);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [version, setVersion] = useState<EngineVersion | null>(null);
  const [events, setEvents] = useState<EngineEvent[]>([]);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    resolveClient().then((c) => {
      if (cancelled) return;
      setClient(c);
      unsubscribe = c.subscribe({
        onOpen: () => {
          setConnection("online");
          c.version().then(setVersion).catch(() => undefined);
        },
        onClose: () => setConnection((s) => (s === "online" ? "offline" : s)),
        onEvent: (e) => setEvents((prev) => [e, ...prev].slice(0, MAX_EVENTS)),
      });
      // If the engine isn't up after a few seconds, say so instead of spinning forever.
      timer = setTimeout(() => setConnection((s) => (s === "connecting" ? "offline" : s)), 4000);
    });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, []);

  return { client, connection, version, events };
}

/** Provider list + catalog of provider kinds, refreshed on demand and whenever the engine comes online. */
export function useProviders(client: CoreClient | null, online: boolean) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [kinds, setKinds] = useState<ProviderKindInfo[]>([]);
  const [storage, setStorage] = useState<ProvidersResponse["secretStorage"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    try {
      const [k, p] = await Promise.all([client.providerKinds(), client.providers()]);
      setKinds(k);
      setProviders(p.providers);
      setStorage(p.secretStorage);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);

  useEffect(() => {
    if (online) void refresh();
  }, [online, refresh]);

  return { providers, kinds, storage, error, refresh };
}
