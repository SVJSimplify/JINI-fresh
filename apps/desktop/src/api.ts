export type ConnStatus = "disconnected" | "connecting" | "connected" | "unauthorized";

export type RpcMethod =
  | "handle"
  | "goals.list"
  | "employees.list"
  | "employees.create"
  | "automations.list"
  | "audit.list"
  | "mindmap"
  | "provider.get"
  | "provider.set";

export interface RpcRequest {
  id: string;
  method: RpcMethod;
  params?: Record<string, unknown>;
  token: string;
}

export interface RpcResponse<T = unknown> {
  id: string;
  result?: T;
  error?: string | { message: string; code?: string | number };
}

export interface HandleResult {
  reply?: string;
  text?: string;
  [k: string]: unknown;
}

export interface Goal {
  id: string;
  title: string;
  status?: string;
  progress?: number;
  [k: string]: unknown;
}

export interface Employee {
  id: string;
  name: string;
  role?: string;
  status?: string;
  [k: string]: unknown;
}

export interface Automation {
  id: string;
  name: string;
  trigger?: string;
  enabled?: boolean;
  lastRun?: string;
  [k: string]: unknown;
}

export interface AuditEntry {
  id: string;
  ts: number | string;
  actor?: string;
  action: string;
  detail?: string;
  [k: string]: unknown;
}

export interface MindNode {
  id: string;
  label: string;
  kind?: string;
}

export interface MindEdge {
  source: string;
  target: string;
  label?: string;
}

export interface MindMap {
  nodes: MindNode[];
  edges: MindEdge[];
}

export interface CreateEmployeeParams {
  name: string;
  role: string;
}

export type ProviderKind = "openai-compatible" | "anthropic";

export interface ProviderInfo {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
}

export interface ProviderSetParams {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
}

const URL_DEFAULT = "ws://127.0.0.1:7777";

type Pending = { res: (v: unknown) => void; rej: (e: Error) => void; t: number };

export class JiniClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<(s: ConnStatus) => void>();
  private events = new Set<(e: { event: string; data: unknown }) => void>();
  private retry = 0;
  private timer: number | null = null;
  private stopped = true;
  status: ConnStatus = "disconnected";
  token = "";
  url = URL_DEFAULT;

  onStatus(fn: (s: ConnStatus) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  onEvent(fn: (e: { event: string; data: unknown }) => void) {
    this.events.add(fn);
    return () => {
      this.events.delete(fn);
    };
  }

  private set(s: ConnStatus) {
    this.status = s;
    this.listeners.forEach((f) => f(s));
  }

  start(token: string, url = URL_DEFAULT) {
    this.stop();
    this.token = token;
    this.url = url;
    this.stopped = false;
    this.open();
  }

  stop() {
    this.stopped = true;
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = null;
    const w = this.ws;
    this.ws = null;
    if (w) {
      w.onclose = null;
      w.close();
    }
    this.failAll("connection closed");
    this.set("disconnected");
  }

  private failAll(msg: string) {
    this.pending.forEach((p) => {
      window.clearTimeout(p.t);
      p.rej(new Error(msg));
    });
    this.pending.clear();
  }

  private open() {
    if (this.stopped) return;
    this.set("connecting");
    let w: WebSocket;
    try {
      w = new WebSocket(this.url);
    } catch {
      this.schedule();
      return;
    }
    this.ws = w;
    w.onopen = () => {
      this.retry = 0;
      this.set("connected");
    };
    w.onmessage = (m) => {
      let d: unknown;
      try {
        d = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (!d || typeof d !== "object") return;
      const o = d as Record<string, unknown>;
      if (typeof o.id === "string" && this.pending.has(o.id)) {
        const p = this.pending.get(o.id)!;
        this.pending.delete(o.id);
        window.clearTimeout(p.t);
        if (o.error !== undefined) {
          const e = o.error;
          const msg = typeof e === "string" ? e : (e as { message?: string }).message ?? "error";
          if (/unauthor|token|forbidden/i.test(msg)) this.set("unauthorized");
          p.rej(new Error(msg));
        } else p.res(o.result);
      } else if (typeof o.event === "string") {
        this.events.forEach((f) => f({ event: o.event as string, data: o.data }));
      }
    };
    w.onclose = () => {
      this.ws = null;
      this.failAll("disconnected");
      if (this.status !== "unauthorized") this.set("disconnected");
      this.schedule();
    };
    w.onerror = () => {};
  }

  private schedule() {
    if (this.stopped) return;
    const d = Math.min(8000, 500 * 2 ** this.retry++);
    this.timer = window.setTimeout(() => this.open(), d);
  }

  call<T = unknown>(method: RpcMethod, params?: Record<string, unknown>, timeout = 60000): Promise<T> {
    return new Promise<T>((res, rej) => {
      const w = this.ws;
      if (!w || w.readyState !== WebSocket.OPEN) {
        rej(new Error("not connected"));
        return;
      }
      const id = crypto.randomUUID();
      const t = window.setTimeout(() => {
        this.pending.delete(id);
        rej(new Error("timeout"));
      }, timeout);
      this.pending.set(id, { res: res as (v: unknown) => void, rej, t });
      const req: RpcRequest = { id, method, params, token: this.token };
      w.send(JSON.stringify(req));
    });
  }

  handle(text: string) {
    return this.call<HandleResult>("handle", { text });
  }
  goals() {
    return this.call<Goal[]>("goals.list");
  }
  employees() {
    return this.call<Employee[]>("employees.list");
  }
  createEmployee(p: CreateEmployeeParams) {
    return this.call<Employee>("employees.create", { ...p });
  }
  automations() {
    return this.call<Automation[]>("automations.list");
  }
  audit() {
    return this.call<AuditEntry[]>("audit.list");
  }
  mindmap(goalId: string) {
    return this.call<MindMap>("mindmap", { goalId });
  }
  providerGet() {
    return this.call<ProviderInfo>("provider.get");
  }
  providerSet(p: ProviderSetParams) {
    return this.call<ProviderInfo | { ok: boolean }>("provider.set", { ...p });
  }
}

export const client = new JiniClient();

export const statusLabel: Record<ConnStatus, string> = {
  disconnected: "CORE OFFLINE",
  connecting: "LINKING",
  connected: "CORE ONLINE",
  unauthorized: "TOKEN REJECTED"
};
