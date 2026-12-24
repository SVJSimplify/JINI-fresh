import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual
} from 'node:crypto';
import { WebSocket } from 'ws';
import type { PermissionBroker } from './permissions.js';
import type { Store } from './store.js';
import type { TunnelLike } from './tunnel.js';

export const MAX_FRAME = 262144;

const SESSION_INFO = 'jini-relay-v1';
const AUTH_INFO = 'jini-relay-auth-v1';
const PAIR_TAG = 'jini-pair-v1';
const TAG_LEN = 16;
const DATA_RE = /^d:(\d{1,15}):([A-Za-z0-9_-]+)$/;
const FATAL_CLOSE = new Set([400, 403, 410, 4003]);
const IDENTITY_KEY = 'pairing.identity';
const DEVICES_KEY = 'pairing.devices';
const RELAY_SETTING = 'pairing.relayUrl';

export const b64u = (b: Uint8Array): string => Buffer.from(b).toString('base64url');

export function unb64u(s: string, len?: number): Buffer | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const b = Buffer.from(s, 'base64url');
  if (len !== undefined && b.length !== len) return null;
  return b;
}

const eq = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(a, b);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface KeyPair {
  priv: Buffer;
  pub: Buffer;
}

export function generateKeyPair(): KeyPair {
  const j = generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' });
  const priv = j.d ? unb64u(j.d, 32) : null;
  const pub = j.x ? unb64u(j.x, 32) : null;
  if (!priv || !pub) throw new Error('x25519 key generation failed');
  return { priv, pub };
}

export function sharedSecret(own: KeyPair, peerPub: Uint8Array): Buffer {
  const privateKey = createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', d: b64u(own.priv), x: b64u(own.pub) }, format: 'jwk' });
  const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64u(peerPub) }, format: 'jwk' });
  return diffieHellman({ privateKey, publicKey });
}

export interface DirectionalKeys {
  p2d: Buffer;
  d2p: Buffer;
}

export function deriveKeys(shared: Uint8Array, phoneNonce: Uint8Array, desktopNonce: Uint8Array): DirectionalKeys {
  const okm = Buffer.from(hkdfSync('sha256', shared, Buffer.concat([phoneNonce, desktopNonce]), SESSION_INFO, 64));
  return { p2d: okm.subarray(0, 32), d2p: okm.subarray(32, 64) };
}

export type Dir = 'p' | 'd';

function nonceFor(counter: number): Buffer {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(BigInt(counter), 4);
  return n;
}

const aadFor = (room: string, dir: Dir): Buffer => Buffer.from(`jini1|${room}|${dir}`, 'utf8');

export function sealFrame(key: Uint8Array, room: string, dir: Dir, counter: number, plaintext: string): string {
  const c = createCipheriv('aes-256-gcm', key, nonceFor(counter));
  c.setAAD(aadFor(room, dir));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final(), c.getAuthTag()]);
  return `d:${counter}:${b64u(ct)}`;
}

export function openFrame(key: Uint8Array, room: string, dir: Dir, frame: string): { counter: number; plaintext: string } | null {
  const m = DATA_RE.exec(frame);
  if (!m) return null;
  const counter = Number(m[1]);
  if (!Number.isSafeInteger(counter)) return null;
  const buf = unb64u(m[2] as string);
  if (!buf || buf.length < TAG_LEN) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key, nonceFor(counter));
    d.setAAD(aadFor(room, dir));
    d.setAuthTag(buf.subarray(buf.length - TAG_LEN));
    const pt = Buffer.concat([d.update(buf.subarray(0, buf.length - TAG_LEN)), d.final()]);
    return { counter, plaintext: pt.toString('utf8') };
  } catch {
    return null;
  }
}

export function pairMac(code: string, room: string, phonePub: Uint8Array, phoneNonce: Uint8Array, desktopPub: Uint8Array): Buffer {
  return createHmac('sha256', Buffer.from(code, 'utf8'))
    .update(`${PAIR_TAG}|${room}|${b64u(phonePub)}|${b64u(phoneNonce)}|${b64u(desktopPub)}`)
    .digest();
}

