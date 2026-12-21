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
  | "provider.set"
  | "provider.kinds"
  | "provider.models"
  | "permission.respond"
  | "system.stats"
  | "browser.status"
  | "browser.run"
  | "desktop.apps"
  | "desktop.windows"
  | "desktop.act"
  | "capabilities.search"
  | "capabilities.install"
  | "capabilities.list"
  | "capabilities.remove"
  | "pairing.start"
  | "pairing.tunnel"
  | "pairing.devices"
  | "pairing.revoke"
  | "extensions.list"
  | "extensions.generate"
  | "extensions.rollback"
  | "extensions.remove"
  | "extensions.source"
  | "tools.list"
  | "memory.list"
  | "memory.forget"
  | "sessions.list"
  | "sessions.get"
  | "sessions.new"
  | "sessions.rename"
  | "sessions.delete"
  | "voice.status"
  | "voice.prepare"
  | "voice.audio"
  | "voice.flush"
  | "voice.speak"
  | "voice.stop"
  | "freefall.status"
  | "freefall.set"
  | "voice.config.get"
  | "voice.config.set";

export interface SessionInfo {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export type MessagePart =
  | { type: "text"; text: string }
  | { type: "tool"; callId: string; tool: string; args: unknown; status: string; message?: string };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  createdAt: number;
  parts: MessagePart[];
}

export type VoiceCoreStatus = { state: "missing"; downloadBytes: number } | { state: "downloading"; progress: number; item: string } | { state: "loading" } | { state: "ready" } | { state: "error"; error: string };

export type RiskLevel = "automatic" | "controlled" | "critical";

export interface PushEvent {
  type: string;
  [k: string]: unknown;
}

export interface PermissionAction {
  type: string;
  description: string;
  params: Record<string, unknown>;
}

export interface PermissionRequest {
  id: string;
  action: PermissionAction;
  risk: RiskLevel;
  actor: string;
}

export interface PermissionRespondParams {
  requestId: string;
  approved: boolean;
}

export interface SystemStats {
  cpu?: number;
  ram?: number;
  mem?: number;
}

export interface BrowserTab {
  id: string | number;
  url: string;
  title: string;
}

export interface BrowserStatus {
  connected: boolean;
  tabs: BrowserTab[];
  bridgeToken?: string;
  bridgePort?: number;
  extensionDir?: string | null;
}

export interface DesktopApp {
  name: string;
  path: string;
}

export interface DesktopWindow {
  handle: string | number;
  title: string;
  process: string;
}

export interface Candidate {
  id: string;
  name: string;
  description?: string;
  kind?: string;
  risk?: RiskLevel | { level?: string; score?: number; reasons?: string[] };
  source?: string;
  [k: string]: unknown;
}

export interface InstallResult {
  ok?: boolean;
  id?: string;
  message?: string;
  error?: string;
  [k: string]: unknown;
}

export interface PairingStart {
  qr: string;
  expiresAt: number;
}

export interface TunnelInfo {
  state: "off" | "starting" | "up" | "unavailable";
  url?: string;
  changed: boolean;
  error?: string;
}

export interface PairedDevice {
  id: string;
  name: string;
  pairedAt: number | string;
  lastSeen?: number | string | null;
}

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
  sessionId?: string;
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

export interface ProviderKindInfo {
  configured: boolean;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
}

export interface ProviderKindsInfo {
  active: ProviderKind | null;
  kinds: Record<ProviderKind, ProviderKindInfo>;
}

export interface ProviderSetParams {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ProviderModelsParams {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
}

const URL_DEFAULT = "ws://127.0.0.1:7777";

type Pending = { res: (v: unknown) => void; rej: (e: Error) => void; t: number };

export class JiniClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<(s: ConnStatus) => void>();
  private events = new Set<(e: PushEvent) => void>();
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

