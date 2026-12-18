import { CoreClient, DEFAULT_CORE_URL } from "./client";

interface CoreConnection {
  url: string;
  token: string | null;
}

/**
 * Inside the desktop app, ask the Tauri shell where the engine is and which session token to use.
 * In a plain browser (vite dev server) fall back to the default local engine without a token.
 */
export async function resolveClient(): Promise<CoreClient> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const c = await invoke<CoreConnection>("core_connection");
      return new CoreClient(c.url, c.token);
    } catch (err) {
      console.error("Could not read engine connection from the app shell", err);
    }
  }
  return new CoreClient(DEFAULT_CORE_URL);
}