export function relayAuthKey(code: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(code, 'utf8'), Buffer.alloc(32), AUTH_INFO, 32));
}

export function relaySig(authKey: Uint8Array, room: string, role: 'desktop' | 'phone'): string {
  return b64u(createHmac('sha256', authKey).update(`${room}|${role}`).digest());
}

export interface QrPayload {
  v: 1;
  relay: string;
  room: string;
  pub: string;
  code: string;
}

export function decodeQr(qr: string): QrPayload {
  const raw = unb64u(qr.trim());
  if (!raw) throw new Error('invalid pairing payload');
  let o: unknown;
  try {
    o = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new Error('invalid pairing payload');
  }
  if (!isObj(o) || o.v !== 1 || typeof o.relay !== 'string' || typeof o.room !== 'string' || typeof o.pub !== 'string' || typeof o.code !== 'string') {
    throw new Error('invalid pairing payload');
  }
  if (!/^[0-9a-f]{32}$/.test(o.room) || !unb64u(o.pub, 32)) throw new Error('invalid pairing payload');
  return { v: 1, relay: o.relay, room: o.room, pub: o.pub, code: o.code };
}

export function normalizeRelayUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('relay URL is not a valid URL');
  }
  if (u.protocol === 'https:') u.protocol = 'wss:';
  else if (u.protocol === 'http:') u.protocol = 'ws:';
  if (u.protocol !== 'wss:' && u.protocol !== 'ws:') throw new Error('relay URL must be wss://');
  // SECURITY: plaintext ws:// is only accepted for loopback development relays.
  if (u.protocol === 'ws:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Error('relay URL must use wss:// (ws:// only allowed on loopback)');
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

export interface RelaySocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((data: string) => void) | null;
  onclose: ((code: number, reason: string) => void) | null;
  onerror: ((err: Error) => void) | null;
}

class WsRelaySocket implements RelaySocket {
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: ((code: number, reason: string) => void) | null = null;
  onerror: ((err: Error) => void) | null = null;
  private done = false;
  private readonly ws: WebSocket;

  constructor(url: string) {
    this.ws = new WebSocket(url, { maxPayload: MAX_FRAME + 1024, handshakeTimeout: 10000 });
    this.ws.on('open', () => this.onopen?.());
    this.ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const text = Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8');
      this.onmessage?.(text);
    });
    this.ws.on('close', (code, reason) => this.finish(code, reason.toString('utf8')));
    this.ws.on('error', (e) => this.onerror?.(e));
    this.ws.on('unexpected-response', (req, res) => {
      res.resume();
      req.destroy();
      this.finish(res.statusCode ?? 1006, 'http error');
    });
  }

  private finish(code: number, reason: string): void {
    if (this.done) return;
    this.done = true;
    this.onclose?.(code, reason);
  }

  send(data: string): void {
    this.ws.send(data);
  }

  close(code?: number, reason?: string): void {
    this.ws.close(code, reason);
  }
}

export type RpcHandler = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export interface PairedDevice {
  id: string;
  name: string;
  pairedAt: number;
  lastSeen: number;
}

interface DeviceRecord extends PairedDevice {
  room: string;
  relay: string;
  pub: string;
  auth: string;
}

export type PairingEvent = { type: 'device.paired'; device: PairedDevice } | { type: 'device.revoked'; id: string };

export interface PairingOptions {
  store: Store;
  broker: PermissionBroker;
  handler: RpcHandler;
  env?: NodeJS.ProcessEnv;
  connect?: (url: string) => RelaySocket;
  tunnel?: TunnelLike;
  now?: () => number;
  pairTtlMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  pingMs?: number;
}

interface Pending {
  room: string;
  code: string;
  expiresAt: number;
  failures: number;
  timer: ReturnType<typeof setTimeout>;
}

