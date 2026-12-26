export type ConnStatus = "disconnected" | "connecting" | "connected" | "unauthorized";

export type RpcMethod =
  | "handle"
  | "files.attach"
  | "files.detach"
  | "auth"
  | "turn.cancel"
  | "jobs.list"
  | "jobs.stop"
  | "jobs.tell"
  | "talk.state"
  | "approvals.say"
  | "setup.services" | "setup.use" | "reach.list" | "reach.get" | "reach.signIn" | "reach.addPlugin" | "connect.known" | "connect.run" | "connect.signIn" | "connect.key" | "activity.list" | "undo.list" | "undo.run" | "stop.everything" | "memory.forgetAll" | "memory.learned" | "memory.ways" | "approvals.style"
  | "turns.active"
  | "sessions.open"
  | "plugins.failures"
  | "automations.pause"
  | "automations.resume"
  | "automations.cancel"
  | "automations.run"
  | "link.open"
  | "profile.get"
  | "profile.set"
  | "commands.list"
  | "plugins.list"
  | "plugins.install"
  | "plugins.remove"
  | "plugins.setEnabled"
  | "mcp.list"
  | "mcp.add"
  | "mcp.remove"
  | "mcp.reconnect"
  | "permissions.rules"
  | "permissions.setRule"
  | "permissions.removeRule"
  | "routines.list"
  | "routines.run"
  | "routines.save"
  | "routines.remove"
  | "agent.engine.get"
  | "agent.engine.set"
  | "todos.get"
  | "goals.list"
  | "employees.list"
  | "employees.create"
  | "employees.update"
  | "employees.remove"
  | "runs.of"
  | "runs.running"
  | "coders.list"
  | "coders.check"
  | "coders.stop"
  | "plugins.setValues"
  | "automations.list"
  | "audit.list"
  | "mindmap"
  | "provider.get"
  | "provider.set"
  | "provider.kinds"
  | "provider.models"
  | "permission.respond"
  | "live.do"
  | "live.stop"
  | "system.stats"
  | "check.state"
  | "check.start"
  | "check.stop"
  | "check.report"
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
  | "look.get" | "look.set" | "agents.board" | "agents.give" | "agents.outside" | "coders.add" | "coders.remove"
  | "memory.change"
  | "memory.restore"
  | "memory.forget"
  | "memory.forgetOne"
  | "memory.setLearning"
  | "fabric.map"
  | "fabric.about"
  | "fabric.search"
  | "fabric.forget"
  | "fabric.setNote"
  | "search.get"
  | "search.set"
  | "news"
  | "workshop.keep"
  | "globe.data"
  | "globe.history"
  | "app.stay"
  | "active.list"
  | "active.do"
  | "globe.mine"
  | "ui.answer"
  | "globe.area"
  | "globe.photoTile"
  | "globe.cloudTile"
  | "globe.tile"
  | "globe.trip"
  | "globe.street"
  | "globe.photo"
  | "globe.forget"
  | "globe.point"
  | "globe.state"
  | "globe.toggle"
  | "globe.do"
  | "globe.shipKey"
  | "globe.windyKey"
  | "globe.flightKey"
  | "globe.picture"
  | "cards.list"
  | "cards.act"
  | "cards.shut"
  | "cards.data"
  | "cards.again"
  | "page.watch"
  | "page.hand"
  | "page.live"
  | "sessions.list"
  | "sessions.get"
  | "sessions.new"
  | "sessions.seen"
  | "channels.make"
  | "channels.change"
  | "channels.move"
  | "sessions.rename"
  | "sessions.delete"
  | "freefall.status"
  | "freefall.set"
  | "freefall.pointer"
  | "commands.running"
  | "commands.stop"
  | "voice.wake" | "voice.wait" | "shells.list" | "shells.open" | "shells.goOn" | "shells.past" | "shells.write" | "shells.size" | "shells.name" | "shells.close" | "trust.list" | "trust.add" | "trust.remove" | "workshop.list" | "workshop.get" | "workshop.file" | "workshop.bring" | "workshop.remove" | "workshop.back" | "workshop.at" | "workshop.seen" | "workshop.point" | "sculpt.status" | "sculpt.connect" | "sculpt.forget"
  | "voice.status" | "voice.connect" | "voice.here" | "voice.forgetKey" | "voice.choose" | "voice.voices" | "voice.install" | "voice.cancel" | "voice.warm" | "voice.style" | "voice.start" | "voice.stop" | "voice.commit" | "voice.playing" | "voice.say" | "voice.hush";

export interface SessionInfo {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  kind: "main" | "channel" | "chat";
  purpose?: string;
  folder?: string;
  /** Working, waiting for the user, or something new to read. */
  state?: "working" | "needs" | "new" | "";
  line?: string;
}

export type MessagePart =
  | { type: "text"; text: string }
  | { type: "file"; id: string; name: string; kind: "text" | "image" | "other"; size: number }
  | { type: "tool"; callId: string; tool: string; args: unknown; status: string; message?: string; startedAt?: number; ms?: number }
  | Aside;

