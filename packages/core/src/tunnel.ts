import { spawn, type ChildProcess } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Store } from './store.js';

const MAX_FRAME = 262144;
const RATE_WINDOW_MS = 10000;
const RATE_MAX = 300;
const MAX_ROOMS = 256;
const SIG = /^[A-Za-z0-9_-]{43}$/;
const DATA = /^d:\d{1,15}:[A-Za-z0-9_-]+$/;
const CTRL = /^\{"t":"(hello|welcome|reject)"/;
const ROOM = /^\/room\/([0-9a-f]{32})$/;
const URL_RE = /https:\/\/([a-z0-9][a-z0-9-]*)\.trycloudflare\.com/gi;
const LAST_URL_KEY = 'pairing.tunnelUrl';
const CHANGED_KEY = 'pairing.tunnelChanged';

const CLOSE_BAD_FRAME = 4001;
const CLOSE_TOO_BIG = 4002;
const CLOSE_REVOKED = 4003;
const CLOSE_FORBIDDEN = 4403;
const CLOSE_NO_ROOM = 4404;
const CLOSE_RATE = 4408;
const CLOSE_REPLACED = 4009;
const CLOSE_GONE = 4410;

type Role = 'desktop' | 'phone';

interface Room {
  sigs: Partial<Record<Role, string>>;
  socks: Partial<Record<Role, WebSocket>>;
  dead: boolean;
}

interface Rate {
  start: number;
  count: number;
}

const other = (r: Role): Role => (r === 'desktop' ? 'phone' : 'desktop');

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function proxied(req: IncomingMessage): boolean {
  const h = req.headers;
  return h['cf-ray'] !== undefined || h['cf-connecting-ip'] !== undefined || h['x-forwarded-for'] !== undefined || h['cf-visitor'] !== undefined;
}

export class LocalRelay {
  private wss?: WebSocketServer;
  private readonly rooms = new Map<string, Room>();
  private readonly rates = new WeakMap<WebSocket, Rate>();
  port = 0;

  constructor(
    private readonly wantedPort: number,
    private readonly host = '127.0.0.1'
  ) {}

  async listen(): Promise<void> {
    if (this.wss) return;
    // SECURITY: the relay binds loopback only; only this port is ever exposed through the tunnel, never the control port.
    const wss = new WebSocketServer({ host: this.host, port: this.wantedPort, maxPayload: MAX_FRAME + 1024 });
    await new Promise<void>((res, rej) => {
      wss.once('listening', res);
      wss.once('error', rej);
    });
    this.wss = wss;
    const a = wss.address();
    this.port = typeof a === 'object' && a ? a.port : this.wantedPort;
    wss.on('connection', (ws, req) => this.accept(ws, req));
    wss.on('error', () => undefined);
  }

  get url(): string {
    return `ws://${this.host}:${this.port}`;
  }

  private live(r: Room, role: Role): WebSocket | undefined {
    const s = r.socks[role];
    return s && s.readyState === s.OPEN ? s : undefined;
  }

  private accept(ws: WebSocket, req: IncomingMessage): void {
    ws.on('error', () => undefined);
    const u = new URL(req.url ?? '/', 'http://localhost');
    const m = ROOM.exec(u.pathname);
    const role = u.searchParams.get('role');
    const sig = u.searchParams.get('sig') ?? '';
    if (!m || (role !== 'desktop' && role !== 'phone') || !SIG.test(sig)) {
      ws.close(1008, 'bad request');
      return;
    }
    const id = m[1] as string;
    let r = this.rooms.get(id);
    if (role === 'desktop') {
      // SECURITY: the desktop role may only be claimed from the local machine, never through the tunnel.
      if (proxied(req)) {
        ws.close(CLOSE_FORBIDDEN, 'forbidden');
        return;
      }
      if (!r) {
        if (this.rooms.size >= MAX_ROOMS) {
          ws.close(CLOSE_FORBIDDEN, 'too many rooms');
          return;
        }
        r = { sigs: {}, socks: {}, dead: false };
        this.rooms.set(id, r);
      }
    } else if (!r || r.sigs.desktop === undefined) {
      ws.close(CLOSE_NO_ROOM, 'no such room');
      return;
    }
    if (r.dead) {
      ws.close(CLOSE_GONE, 'gone');
      return;
    }
    // SECURITY: the first connection per role pins its signature; later connections must present the same one.
    const known = r.sigs[role];
    if (known === undefined) r.sigs[role] = sig;
    else if (!safeEqual(known, sig)) {
      ws.close(CLOSE_FORBIDDEN, 'forbidden');
      return;
    }
    const old = r.socks[role];
    if (old && old !== ws) {
      try {
        old.close(CLOSE_REPLACED, 'replaced');
      } catch {
        void 0;
      }
    }
    r.socks[role] = ws;
    this.rates.set(ws, { start: Date.now(), count: 0 });
    const peerNow = this.live(r, other(role));
    this.send(ws, JSON.stringify({ t: 'peer', online: peerNow !== undefined }));
    if (peerNow) this.send(peerNow, JSON.stringify({ t: 'peer', online: true }));
    const room = r;
    ws.on('message', (data, isBinary) => this.onMessage(room, role, ws, data, isBinary));
    ws.on('close', (code) => this.onClose(id, room, role, ws, code));
  }

  private send(ws: WebSocket, text: string): void {
    try {
      if (ws.readyState === ws.OPEN) ws.send(text);
    } catch {
      try {
        ws.close(1011, 'send failed');
      } catch {
        void 0;
      }
    }
  }

  private onMessage(r: Room, role: Role, ws: WebSocket, data: unknown, isBinary: boolean): void {
    if (isBinary) {
      ws.close(CLOSE_BAD_FRAME, 'text only');
      return;
    }
    const text = Array.isArray(data) ? Buffer.concat(data as Buffer[]).toString('utf8') : Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data as ArrayBuffer).toString('utf8');
    if (text === 'ping') {
      this.send(ws, 'pong');
      return;
    }
    if (text.length > MAX_FRAME) {
      ws.close(CLOSE_TOO_BIG, 'frame too large');
      return;
    }
    const now = Date.now();
    const rate = this.rates.get(ws) ?? { start: now, count: 0 };
    if (now - rate.start > RATE_WINDOW_MS) {
      rate.start = now;
      rate.count = 0;
    }
    rate.count += 1;
    this.rates.set(ws, rate);
    if (rate.count > RATE_MAX) {
      ws.close(CLOSE_RATE, 'rate limit');
      return;
    }
    if (!DATA.test(text) && !CTRL.test(text)) return;
    const peer = this.live(r, other(role));
    if (peer) this.send(peer, text);
  }

  private onClose(id: string, r: Room, role: Role, ws: WebSocket, code: number): void {
    if (r.socks[role] !== ws) return;
    delete r.socks[role];
    if (role === 'desktop' && code === CLOSE_REVOKED) {
      r.dead = true;
      const p = r.socks.phone;
      if (p) {
        try {
          p.close(CLOSE_REVOKED, 'revoked');
        } catch {
          void 0;
        }
      }
      return;
    }
    const peer = this.live(r, other(role));
    if (peer) this.send(peer, JSON.stringify({ t: 'peer', online: false }));
    if (!r.socks.desktop && !r.socks.phone && !r.dead) this.rooms.delete(id);
  }

  async close(): Promise<void> {
    const wss = this.wss;
    this.wss = undefined;
    if (!wss) return;
    for (const c of wss.clients) c.terminate();
    await new Promise<void>((res) => wss.close(() => res()));
    this.rooms.clear();
  }
}