class Session {
  sendCtr = 0;
  recvCtr = -1;
  inflight = 0;
  constructor(
    readonly sendKey: Buffer,
    readonly recvKey: Buffer
  ) {}
}

interface Conn {
  room: string;
  relay: string;
  auth: Buffer;
  attempt: number;
  closed: boolean;
  sock?: RelaySocket;
  session?: Session;
  timer?: ReturnType<typeof setTimeout>;
  ping?: ReturnType<typeof setInterval>;
  lastTouch: number;
}

const MAX_PENDING = 3;
const MAX_INFLIGHT = 16;

function validRecord(v: unknown): v is DeviceRecord {
  return (
    isObj(v) &&
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    typeof v.pairedAt === 'number' &&
    typeof v.lastSeen === 'number' &&
    typeof v.room === 'string' &&
    typeof v.relay === 'string' &&
    typeof v.pub === 'string' &&
    unb64u(v.pub, 32) !== null &&
    typeof v.auth === 'string' &&
    unb64u(v.auth, 32) !== null
  );
}

export class Pairing {
  private readonly store: Store;
  private readonly broker: PermissionBroker;
  private readonly handler: RpcHandler;
  private readonly env: NodeJS.ProcessEnv;
  private readonly factory: (url: string) => RelaySocket;
  private readonly now: () => number;
  private readonly ttl: number;
  private readonly base: number;
  private readonly max: number;
  private readonly pingMs: number;
  private identity: KeyPair;
  private devs: DeviceRecord[] = [];
  private readonly conns = new Map<string, Conn>();
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Set<(e: PairingEvent) => void>();
  private readonly tunnel?: TunnelLike;

  constructor(o: PairingOptions) {
    this.tunnel = o.tunnel;
    this.store = o.store;
    this.broker = o.broker;
    this.handler = o.handler;
    this.env = o.env ?? process.env;
    this.factory = o.connect ?? ((url) => new WsRelaySocket(url));
    this.now = o.now ?? Date.now;
    this.ttl = o.pairTtlMs ?? 300000;
    this.base = o.backoffBaseMs ?? 1000;
    this.max = o.backoffMaxMs ?? 30000;
    this.pingMs = o.pingMs ?? 25000;
    const stored = this.store.getSetting<{ priv: string; pub: string }>(IDENTITY_KEY);
    const priv = stored ? unb64u(stored.priv, 32) : null;
    const pub = stored ? unb64u(stored.pub, 32) : null;
    if (priv && pub) {
      this.identity = { priv, pub };
      const list = this.store.getSetting<unknown[]>(DEVICES_KEY);
      this.devs = Array.isArray(list) ? list.filter(validRecord) : [];
    } else {
      this.identity = generateKeyPair();
      this.store.setSetting(IDENTITY_KEY, { priv: b64u(this.identity.priv), pub: b64u(this.identity.pub) });
      this.store.setSetting(DEVICES_KEY, []);
    }
  }

  get publicKey(): string {
    return b64u(this.identity.pub);
  }