/** What the model thought or said between two steps. */
export interface Aside {
  type: "aside";
  id: string;
  kind: "think" | "say";
  text: string;
  at: number;
  ms?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  createdAt: number;
  parts: MessagePart[];
}


export interface StepEvent {
  id: string;
  title: string;
  status: string;
  outcome?: string;
  error?: string;
  result?: string;
  action?: { params?: Record<string, unknown> };
  callId?: string;
  startedAt?: number;
  ms?: number;
}

export interface ActiveTurn {
  sessionId: string;
  goalId: string;
  text: string;
  reply: string;
  steps: StepEvent[];
  parts?: MessagePart[];
  startedAt: number;
}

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
  canRemember?: boolean;
  /** What "always allow" would cover, in words. */
  remember?: string;
}

export interface PermissionRespondParams {
  requestId: string;
  approved: boolean;
  always?: boolean;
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
const AUTH = "auth";
/** A turn can wait on approvals and long tools. The core has its own limits; Stop ends it early. */
const TURN_MS = 45 * 60000;

type Pending = { res: (v: unknown) => void; rej: (e: Error) => void; t: number };

export class JiniClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<(s: ConnStatus) => void>();
  private events = new Set<(e: PushEvent) => void>();
  private sounds = new Set<(d: ArrayBuffer) => void>();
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

  /** Jini's voice, as it is made. */
  onSound(fn: (d: ArrayBuffer) => void) {
    this.sounds.add(fn);
    return () => {
      this.sounds.delete(fn);
    };
  }
  /** What the microphone hears. Dropped rather than piled up when the line is slow. */
  sendSound(d: ArrayBuffer) {
    if (this.ws?.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 256000) this.ws.send(d);
  }

  private set(s: ConnStatus) {
    if (this.status === s) return;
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
    w.binaryType = "arraybuffer";
    // An open socket only means something is listening. Connected means the token was accepted.
    w.onopen = () => {
      this.pending.set(AUTH, {
        res: () => {
          this.retry = 0;
          this.set("connected");
        },
        rej: () => {},
        t: window.setTimeout(() => w.close(), 8000)
      });
      w.send(JSON.stringify({ id: AUTH, method: "auth", params: { token: this.token } }));
    };
    w.onmessage = (m) => {
      if (m.data instanceof ArrayBuffer) return this.sounds.forEach((f) => f(m.data as ArrayBuffer));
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
    w.onclose = (e) => {
      if (this.ws !== w) return;
      this.ws = null;
      this.failAll("disconnected");
      // A wrong token stays wrong. Trying it again only makes the screen flicker.
      if (e.code === 4401) return this.set("unauthorized");
      this.set("disconnected");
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
        rej(new Error("Jini's core is offline"));
        return;
      }
      const id = crypto.randomUUID();
      const t = window.setTimeout(() => {
        this.pending.delete(id);
        rej(new Error("That took too long, so I stopped waiting"));
      }, timeout);
      this.pending.set(id, { res: res as (v: unknown) => void, rej, t });
      const req: RpcRequest = { id, method, params, token: this.token };
      w.send(JSON.stringify(req));
    });
  }

  handle(text: string, sessionId?: string, files?: string[]) {
    return this.call<HandleResult>("handle", { text, ...(sessionId ? { sessionId } : {}), ...(files?.length ? { files } : {}) }, TURN_MS);
  }
  sessions() {
    return this.call<{ current: string; sessions: SessionInfo[] }>("sessions.list");
  }
  openSession(id: string) {
    return this.call<{ session: SessionInfo; messages: ChatMessage[]; foldedUpTo?: string }>("sessions.open", { id });
  }
  renameSession(id: string, title: string) {
    return this.call<boolean>("sessions.rename", { id, title });
  }
  cancelTurn(sessionId: string) {
    return this.call<boolean>("turn.cancel", { sessionId });
  }
  activeTurns() {
    return this.call<ActiveTurn[]>("turns.active");
  }
  session(id: string) {
    return this.call<{ session: SessionInfo; messages: ChatMessage[]; foldedUpTo?: string }>("sessions.get", { id });
  }
  newSession() {
    return this.call<SessionInfo>("sessions.new");
  }
  deleteSession(id: string) {
    return this.call<boolean>("sessions.delete", { id });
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
  async mindmap(goalId: string): Promise<MindMap | null> {
    type Edge = { from?: string; to?: string; source?: string; target?: string; label?: string };
    const m = await this.call<{ nodes: MindNode[]; edges: Edge[] } | null>("mindmap", { goalId });
    if (!m) return null;
    return { nodes: m.nodes, edges: m.edges.map((e) => ({ source: e.source ?? e.from ?? "", target: e.target ?? e.to ?? "", label: e.label })) };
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
    return this.call<{ ok?: boolean }>("permission.respond", { requestId: p.requestId, approved: p.approved, always: p.always }, 15000);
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
  unauthorized: "Wrong token"
};
