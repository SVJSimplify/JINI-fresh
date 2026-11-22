import { useSyncExternalStore } from "react";
import { client, type RpcMethod } from "./api";

export interface ExtensionManifest {
  id: string;
  title: string;
  icon: string;
  entry: string;
}

const KEY = "jini.extensions";

export const ALLOWED_METHODS = ["goals.list", "employees.list", "automations.list", "audit.list", "mindmap"] as const;

export function validManifest(v: unknown): v is ExtensionManifest {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    ["id", "title", "icon", "entry"].every((k) => typeof o[k] === "string" && (o[k] as string).length > 0) &&
    /^[a-z0-9._-]+$/i.test(o.id as string)
  );
}

export class ExtensionRegistry {
  private items = new Map<string, ExtensionManifest>();
  private subs = new Set<() => void>();
  private snap: ExtensionManifest[] = [];

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) (JSON.parse(raw) as unknown[]).filter(validManifest).forEach((m) => this.items.set(m.id, m));
    } catch {}
    this.snap = [...this.items.values()];
  }

  list = () => this.snap;

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };

  private commit() {
    this.snap = [...this.items.values()];
    try {
      localStorage.setItem(KEY, JSON.stringify(this.snap));
    } catch {}
    this.subs.forEach((f) => f());
  }

  registerJson(json: string): ExtensionManifest {
    const v = JSON.parse(json) as unknown;
    if (!validManifest(v)) throw new Error("manifest needs id,title,icon,entry");
    this.items.set(v.id, v);
    this.commit();
    return v;
  }

  remove(id: string) {
    this.items.delete(id);
    this.commit();
  }
}

export const registry = new ExtensionRegistry();

export interface RemoteExtension {
  id: string;
  title: string;
  icon: string;
  version: number;
  createdAt: number;
  description: string;
}

export const SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

export function injectCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length);
  const root = /<html[^>]*>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + `<head>${meta}</head>` + html.slice(root.index + root[0].length);
  return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
}

export function isAllowedMethod(m: unknown): m is (typeof ALLOWED_METHODS)[number] {
  return typeof m === "string" && (ALLOWED_METHODS as readonly string[]).includes(m);
}

export type BridgeCall = (method: (typeof ALLOWED_METHODS)[number], params?: Record<string, unknown>) => Promise<unknown>;

export function attachBridge(
  getWindow: () => Window | null | undefined,
  call: BridgeCall = (m, p) => client.call(m, p)
): () => void {
  const h = async (e: MessageEvent) => {
    const w = getWindow();
    if (!w || e.source !== w) return;
    const d = e.data as { type?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;
    if (!d || typeof d !== "object" || (d.type !== "jini.call" && d.type !== "jini.request")) return;
    const reply = (p: Record<string, unknown>) => w.postMessage({ type: "jini.response", id: d.id, ...p }, "*");
    // SECURITY: extension messages are untrusted; only the read-only allowlist is ever forwarded to the core.
    if (!isAllowedMethod(d.method)) {
      reply({ error: "method not allowed" });
      return;
    }
    const params = d.params && typeof d.params === "object" && !Array.isArray(d.params) ? (d.params as Record<string, unknown>) : undefined;
    try {
      reply({ result: await call(d.method, params) });
    } catch (x) {
      reply({ error: (x as Error).message });
    }
  };
  window.addEventListener("message", h);
  return () => window.removeEventListener("message", h);
}

const rpc = <T>(method: RpcMethod, params?: Record<string, unknown>) => client.call<T>(method, params);

export interface RemoteState {
  list: RemoteExtension[];
  err: string;
  busy: boolean;
}

export class RemoteExtensions {
  private state: RemoteState = { list: [], err: "", busy: false };
  private subs = new Set<() => void>();

  snapshot = () => this.state;

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };

  private set(p: Partial<RemoteState>) {
    this.state = { ...this.state, ...p };
    this.subs.forEach((f) => f());
  }

  async refresh(): Promise<void> {
    try {
      const r = await rpc<RemoteExtension[]>("extensions.list");
      this.set({ list: Array.isArray(r) ? r : [], err: "" });
    } catch (e) {
      this.set({ err: (e as Error).message });
    }
  }

  private async act<T>(fn: () => Promise<T>): Promise<T | undefined> {
    this.set({ busy: true, err: "" });
    let out: T | undefined;
    let err = "";
    try {
      out = await fn();
    } catch (e) {
      err = (e as Error).message;
    }
    await this.refresh();
    this.set({ busy: false, ...(err ? { err } : {}) });
    return out;
  }

  generate = (prompt: string) => this.act(() => rpc<RemoteExtension>("extensions.generate", { prompt }));
  rollback = (id: string) => this.act(() => rpc<RemoteExtension>("extensions.rollback", { id }));
  remove = (id: string) => this.act(() => rpc<unknown>("extensions.remove", { id }));
  source = (id: string) => rpc<{ html: string }>("extensions.source", { id });
}

export const remoteExtensions = new RemoteExtensions();

export function useRemoteExtensions(): RemoteState {
  return useSyncExternalStore(remoteExtensions.subscribe, remoteExtensions.snapshot);
}