  onEvent(fn: (e: PushEvent) => void) {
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
      w = new WebSocket(`${this.url}${this.url.includes("?") ? "&" : "?"}token=${encodeURIComponent(this.token)}`);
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
      } else if (o.event && typeof o.event === "object") {
        const ev = o.event as Record<string, unknown>;
        if (typeof ev.type === "string") this.events.forEach((f) => f(ev as PushEvent));
      } else if (typeof o.event === "string") {
        const t = o.event;
        this.events.forEach((f) => f({ type: t, data: o.data }));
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

  handle(text: string, sessionId?: string) {
    return this.call<HandleResult>("handle", sessionId ? { text, sessionId } : { text }, 180000);
  }
  sessions() {
    return this.call<{ current: string; sessions: SessionInfo[] }>("sessions.list");
  }
  session(id: string) {
    return this.call<{ session: SessionInfo; messages: ChatMessage[] }>("sessions.get", { id });
  }
  newSession() {
    return this.call<SessionInfo>("sessions.new");
  }
  deleteSession(id: string) {
    return this.call<boolean>("sessions.delete", { id });
  }
  voiceStatus() {
    return this.call<VoiceCoreStatus>("voice.status");
  }
  voicePrepare() {
    return this.call<VoiceCoreStatus>("voice.prepare");
  }
  voiceAudio(client: string, pcm: string) {
    return this.call<boolean>("voice.audio", { client, pcm }, 30000);
  }
  voiceFlush(client: string) {
    return this.call<boolean>("voice.flush", { client }, 30000);
  }
  voiceSpeak(text: string) {
    return this.call<string>("voice.speak", { text });
  }
  voiceStop() {
    return this.call<boolean>("voice.stop");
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
  providerKinds() {
    return this.call<ProviderKindsInfo>("provider.kinds", undefined, 15000);
  }
  providerSet(p: ProviderSetParams) {
    return this.call<ProviderInfo | { ok: boolean }>("provider.set", { ...p }, 30000);
  }
  providerModels(p: ProviderModelsParams) {
    return this.call<string[]>("provider.models", { ...p }, 30000);
  }
  permissionRespond(p: PermissionRespondParams) {
    return this.call<{ ok?: boolean }>("permission.respond", { requestId: p.requestId, approved: p.approved }, 15000);
  }
  systemStats() {
    return this.call<SystemStats>("system.stats", undefined, 5000);
  }
  browserStatus() {
    return this.call<BrowserStatus>("browser.status", undefined, 10000);
  }
  desktopApps() {
    return this.call<DesktopApp[]>("desktop.apps", undefined, 20000);
  }
  desktopWindows() {
    return this.call<DesktopWindow[]>("desktop.windows", undefined, 20000);
  }
  desktopLaunch(a: DesktopApp) {
    return this.call<unknown>("desktop.act", { action: "launch", name: a.name, path: a.path }, 30000);
  }
  capSearch(query: string) {
    return this.call<Candidate[]>("capabilities.search", { query }, 60000);
  }
  capInstall(id: string) {
    return this.call<InstallResult>("capabilities.install", { id }, 180000);
  }
  capList() {
    return this.call<Candidate[]>("capabilities.list", undefined, 15000);
  }
  capRemove(id: string) {
    return this.call<{ ok?: boolean }>("capabilities.remove", { id }, 60000);
  }
  pairingStart() {
    return this.call<PairingStart>("pairing.start", undefined, 15000);
  }
  pairingTunnel() {
    return this.call<TunnelInfo>("pairing.tunnel", undefined, 10000);
  }
  pairingDevices() {
    return this.call<PairedDevice[]>("pairing.devices", undefined, 15000);
  }
  pairingRevoke(id: string) {
    return this.call<{ ok?: boolean }>("pairing.revoke", { id }, 15000);
  }
}

export const client = new JiniClient();

export const statusLabel: Record<ConnStatus, string> = {
  disconnected: "Offline",
  connecting: "Connecting",
  connected: "Connected",
  unauthorized: "Needs sign-in"
};