export type TunnelState = 'off' | 'starting' | 'up' | 'unavailable';

export interface TunnelStatus {
  state: TunnelState;
  url?: string;
  changed: boolean;
  error?: string;
}

export interface TunnelLike {
  /** Correct only once the relay is listening. */
  readonly localUrl: string;
  start(): Promise<void>;
  ready(): Promise<string>;
}

export type TunnelSpawn = (command: string, args: string[]) => Pick<ChildProcess, 'stdout' | 'stderr' | 'on' | 'kill'>;

export interface TunnelOptions {
  store: Store;
  port: number;
  cloudflared?: string;
  spawn?: TunnelSpawn;
  hasDevices?: () => boolean;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  readyTimeoutMs?: number;
  exists?: (p: string) => boolean;
}

export class Tunnel implements TunnelLike {
  private readonly relay: LocalRelay;
  private readonly spawnFn: TunnelSpawn;
  private readonly exists: (p: string) => boolean;
  private readonly base: number;
  private readonly max: number;
  private readonly readyMs: number;
  private proc?: Pick<ChildProcess, 'stdout' | 'stderr' | 'on' | 'kill'>;
  private timer?: ReturnType<typeof setTimeout>;
  private attempt = 0;
  private started = false;
  private closed = false;
  private st: TunnelStatus;
  private readonly listeners = new Set<(s: TunnelStatus) => void>();
  private starting?: Promise<void>;

