import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PermissionBroker } from '../src/permissions.js';
import {
  Pairing,
  b64u,
  decodeQr,
  deriveKeys,
  generateKeyPair,
  normalizeRelayUrl,
  openFrame,
  pairMac,
  relayAuthKey,
  relaySig,
  sealFrame,
  sharedSecret,
  unb64u,
  type DirectionalKeys,
  type KeyPair,
  type PairingEvent,
  type QrPayload,
  type RelaySocket,
  type RpcHandler
} from '../src/pairing.js';
import { Store } from '../src/store.js';

const VECTOR = {
  sharedHex: '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742',
  phonePub: 'hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo',
  desktopPub: '3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08',
  phonePriv: 'dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo',
  desktopPriv: 'XasIfmJKikt54X-Lg4AO5m87sSkmGLb9HC-LJ_-I4Os',
  room: '00112233445566778899aabbccddeeff',
  code: 'Zm9vYmFyYmF6cXV4MTIzNA',
  pn: 'AQIDBAUGBwgJCgsMDQ4PEA',
  dn: 'ISIjJCUmJygpKissLS4vMA',
  kpHex: '9feb1d108d5f32074243511d235066ea85f7becbe03df121f602615ee7ac9cbe',
  kdHex: '466d23bfc52ec6458c916ee91785efe0029e3c2999c0f687a7e1f35aa4acf19e',
  mac: '0IKzHgzv9dxDCh1kSgGN7LYpW1skcih93Wh7RbotgRc',
  sigDesktop: 'xzb2-8FwMjUfZILJyT-Zi79i01ZsoF6sXTYfRj6Iv2o',
  sigPhone: 'PN6rHgHvcMoSQxcZ_G8ssE4H3B0S24VklRO8gKgG7jY',
  authKeyHex: '0931e51295b889f78146e6e3eb468b8a5b441bba5b49040d9ab39381e2fd4263',
  plainP: '{"id":"1","method":"goals.list","params":{}}',
  frameP: 'd:5:E33L6zS7KZMjdS-CnKwlFFnhR-MYefvb9vl52eBo8bHFG0eo6mXPyYtZSpffoLNJD4Hw4A-m_lSile3K',
  plainD: '{"event":{"type":"session.ready"}}',
  frameD: 'd:0:K8Y8rkh9DbXafnlT1_xWILtk_JZe15PqpjWhJpO1G_z1iOXermZVDeaihbD2UjRDowM'
};

type Role = 'desktop' | 'phone';

class FakeSocket implements RelaySocket {
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: ((code: number, reason: string) => void) | null = null;
  onerror: ((err: Error) => void) | null = null;
  closed = false;
  dead = false;
  closeCode: number | null = null;

  constructor(
    readonly relay: FakeRelay,
    readonly room: string,
    readonly role: Role
  ) {}

  send(data: string): void {
    if (this.closed) throw new Error('socket closed');
    this.relay.route(this, data);
  }

  close(code = 1000, reason = ''): void {
    this.relay.closeFrom(this, code, reason);
  }

  deliver(data: string): void {
    setTimeout(() => {
      if (!this.dead) this.onmessage?.(data);
    }, 0);
  }

  fin(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCode = code;
    setTimeout(() => {
      this.dead = true;
      this.onclose?.(code, reason);
    }, 0);
  }
}

interface FakeRoom {
  desktop?: FakeSocket;
  phone?: FakeSocket;
  dead: boolean;
}

const peerMsg = (online: boolean): string => JSON.stringify({ t: 'peer', online });

class FakeRelay {
  rooms = new Map<string, FakeRoom>();
  seen: string[] = [];

  connect = (url: string): FakeSocket => {
    const u = new URL(url);
    const room = u.pathname.split('/')[2] ?? '';
    const role = u.searchParams.get('role') as Role;
    const s = new FakeSocket(this, room, role);
    const r = this.rooms.get(room) ?? { dead: false };
    this.rooms.set(room, r);
    if (r.dead) {
      setTimeout(() => s.fin(410, 'gone'), 0);
      return s;
    }
    setTimeout(() => {
      if (s.closed) return;
      r[role]?.fin(4009, 'replaced');
      r[role] = s;
      s.onopen?.();
      const other = role === 'desktop' ? r.phone : r.desktop;
      s.deliver(peerMsg(!!other));
      other?.deliver(peerMsg(true));
    }, 0);
    return s;
  };