  onEvent(cb: (e: PairingEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: PairingEvent): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        continue;
      }
    }
  }

  private save(): void {
    this.store.setSetting(DEVICES_KEY, this.devs);
  }

  private relayBase(): string {
    const raw = this.env.JINI_RELAY_URL?.trim() || this.store.getSetting<string>(RELAY_SETTING)?.trim();
    if (!raw) throw new Error('relay not configured: set JINI_RELAY_URL (or the pairing.relayUrl setting) to your Cloudflare relay URL');
    return normalizeRelayUrl(raw);
  }

  init(): void {
    if (!this.tunnel || !this.devs.length) return this.reopen();
    // Phones paired earlier need the relay again after a restart. Its port is only known once
    // it listens, so rooms are opened after that, not before.
    void this.tunnel.start().then(
      () => this.reopen(),
      (e: Error) => {
        this.broker.audit('pairing', 'pairing.resume', 'controlled', 'failed', e.message);
        if (this.stopped) return;
        // The port may free up later. Paired phones must not wait for a restart of Jini.
        const t = setTimeout(() => !this.stopped && this.init(), 30000);
        t.unref?.();
      }
    );
  }

  private reopen(): void {
    if (this.stopped) return;
    for (const d of this.devs) {
      const auth = unb64u(d.auth, 32);
      if (auth && !this.conns.has(d.room)) this.open(d.room, this.tunnel ? this.tunnel.localUrl : d.relay, auth);
    }
  }

  private stopped = false;

  close(): void {
    this.stopped = true;
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    for (const c of [...this.conns.values()]) this.shut(c, 1000, 'shutdown');
  }

  devices(): PairedDevice[] {
    return this.devs.map(({ id, name, pairedAt, lastSeen }) => ({ id, name, pairedAt, lastSeen }));
  }

  hasPeers(): boolean {
    for (const c of this.conns.values()) if (c.session) return true;
    return false;
  }

  broadcast(message: unknown): void {
    for (const c of this.conns.values()) if (c.session) this.sendEncrypted(c, message);
  }

  /** `confirmed` is set when the person pressed the button on this PC, which is already a yes. */
  async start(confirmed = false): Promise<{ qr: string; expiresAt: number }> {
    const fixed = this.tunnel ? undefined : this.relayBase();
    const d = confirmed ? { approved: true, reason: '' } : await this.broker.request({ type: 'pairing.start', description: this.tunnel ? 'pair a new phone with this desktop through a temporary Cloudflare tunnel' : 'pair a new phone with this desktop through the relay', params: {} }, 'pairing');
    if (!d.approved) throw new Error(`pairing not approved: ${d.reason}`);
    if (confirmed) this.broker.audit('user', 'pairing.start', 'controlled', 'executed', 'showed a pairing code');
    let relay: string;
    let local: string;
    if (this.tunnel) {
      await this.tunnel.start();
      relay = normalizeRelayUrl(await this.tunnel.ready());
      local = this.tunnel.localUrl;
    } else {
      relay = fixed as string;
      local = relay;
    }
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.expirePending(oldest);
    }
    const room = randomBytes(16).toString('hex');
    const code = b64u(randomBytes(16));
    const expiresAt = this.now() + this.ttl;
    const timer = setTimeout(() => this.expirePending(room), this.ttl);
    timer.unref?.();
    this.pending.set(room, { room, code, expiresAt, failures: 0, timer });
    this.open(room, local, relayAuthKey(code));
    const payload: QrPayload = { v: 1, relay, room, pub: b64u(this.identity.pub), code };
    return { qr: b64u(Buffer.from(JSON.stringify(payload), 'utf8')), expiresAt };
  }

  async revoke(id: string): Promise<void> {
    const rec = this.devs.find((d) => d.id === id);
    if (!rec) throw new Error('unknown device');
    this.broker.audit('pairing', 'pairing.revoke', 'controlled', 'executed', `revoked device ${rec.name} (${rec.id})`);
    this.devs = this.devs.filter((d) => d.id !== id);
    this.save();
    const c = this.conns.get(rec.room);
    if (c) {
      this.sendEncrypted(c, { event: { type: 'session.revoked' } });
      this.shut(c, 4003, 'revoked');
    }
    this.emit({ type: 'device.revoked', id });
  }

  private expirePending(room: string): void {
    const p = this.pending.get(room);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(room);
    const c = this.conns.get(room);
    if (c && !this.devs.some((d) => d.room === room)) this.shut(c, 1000, 'pairing expired');
  }

  private shut(c: Conn, code: number, reason: string): void {
    c.closed = true;
    if (c.timer) clearTimeout(c.timer);
    if (c.ping) clearInterval(c.ping);
    this.conns.delete(c.room);
    c.session = undefined;
    const s = c.sock;
    c.sock = undefined;
    try {
      s?.close(code, reason);
    } catch {
      return;
    }
  }

  private open(room: string, relay: string, auth: Buffer): void {
    const c: Conn = { room, relay, auth, attempt: 0, closed: false, lastTouch: 0 };
    this.conns.set(room, c);
    this.connect(c);
  }

  private connect(c: Conn): void {
    if (c.closed) return;
    const url = `${c.relay}/room/${c.room}?role=desktop&sig=${relaySig(c.auth, c.room, 'desktop')}`;
    let s: RelaySocket;
    try {
      s = this.factory(url);
    } catch {
      this.retry(c);
      return;
    }
    c.sock = s;
    s.onopen = () => {
      if (c.sock !== s) return;
      c.attempt = 0;
      if (c.ping) clearInterval(c.ping);
      c.ping = setInterval(() => {
        try {
          s.send('ping');
        } catch {
          return;
        }
      }, this.pingMs);
      c.ping.unref?.();
    };
    s.onmessage = (d) => {
      if (c.sock === s) this.onFrame(c, d);
    };
    s.onclose = (code) => {
      if (c.sock !== s) return;
      if (c.ping) clearInterval(c.ping);
      c.sock = undefined;
      c.session = undefined;
      if (c.closed) return;
      if (FATAL_CLOSE.has(code)) {
        this.shut(c, 1000, 'fatal');
        return;
      }
      this.retry(c);
    };
    s.onerror = () => undefined;
  }

  private retry(c: Conn): void {
    if (c.closed) return;
    const p = this.pending.get(c.room);
    if (!p && !this.devs.some((d) => d.room === c.room)) {
      this.shut(c, 1000, 'no longer needed');
      return;
    }
    const delay = Math.min(this.max, this.base * 2 ** Math.min(c.attempt, 16)) * (0.8 + Math.random() * 0.4);
    c.attempt += 1;
    c.timer = setTimeout(() => this.connect(c), delay);
    c.timer.unref?.();
  }

  private sendRaw(c: Conn, text: string): void {
    try {
      c.sock?.send(text);
    } catch {
      return;
    }
  }

  private reject(c: Conn, reason: string): void {
    this.sendRaw(c, JSON.stringify({ t: 'reject', reason }));
  }

  private onFrame(c: Conn, raw: string): void {
    if (raw === 'pong' || raw.length > MAX_FRAME) return;
    if (raw.startsWith('d:')) {
      this.onData(c, raw);
      return;
    }
    if (!raw.startsWith('{')) return;
    let m: unknown;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isObj(m)) return;
    if (m.t === 'peer' && m.online === false) c.session = undefined;
    else if (m.t === 'hello') this.onHello(c, m);
  }

  private onHello(c: Conn, m: Record<string, unknown>): void {
    const pub = typeof m.pub === 'string' ? unb64u(m.pub, 32) : null;
    const pn = typeof m.n === 'string' ? unb64u(m.n, 16) : null;
    if (!pub || !pn) {
      this.reject(c, 'malformed hello');
      return;
    }
    let shared: Buffer;
    try {
      shared = sharedSecret(this.identity, pub);
    } catch {
      this.reject(c, 'bad key');
      return;
    }
    let dev = this.devs.find((d) => d.room === c.room);
    let fresh = false;
    if (dev) {
      const known = unb64u(dev.pub, 32);
      if (!known || !eq(known, pub)) {
        this.reject(c, 'unknown device');
        return;
      }
    } else {
      const p = this.pending.get(c.room);
      if (!p || p.expiresAt < this.now()) {
        this.reject(c, 'no pairing in progress');
        return;
      }
      const mac = typeof m.mac === 'string' ? unb64u(m.mac, 32) : null;
      // SECURITY: the pairing code is proven by HMAC bound to room, both public keys and the phone nonce; failures are counted and burn the code after 5 attempts.
      if (!mac || !eq(mac, pairMac(p.code, c.room, pub, pn, this.identity.pub))) {
        p.failures += 1;
        this.reject(c, 'bad code');
        if (p.failures >= 5) this.expirePending(c.room);
        return;
      }
      clearTimeout(p.timer);
      this.pending.delete(c.room);
      const t = this.now();
      dev = { id: randomUUID(), name: 'Phone', pairedAt: t, lastSeen: t, room: c.room, relay: c.relay, pub: b64u(pub), auth: b64u(c.auth) };
      this.devs.push(dev);
      fresh = true;
    }
    const dn = randomBytes(16);
    const k = deriveKeys(shared, pn, dn);
    c.session = new Session(k.d2p, k.p2d);
    dev.lastSeen = this.now();
    this.save();
    this.sendRaw(c, JSON.stringify({ t: 'welcome', n: b64u(dn) }));
    this.sendEncrypted(c, { event: { type: 'session.ready' } });
    if (fresh) this.emit({ type: 'device.paired', device: { id: dev.id, name: dev.name, pairedAt: dev.pairedAt, lastSeen: dev.lastSeen } });
  }

  private sendEncrypted(c: Conn, obj: unknown): boolean {
    const s = c.session;
    if (!s) return false;
    const frame = sealFrame(s.sendKey, c.room, 'd', s.sendCtr, JSON.stringify(obj));
    if (frame.length > MAX_FRAME) return false;
    s.sendCtr += 1;
    this.sendRaw(c, frame);
    return true;
  }

  private onData(c: Conn, raw: string): void {
    const s = c.session;
    if (!s) return;
    const f = openFrame(s.recvKey, c.room, 'p', raw);
    // SECURITY: strictly increasing counters per session reject replayed or reordered frames; AES-GCM rejects tampering.
    if (!f || f.counter <= s.recvCtr) return;
    s.recvCtr = f.counter;
    let msg: unknown;
    try {
      msg = JSON.parse(f.plaintext);
    } catch {
      return;
    }
    if (!isObj(msg)) return;
    const t = this.now();
    if (t - c.lastTouch > 30000) {
      c.lastTouch = t;
      const dev = this.devs.find((d) => d.room === c.room);
      if (dev) {
        dev.lastSeen = t;
        this.save();
      }
    }
    if (typeof msg.method === 'string') this.onRpc(c, s, msg, msg.method);
    else if (isObj(msg.hello) && typeof msg.hello.name === 'string') this.rename(c, msg.hello.name);
  }

  private rename(c: Conn, name: string): void {
    const dev = this.devs.find((d) => d.room === c.room);
    const clean = name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 64);
    if (!dev || !clean) return;
    dev.name = clean;
    this.save();
  }

  private onRpc(c: Conn, s: Session, msg: Record<string, unknown>, method: string): void {
    const id = msg.id;
    if (typeof id !== 'string' && typeof id !== 'number') return;
    const params = isObj(msg.params) ? msg.params : {};
    // SECURITY: pairing management is desktop-local only; a paired phone cannot mint or revoke pairings.
    if (method.startsWith('pairing.')) {
      this.reply(c, s, { id, error: { code: -32601, message: 'method not available over relay' } });
      return;
    }
    if (s.inflight >= MAX_INFLIGHT) {
      this.reply(c, s, { id, error: { code: -32000, message: 'too many concurrent requests' } });
      return;
    }
    s.inflight += 1;
    Promise.resolve()
      .then(() => this.handler(method, params))
      .then(
        (result) => ({ id, result: result ?? null }),
        (e: unknown) => ({ id, error: { code: -32000, message: e instanceof Error ? e.message : String(e) } })
      )
      .then((out) => {
        s.inflight -= 1;
        this.reply(c, s, out);
      });
  }

  private reply(c: Conn, s: Session, out: { id: string | number; result?: unknown; error?: { code: number; message: string } }): void {
    if (c.session !== s) return;
    if (this.sendEncrypted(c, out)) return;
    this.sendEncrypted(c, { id: out.id, error: { code: -32001, message: 'response too large for relay' } });
  }
}