  constructor(private readonly o: TunnelOptions) {
    this.relay = new LocalRelay(o.port);
    this.spawnFn = o.spawn ?? ((c, a) => spawn(c, a, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
    this.exists = o.exists ?? existsSync;
    this.base = o.backoffBaseMs ?? 1000;
    this.max = o.backoffMaxMs ?? 30000;
    this.readyMs = o.readyTimeoutMs ?? 45000;
    this.st = { state: 'off', changed: o.store.getSetting<boolean>(CHANGED_KEY) === true };
  }

  get localUrl(): string {
    return this.relay.url;
  }

  status(): TunnelStatus {
    return { ...this.st };
  }

  onStatus(cb: (s: TunnelStatus) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(p: Partial<TunnelStatus>): void {
    this.st = { ...this.st, ...p };
    for (const l of this.listeners) {
      try {
        l(this.status());
      } catch {
        continue;
      }
    }
  }

  clearChanged(): void {
    if (!this.st.changed) return;
    this.o.store.setSetting(CHANGED_KEY, false);
    this.set({ changed: false });
  }

  start(): Promise<void> {
    if (this.starting) return this.starting;
    this.starting = this.doStart().catch((e: unknown) => {
      this.starting = undefined;
      throw e;
    });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    if (this.closed) throw new Error('tunnel closed');
    await this.relay.listen();
    if (this.started) return;
    this.started = true;
    this.launch();
  }

  private launch(): void {
    if (this.closed) return;
    const bin = this.o.cloudflared;
    if (!bin || !this.exists(bin)) {
      this.set({ state: 'unavailable', url: undefined, error: 'cloudflared not found (set JINI_CLOUDFLARED)' });
      return;
    }
    this.set({ state: 'starting', url: undefined, error: undefined });
    let p: Pick<ChildProcess, 'stdout' | 'stderr' | 'on' | 'kill'>;
    try {
      p = this.spawnFn(bin, ['tunnel', '--url', `http://127.0.0.1:${this.relay.port}`, '--no-autoupdate']);
    } catch (e) {
      this.set({ state: 'unavailable', error: (e as Error).message });
      this.restart();
      return;
    }
    this.proc = p;
    let buf = '';
    let gone = false;
    const feed = (d: Buffer | string): void => {
      if (this.proc !== p || this.st.state === 'up') return;
      buf = (buf + d.toString()).slice(-4096);
      for (const m of buf.matchAll(URL_RE)) {
        const host = m[1]!.toLowerCase();
        if (host === 'api') continue;
        this.up(`wss://${host}.trycloudflare.com`);
        return;
      }
    };
    p.stdout?.on('data', feed);
    p.stderr?.on('data', feed);
    const end = (msg?: string): void => {
      if (gone) return;
      gone = true;
      if (this.proc !== p) return;
      this.proc = undefined;
      if (this.closed) return;
      this.set({ state: 'unavailable', url: undefined, error: msg ?? 'cloudflared exited' });
      this.restart();
    };
    p.on('error', (e: Error) => end(e.message));
    p.on('exit', () => end());
  }

  private up(url: string): void {
    const last = this.o.store.getSetting<string>(LAST_URL_KEY);
    let changed = this.st.changed;
    if (last !== url) {
      this.o.store.setSetting(LAST_URL_KEY, url);
      if (last && (this.o.hasDevices?.() ?? false)) {
        changed = true;
        this.o.store.setSetting(CHANGED_KEY, true);
      }
    }
    this.attempt = 0;
    this.set({ state: 'up', url, changed, error: undefined });
  }

  private restart(): void {
    if (this.closed) return;
    const delay = Math.min(this.max, this.base * 2 ** Math.min(this.attempt, 16));
    this.attempt += 1;
    this.timer = setTimeout(() => this.launch(), delay);
    this.timer.unref?.();
  }

  ready(): Promise<string> {
    if (this.st.state === 'up' && this.st.url) return Promise.resolve(this.st.url);
    if (this.st.state === 'unavailable' && this.attempt === 0) return Promise.reject(new Error(this.st.error ?? 'tunnel unavailable'));
    return new Promise<string>((resolve, reject) => {
      const done = (fn: () => void): void => {
        clearTimeout(t);
        off();
        fn();
      };
      const t = setTimeout(() => done(() => reject(new Error(this.st.error ?? 'timed out waiting for the Cloudflare tunnel'))), this.readyMs);
      t.unref?.();
      const off = this.onStatus((s) => {
        if (s.state === 'up' && s.url) {
          const u = s.url;
          done(() => resolve(u));
        } else if (s.state === 'unavailable' && /not found/.test(s.error ?? '')) done(() => reject(new Error(s.error)));
      });
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    const p = this.proc;
    this.proc = undefined;
    try {
      p?.kill();
    } catch {
      void 0;
    }
    this.set({ state: 'off', url: undefined });
    await this.relay.close();
  }
}