  route(from: FakeSocket, data: string): void {
    this.seen.push(data);
    if (data === 'ping') {
      from.deliver('pong');
      return;
    }
    const r = this.rooms.get(from.room);
    if (!r) return;
    const to = from.role === 'desktop' ? r.phone : r.desktop;
    if (/^(d:|\{"t":"(hello|welcome|reject)")/.test(data)) to?.deliver(data);
  }

  closeFrom(s: FakeSocket, code: number, reason: string): void {
    if (s.closed) return;
    s.fin(code, reason);
    const r = this.rooms.get(s.room);
    if (!r) return;
    if (r[s.role] === s) r[s.role] = undefined;
    if (s.role === 'desktop' && code === 4003) {
      r.dead = true;
      r.phone?.fin(4003, 'revoked');
      return;
    }
    (s.role === 'desktop' ? r.phone : r.desktop)?.deliver(peerMsg(false));
  }

  dropDesktop(room: string): void {
    const r = this.rooms.get(room);
    const d = r?.desktop;
    if (!r || !d) return;
    r.desktop = undefined;
    d.fin(1006, 'drop');
    r.phone?.deliver(peerMsg(false));
  }
}

async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Json = Record<string, unknown>;

class TestPhone {
  sock?: FakeSocket;
  keys?: DirectionalKeys;
  sendCtr = 0;
  recvCtr = -1;
  pn: Buffer = Buffer.alloc(16);
  paired = false;
  readyCount = 0;
  events: Json[] = [];
  rejects: string[] = [];
  closeCode: number | null = null;
  lastFrame = '';
  private waiters = new Map<string, (m: Json) => void>();
  readonly info: QrPayload;
  readonly desktopPub: Buffer;

  constructor(
    private readonly relay: FakeRelay,
    qr: string,
    readonly kp: KeyPair = generateKeyPair(),
    private readonly macCode?: string
  ) {
    this.info = decodeQr(qr);
    this.desktopPub = unb64u(this.info.pub, 32) as Buffer;
  }

  start(): void {
    const auth = relayAuthKey(this.info.code);
    const s = this.relay.connect(`${this.info.relay}/room/${this.info.room}?role=phone&sig=${relaySig(auth, this.info.room, 'phone')}`);
    this.sock = s;
    s.onmessage = (d) => this.onMsg(d);
    s.onclose = (c) => {
      this.closeCode = c;
    };
  }

  hello(): void {
    this.pn = randomBytes(16);
    const h: Json = { t: 'hello', pub: b64u(this.kp.pub), n: b64u(this.pn) };
    if (!this.paired) h.mac = b64u(pairMac(this.macCode ?? this.info.code, this.info.room, this.kp.pub, this.pn, this.desktopPub));
    this.sock?.send(JSON.stringify(h));
  }

  private onMsg(raw: string): void {
    if (raw.startsWith('d:')) {
      if (!this.keys) return;
      const f = openFrame(this.keys.d2p, this.info.room, 'd', raw);
      if (!f || f.counter <= this.recvCtr) return;
      this.recvCtr = f.counter;
      const m = JSON.parse(f.plaintext) as Json;
      const id = m.id;
      if (typeof id === 'string') {
        this.waiters.get(id)?.(m);
        this.waiters.delete(id);
        return;
      }
      this.events.push(m);
      const ev = m.event as Json | undefined;
      if (ev?.type === 'session.ready') this.readyCount += 1;
      return;
    }
    const m = JSON.parse(raw) as Json;
    if (m.t === 'peer') {
      if (m.online === true) this.hello();
      else this.keys = undefined;
    } else if (m.t === 'welcome') {
      const dn = unb64u(String(m.n), 16) as Buffer;
      this.keys = deriveKeys(sharedSecret(this.kp, this.desktopPub), this.pn, dn);
      this.sendCtr = 0;
      this.recvCtr = -1;
      this.paired = true;
    } else if (m.t === 'reject') {
      this.rejects.push(String(m.reason));
    }
  }

  sendRaw(frame: string): void {
    this.sock?.send(frame);
  }

