import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { client, type ConnStatus } from "./api";
import { registry } from "./ext";

export function useStatus(): ConnStatus {
  return useSyncExternalStore(
    (f) => client.onStatus(f),
    () => client.status
  );
}

export function useExtensions() {
  return useSyncExternalStore(registry.subscribe, registry.list);
}

export interface Loaded<T> {
  data: T | null;
  err: string | null;
  loading: boolean;
  reload: () => void;
}

export function useRpc<T>(fn: () => Promise<T>, deps: unknown[] = []): Loaded<T> {
  const status = useStatus();
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    if (status !== "connected") {
      setData(null);
      setErr(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    fn()
      .then((d) => {
        if (live) {
          setData(d);
          setErr(null);
        }
      })
      .catch((e: Error) => {
        if (live) {
          setData(null);
          setErr(e.message);
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [status, n, ...deps]);
  return { data, err, loading, reload };
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function loadCoreToken(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const t = await invoke<string | null>("core_token");
    return t && t.length ? t : null;
  } catch {
    return null;
  }
}

export const TOKEN_KEY = "jini.token";

export function storedToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveToken(t: string) {
  try {
    localStorage.setItem(TOKEN_KEY, t);
  } catch {}
}
