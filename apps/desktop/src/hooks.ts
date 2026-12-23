import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useToast } from "@astryxdesign/core/Toast";
import { client, type ConnStatus, type PermissionRequest, type PushEvent } from "./api";

export function useCoreEvent(fn: (e: PushEvent) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => client.onEvent((e) => ref.current(e)), []);
}

export function useStatus(): ConnStatus {
  return useSyncExternalStore(
    (f) => client.onStatus(f),
    () => client.status
  );
}

export const useOnline = () => useStatus() === "connected";

/** Questions Jini is waiting on. The core sends open ones again after a reload or reconnect. */
export function usePermissionQueue(): { queue: PermissionRequest[]; drop: (id: string) => void } {
  const status = useStatus();
  const [q, setQ] = useState<PermissionRequest[]>([]);
  useCoreEvent((e) => {
    const r = e.request as PermissionRequest | undefined;
    if (!r || typeof r.id !== "string") return;
    if (e.type === "permission.requested" && r.action) setQ((x) => (x.some((y) => y.id === r.id) ? x : [...x, r]));
    else if (e.type === "permission.decided") setQ((x) => x.filter((y) => y.id !== r.id));
  });
  useEffect(() => {
    if (status === "disconnected") setQ([]);
  }, [status]);
  const drop = useCallback((id: string) => setQ((x) => x.filter((y) => y.id !== id)), []);
  return { queue: q, drop };
}

export interface Loaded<T> {
  data: T | null;
  err: string | null;
  loading: boolean;
  reload: () => void;
}

/** Changes that come with every message. Only the screens that show them ask for them. */
const NOISY = ["activity", "chats"];

/** Whether an event is news for a list of names. "changed:agents" stands for a change to the agents, "changed" for any but the noisy ones. */
export function isNews(e: PushEvent, on: string[]): boolean {
  if (e.type !== "changed") return on.includes(e.type);
  const topics = (e.topics as string[] | undefined) ?? [];
  return topics.some((t) => on.includes(`changed:${t}`) || (on.includes("changed") && !NOISY.includes(t)));
}

/**
 * Load from the core, and again when one of the named events comes. Without names it follows every change to what
 * Jini keeps, so no screen goes stale. Data on screen stays while it refreshes, so lists do not blink.
 */
export function useRpc<T>(fn: () => Promise<T>, deps: unknown[] = [], on: string[] = ["changed", "world.changed"]): Loaded<T> {
  const online = useOnline();
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);
  // News often comes in bursts. One look afterwards is enough.
  const soon = useRef(0);
  useCoreEvent((e) => {
    if (!isNews(e, on)) return;
    window.clearTimeout(soon.current);
    soon.current = window.setTimeout(reload, 250);
  });
  useEffect(() => () => window.clearTimeout(soon.current), []);
  useEffect(() => {
    if (!online) {
      setData(null);
      setErr(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    fn()
      .then(
        (d) => live && (setData(d), setErr(null)),
        (e: Error) => live && setErr(plain(e))
      )
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [online, n, ...deps]);
  return { data, err, loading, reload };
}

/** Core errors are written for logs. This is what the person reads. */
export function plain(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  if (/denied by user/i.test(m)) return "You said no, so nothing was changed";
  if (/blocked by your rule/i.test(m)) return "Your permission rules don't allow this";
  if (/approval timed out/i.test(m)) return "Nobody answered the question in time, so nothing was changed";
  if (/cloudflared not found|JINI_CLOUDFLARED/i.test(m)) return "The secure tunnel for phones is not part of this build. Install the full Windows app to pair a phone";
  if (/^disconnected$|connection closed/i.test(m)) return "The connection to Jini's core dropped";
  if (/invalid baseUrl/i.test(m)) return "That base URL is not valid. It should look like https://api.example.com/v1";
  const t = m.replace(/^[A-Z_]+: /, "").replace(/^permission denied: /i, "Not allowed: ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Run something the person asked for, and say how it went. */
export function useAct() {
  const toast = useToast();
  return useCallback(
    async (fn: () => Promise<unknown>, done?: string | (() => void)): Promise<boolean> => {
      try {
        await fn();
        if (typeof done === "string") toast({ body: done, uniqueID: done });
        else done?.();
        return true;
      } catch (e) {
        toast({ body: plain(e), type: "error", isAutoHide: true, autoHideDuration: 8000, uniqueID: plain(e) });
        return false;
      }
    },
    [toast]
  );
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

const TOKEN_KEY = "jini.token";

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

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (f) => {
      const q = window.matchMedia("(prefers-reduced-motion: reduce)");
      q.addEventListener("change", f);
      return () => q.removeEventListener("change", f);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