  rpc(method: string, params: Json = {}, id = String(Math.random())): Promise<Json> {
    const keys = this.keys;
    if (!keys) return Promise.reject(new Error('no session'));
    const frame = sealFrame(keys.p2d, this.info.room, 'p', this.sendCtr++, JSON.stringify({ id, method, params }));
    this.lastFrame = frame;
    return new Promise<Json>((res, rej) => {
      const t = setTimeout(() => rej(new Error(`rpc ${method} timed out`)), 3000);
      this.waiters.set(id, (m) => {
        clearTimeout(t);
        res(m);
      });
      this.sock?.send(frame);
    });
  }
}

interface Setup {
  relay: FakeRelay;
  store: Store;
  pairing: Pairing;
  calls: { method: string; params: Json }[];
  events: PairingEvent[];
}

function setup(o: { approve?: boolean; env?: NodeJS.ProcessEnv; store?: Store; relay?: FakeRelay; ttl?: number } = {}): Setup {
  const relay = o.relay ?? new FakeRelay();
  const store = o.store ?? new Store(':memory:');
  const calls: { method: string; params: Json }[] = [];
  const handler: RpcHandler = async (method, params) => {
    calls.push({ method, params });
    if (method === 'boom') throw new Error('kaboom');
    return { echo: method, params };
  };
  const broker = new PermissionBroker(store, async () => o.approve ?? true);
  const pairing = new Pairing({
    store,
    broker,
    handler,
    env: o.env ?? { JINI_RELAY_URL: 'wss://relay.test' },
    connect: relay.connect,
    backoffBaseMs: 5,
    backoffMaxMs: 20,
    pairTtlMs: o.ttl
  });
  const events: PairingEvent[] = [];
  pairing.onEvent((e) => events.push(e));
  return { relay, store, pairing, calls, events };
}

async function pairPhone(s: Setup): Promise<{ phone: TestPhone; room: string; qr: string }> {
  const { qr } = await s.pairing.start();
  const phone = new TestPhone(s.relay, qr);
  phone.start();
  await waitFor(() => phone.readyCount >= 1);
  return { phone, room: phone.info.room, qr };
}

describe('pairing crypto vector', () => {
  it('matches the vector shared with the Android codec', () => {
    const phone: KeyPair = { priv: unb64u(VECTOR.phonePriv, 32) as Buffer, pub: unb64u(VECTOR.phonePub, 32) as Buffer };
    const desktop: KeyPair = { priv: unb64u(VECTOR.desktopPriv, 32) as Buffer, pub: unb64u(VECTOR.desktopPub, 32) as Buffer };
    const shared = sharedSecret(phone, desktop.pub);
    expect(shared.toString('hex')).toBe(VECTOR.sharedHex);
    expect(sharedSecret(desktop, phone.pub).equals(shared)).toBe(true);
    const pn = unb64u(VECTOR.pn, 16) as Buffer;
    const dn = unb64u(VECTOR.dn, 16) as Buffer;
    const k = deriveKeys(shared, pn, dn);
    expect(k.p2d.toString('hex')).toBe(VECTOR.kpHex);
    expect(k.d2p.toString('hex')).toBe(VECTOR.kdHex);
    expect(b64u(pairMac(VECTOR.code, VECTOR.room, phone.pub, pn, desktop.pub))).toBe(VECTOR.mac);
    expect(relayAuthKey(VECTOR.code).toString('hex')).toBe(VECTOR.authKeyHex);
    expect(relaySig(relayAuthKey(VECTOR.code), VECTOR.room, 'desktop')).toBe(VECTOR.sigDesktop);
    expect(relaySig(relayAuthKey(VECTOR.code), VECTOR.room, 'phone')).toBe(VECTOR.sigPhone);
    expect(sealFrame(k.p2d, VECTOR.room, 'p', 5, VECTOR.plainP)).toBe(VECTOR.frameP);
    expect(openFrame(k.p2d, VECTOR.room, 'p', VECTOR.frameP)).toEqual({ counter: 5, plaintext: VECTOR.plainP });
    expect(openFrame(k.d2p, VECTOR.room, 'd', VECTOR.frameD)).toEqual({ counter: 0, plaintext: VECTOR.plainD });
    expect(openFrame(k.d2p, VECTOR.room, 'p', VECTOR.frameD)).toBeNull();
    expect(openFrame(k.d2p, 'ff'.repeat(16), 'd', VECTOR.frameD)).toBeNull();
  });

  it('normalizes relay urls and refuses plaintext remote relays', () => {
    expect(normalizeRelayUrl('https://r.example.workers.dev/')).toBe('wss://r.example.workers.dev');
    expect(normalizeRelayUrl('ws://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787');
    expect(() => normalizeRelayUrl('ws://example.com')).toThrow(/wss/);
    expect(() => normalizeRelayUrl('nonsense')).toThrow(/valid URL/);
    expect(() => normalizeRelayUrl('ftp://example.com')).toThrow(/wss/);
  });
});

describe('pairing', () => {
  it('errors clearly when no relay is configured', async () => {
    const s = setup({ env: {} });
    await expect(s.pairing.start()).rejects.toThrow(/JINI_RELAY_URL/);
  });

  it('reads the relay url from settings when env is unset', async () => {
    const store = new Store(':memory:');
    store.setSetting('pairing.relayUrl', 'wss://from-settings.test');
    const s = setup({ env: {}, store });
    const { qr } = await s.pairing.start();
    expect(decodeQr(qr).relay).toBe('wss://from-settings.test');
    s.pairing.close();
  });

  it('refuses to start when the broker denies', async () => {
    const s = setup({ approve: false });
    await expect(s.pairing.start()).rejects.toThrow(/not approved/);
    expect(s.relay.rooms.size).toBe(0);
  });

  it('produces a qr payload with room, key and one-time code', async () => {
    const s = setup();
    const { qr, expiresAt } = await s.pairing.start();
    const p = decodeQr(qr);
    expect(p.v).toBe(1);
    expect(p.relay).toBe('wss://relay.test');
    expect(p.room).toMatch(/^[0-9a-f]{32}$/);
    expect(p.pub).toBe(s.pairing.publicKey);
    expect(p.code.length).toBeGreaterThanOrEqual(22);
    expect(expiresAt).toBeGreaterThan(Date.now());
    s.pairing.close();
  });

  it('completes the handshake and bridges encrypted rpc without exposing plaintext to the relay', async () => {
    const s = setup();
    const { phone, room } = await pairPhone(s);
    expect(s.events).toHaveLength(1);
    expect(s.events[0]?.type).toBe('device.paired');
    expect(s.pairing.devices()).toHaveLength(1);
    const r = await phone.rpc('goals.list', { limit: 3 }, '1');
    expect(r.result).toEqual({ echo: 'goals.list', params: { limit: 3 } });
    expect(s.calls).toEqual([{ method: 'goals.list', params: { limit: 3 } }]);
    const err = await phone.rpc('boom', {}, '2');
    expect((err.error as Json).message).toBe('kaboom');
    const joined = s.relay.seen.join('\n');
    expect(joined).not.toContain('goals.list');
    expect(joined).not.toContain('kaboom');
    expect(s.relay.rooms.get(room)?.desktop).toBeDefined();
    s.pairing.close();
  });

  it('pushes broadcast messages to the phone and reports peers', async () => {
    const s = setup();
    const { phone } = await pairPhone(s);
    expect(s.pairing.hasPeers()).toBe(true);
    s.pairing.broadcast({ event: { type: 'message', goalId: 'g', text: 'hi' } });
    await waitFor(() => phone.events.some((e) => (e.event as Json).type === 'message'));
    s.pairing.close();
  });

  it('keeps pairing management off the relay', async () => {
    const s = setup();
    const { phone } = await pairPhone(s);
    const r = await phone.rpc('pairing.start', {}, 'x');
    expect((r.error as Json).message).toMatch(/not available/);
    expect(s.calls).toHaveLength(0);
    s.pairing.close();
  });

  it('drops replayed and tampered frames', async () => {
    const s = setup();
    const { phone } = await pairPhone(s);
    await phone.rpc('once', {}, 'a');
    phone.sendRaw(phone.lastFrame);
    const keys = phone.keys as DirectionalKeys;
    const good = sealFrame(keys.p2d, phone.info.room, 'p', phone.sendCtr, JSON.stringify({ id: 't', method: 'tamper', params: {} }));
    phone.sendRaw(good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA'));
    await sleep(60);
    expect(s.calls.map((c) => c.method)).toEqual(['once']);
    const ok = await phone.rpc('after', {}, 'b');
    expect(ok.result).toBeDefined();
    expect(s.calls.map((c) => c.method)).toEqual(['once', 'after']);
    s.pairing.close();
  });

  it('rejects a wrong code and burns the pairing after repeated failures', async () => {
    const s = setup();
    const { qr } = await s.pairing.start();
    const bad = new TestPhone(s.relay, qr, generateKeyPair(), 'not-the-code');
    bad.start();
    await waitFor(() => bad.rejects.length >= 1);
    expect(bad.rejects[0]).toBe('bad code');
    for (let i = 0; i < 4; i++) bad.hello();
    await waitFor(() => bad.rejects.length >= 5);
    const room = decodeQr(qr).room;
    await waitFor(() => !s.relay.rooms.get(room)?.desktop);
    const right = new TestPhone(s.relay, qr);
    right.start();
    await sleep(40);
    expect(right.keys).toBeUndefined();
    expect(right.rejects).toHaveLength(0);
    expect(s.pairing.devices()).toHaveLength(0);
    s.pairing.close();
  });

  it('treats the code as one-time', async () => {
    const s = setup();
    const { qr } = await pairPhone(s);
    const second = new TestPhone(s.relay, qr);
    second.start();
    await waitFor(() => second.rejects.length >= 1);
    expect(second.rejects[0]).toBe('unknown device');
    expect(s.pairing.devices()).toHaveLength(1);
    s.pairing.close();
  });

  it('expires unused pairings', async () => {
    const s = setup({ ttl: 30 });
    const { qr } = await s.pairing.start();
    const room = decodeQr(qr).room;
    await waitFor(() => !!s.relay.rooms.get(room)?.desktop);
    await waitFor(() => !s.relay.rooms.get(room)?.desktop);
    expect(s.pairing.devices()).toHaveLength(0);
  });

  it('reconnects to the relay with backoff and re-establishes the session', async () => {
    const s = setup();
    const { phone, room } = await pairPhone(s);
    s.relay.dropDesktop(room);
    await waitFor(() => phone.readyCount >= 2);
    const r = await phone.rpc('goals.list', {}, 'again');
    expect(r.result).toBeDefined();
    expect(s.pairing.devices()).toHaveLength(1);
    s.pairing.close();
  });

  it('revokes a device: closes the session, rotates the room and blocks reuse', async () => {
    const s = setup();
    const first = await pairPhone(s);
    const id = s.pairing.devices()[0]?.id as string;
    await s.pairing.revoke(id);
    await waitFor(() => first.phone.closeCode === 4003);
    expect(first.phone.events.some((e) => (e.event as Json | undefined)?.type === 'session.revoked')).toBe(true);
    expect(s.pairing.devices()).toHaveLength(0);
    expect(s.relay.rooms.get(first.room)?.dead).toBe(true);
    expect(s.events.map((e) => e.type)).toEqual(['device.paired', 'device.revoked']);
    const stale = new TestPhone(s.relay, first.qr, first.phone.kp);
    stale.start();
    await waitFor(() => stale.closeCode === 410);
    const next = await pairPhone(s);
    expect(next.room).not.toBe(first.room);
    await expect(s.pairing.revoke('nope')).rejects.toThrow(/unknown device/);
    s.pairing.close();
  });

  it('persists identity and paired devices across restarts', async () => {
    const first = setup();
    const { phone } = await pairPhone(first);
    first.pairing.close();
    await waitFor(() => phone.keys === undefined);
    const second = setup({ store: first.store, relay: first.relay });
    expect(second.pairing.publicKey).toBe(first.pairing.publicKey);
    expect(second.pairing.devices()).toHaveLength(1);
    second.pairing.init();
    await waitFor(() => phone.readyCount >= 2);
    const r = await phone.rpc('goals.list', {}, 'p');
    expect(r.result).toBeDefined();
    second.pairing.close();
  });

  it('records the device name sent by the phone', async () => {
    const s = setup();
    const { phone } = await pairPhone(s);
    const keys = phone.keys as DirectionalKeys;
    phone.sendRaw(sealFrame(keys.p2d, phone.info.room, 'p', phone.sendCtr++, JSON.stringify({ hello: { name: 'Pixel 8' } })));
    await waitFor(() => s.pairing.devices()[0]?.name === 'Pixel 8');
    s.pairing.close();
  });
});
