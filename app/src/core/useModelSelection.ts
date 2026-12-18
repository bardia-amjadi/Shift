import { useEffect, useMemo, useRef, useState } from "react";
import type { CoreClient, ModelInfo, ProviderKindInfo, ProviderStatus } from "./client";

const PREF_KEY = "shift.chat.selection";

function loadSelection(): { providerId?: string; model?: string } {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** Provider + model choice shared by Chat and Tasks. Only providers that can be used right now are offered. */
export function useModelSelection(client: CoreClient | null, providers: ProviderStatus[], kinds: ProviderKindInfo[]) {
  const usable = useMemo(
    () =>
      providers.filter(
        (p) => p.enabled && (p.hasKey || !(kinds.find((k) => k.kind === p.kind)?.requiresApiKey ?? true)),
      ),
    [providers, kinds],
  );

  const saved = useRef(loadSelection());
  const [providerId, setProviderId] = useState<string>(saved.current.providerId ?? "");
  const [model, setModel] = useState<string>(saved.current.model ?? "");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const provider = usable.find((p) => p.id === providerId);

  useEffect(() => {
    if (usable.length > 0 && !usable.some((p) => p.id === providerId)) setProviderId(usable[0].id);
  }, [usable, providerId]);

  useEffect(() => {
    if (!provider || !client) return;
    const ctrl = new AbortController();
    setModels([]);
    setModelsError(null);
    client
      .models(provider.id, ctrl.signal)
      .then((list) => {
        setModels(list);
        setModel((cur) => (list.some((m) => m.id === cur) ? cur : (list[0]?.id ?? "")));
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setModelsError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [client, provider?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ providerId, model }));
    } catch {
      /* storage unavailable */
    }
  }, [providerId, model]);

  return { usable, provider, providerId, setProviderId, model, setModel, models, modelsError };
}

export type ModelSelection = ReturnType<typeof useModelSelection>;
