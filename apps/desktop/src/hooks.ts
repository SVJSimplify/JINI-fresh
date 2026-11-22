import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { client, type ConnStatus, type PermissionRequest, type PushEvent } from "./api";
import { registry } from "./ext";

export function useCoreEvent(fn: (e: PushEvent) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => client.onEvent((e) => ref.current(e)), []);
}

export function usePermissionQueue(): { queue: PermissionRequest[]; drop: (id: string) => void } {
  const status = useStatus();
  const [q, setQ] = useState<PermissionRequest[]>([]);
  useCoreEvent((e) => {
    if ((e.type === "permission.requested" || e.type === "permission.request") && e.request && typeof e.request === "object") {
      const r = e.request as PermissionRequest;
      if (typeof r.id !== "string" || !r.action) return;
      setQ((x) => (x.some((y) => y.id === r.id) ? x : [...x, r]));
    } else if (e.type === "permission.decided" && e.request && typeof e.request === "object") {
      const id = (e.request as PermissionRequest).id;
      setQ((x) => x.filter((y) => y.id !== id));
    }
  });
  useEffect(() => {
    if (status === "disconnected") setQ([]);
  }, [status]);
  const drop = useCallback((id: string) => setQ((x) => x.filter((y) => y.id !== id)), []);
  return { queue: q, drop };
}

export interface Ambient {
  cpu: number | null;
  ram: number | null;
  active: number | null;
  total: number | null;
}

const BUSY = /active|busy|running|working|executing/i;

export function useAmbient(): Ambient {
  const status = useStatus();
  const [a, setA] = useState<Ambient>({ cpu: null, ram: null, active: null, total: null });
  const [n, setN] = useState(0);
  useCoreEvent((e) => {
    if (e.type === "employee.created" || e.type === "goal.updated" || e.type === "step.started" || e.type === "step.finished") setN((x) => x + 1);
  });
  useEffect(() => {
    if (status !== "connected") {
      setA({ cpu: null, ram: null, active: null, total: null });
      return;
    }
    let live = true;
    let statsOk = true;
    const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null);
    const poll = async () => {
      try {
        const emps = await client.employees();
        if (live)
          setA((p) => ({ ...p, active: emps.filter((x) => typeof x.status === "string" && BUSY.test(x.status)).length, total: emps.length }));
      } catch {
        if (live) setA((p) => ({ ...p, active: null, total: null }));
      }
      if (!statsOk) return;
      try {
        const s = await client.systemStats();
        if (live) setA((p) => ({ ...p, cpu: pct(s.cpu), ram: pct(s.ram ?? s.mem) }));
      } catch {
        statsOk = false;
        if (live) setA((p) => ({ ...p, cpu: null, ram: null }));
      }
    };
    void poll();
    const t = window.setInterval(() => void poll(), 8000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [status, n]);
  return a;
}

export function useClock(): Date {
  const [d, setD] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setD(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return d;
}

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
