import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PermissionBroker } from '../src/permissions.js';
import { Pairing, decodeQr } from '../src/pairing.js';
import { Store } from '../src/store.js';
import { LocalRelay, Tunnel, type TunnelLike, type TunnelSpawn } from '../src/tunnel.js';

const SIG_D = 'a'.repeat(43);
const SIG_P = 'b'.repeat(43);
const ROOM = '00112233445566778899aabbccddeeff';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(f: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timeout');
    await wait(5);
  }
}

function sock(url: string, headers: Record<string, string> = {}): { ws: WebSocket; msgs: string[]; closed: { code: number } | null } {
  const ws = new WebSocket(url, { headers });
  const st = { ws, msgs: [] as string[], closed: null as { code: number } | null };
  ws.on('message', (d) => st.msgs.push(d.toString()));
  ws.on('close', (code) => {
    st.closed = { code };
  });
  ws.on('error', () => undefined);
  return st;
}

describe('LocalRelay', () => {
  it('bridges frames between desktop and phone and pins signatures', async () => {
    const r = new LocalRelay(0);
    await r.listen();
    const d = sock(`${r.url}/room/${ROOM}?role=desktop&sig=${SIG_D}`);
    await until(() => d.msgs.length >= 1);
    expect(JSON.parse(d.msgs[0]!)).toEqual({ t: 'peer', online: false });
    const p = sock(`${r.url}/room/${ROOM}?role=phone&sig=${SIG_P}`);
    await until(() => p.msgs.length >= 1 && d.msgs.length >= 2);
    expect(JSON.parse(p.msgs[0]!)).toEqual({ t: 'peer', online: true });
    p.ws.send('d:0:abc_DEF');
    p.ws.send('garbage');
    await until(() => d.msgs.some((m) => m === 'd:0:abc_DEF'));
    expect(d.msgs.includes('garbage')).toBe(false);
    d.ws.send('ping');
    await until(() => d.msgs.includes('pong'));
    const bad = sock(`${r.url}/room/${ROOM}?role=phone&sig=${'c'.repeat(43)}`);
    await until(() => bad.closed !== null);
    expect(bad.closed?.code).toBe(4403);
    d.ws.close();
    p.ws.close();
    await r.close();
  });

  it('refuses phones for unknown rooms and proxied desktop claims', async () => {
    const r = new LocalRelay(0);
    await r.listen();
    const p = sock(`${r.url}/room/${ROOM}?role=phone&sig=${SIG_P}`);
    await until(() => p.closed !== null);
    expect(p.closed?.code).toBe(4404);
    const d = sock(`${r.url}/room/${ROOM}?role=desktop&sig=${SIG_D}`, { 'cf-ray': 'x' });
    await until(() => d.closed !== null);
    expect(d.closed?.code).toBe(4403);
    const junk = sock(`${r.url}/nope`);
    await until(() => junk.closed !== null);
    await r.close();
  });

  it('marks a room dead when the desktop closes with 4003', async () => {
    const r = new LocalRelay(0);
    await r.listen();
    const d = sock(`${r.url}/room/${ROOM}?role=desktop&sig=${SIG_D}`);
    await until(() => d.msgs.length >= 1);
    d.ws.close(4003, 'revoked');
    await wait(50);
    const again = sock(`${r.url}/room/${ROOM}?role=desktop&sig=${SIG_D}`);
    await until(() => again.closed !== null);
    expect(again.closed?.code).toBe(4410);
    await r.close();
  });
});

class FakeProc extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill(): boolean {
    this.killed = true;
    return true;
  }
}

function fakeSpawn(): { spawn: TunnelSpawn; procs: FakeProc[]; args: string[][] } {
  const procs: FakeProc[] = [];
  const args: string[][] = [];
  const spawn = ((_c: string, a: string[]) => {
    const p = new FakeProc();
    procs.push(p);
    args.push(a);
    return p;
  }) as unknown as TunnelSpawn;
  return { spawn, procs, args };
}

describe('Tunnel', () => {
  it('parses the trycloudflare url, restarts with backoff and flags a changed address', async () => {
    const store = new Store(':memory:');
    const f = fakeSpawn();
    const t = new Tunnel({ store, port: 0, cloudflared: 'cf.exe', spawn: f.spawn, exists: () => true, hasDevices: () => true, backoffBaseMs: 5, backoffMaxMs: 10 });
    await t.start();
    expect(f.args[0]).toEqual(['tunnel', '--url', t.localUrl.replace('ws:', 'http:'), '--no-autoupdate']);
    f.procs[0]!.stderr.write('INF |  https://api.trycloudflare.com/tunnel\nINF |  https://quiet-river-demo.trycloudflare.com  |\n');
    expect(await t.ready()).toBe('wss://quiet-river-demo.trycloudflare.com');
    expect(t.status().changed).toBe(false);
    f.procs[0]!.emit('exit', 1);
    await until(() => f.procs.length === 2);
    expect(t.status().state).toBe('starting');
    f.procs[1]!.stderr.write('https://other-host-demo.trycloudflare.com\n');
    await until(() => t.status().state === 'up');
    expect(t.status().url).toBe('wss://other-host-demo.trycloudflare.com');
    expect(t.status().changed).toBe(true);
    t.clearChanged();
    expect(t.status().changed).toBe(false);
    await t.close();
    expect(f.procs[1]!.killed).toBe(true);
  });

  it('reports unavailable when cloudflared is missing', async () => {
    const t = new Tunnel({ store: new Store(':memory:'), port: 0, cloudflared: 'missing.exe', exists: () => false });
    await t.start();
    await expect(t.ready()).rejects.toThrow(/cloudflared not found/);
    expect(t.status().state).toBe('unavailable');
    await t.close();
  });
});

describe('Pairing with a tunnel', () => {
  it('puts the public wss url in the qr payload while the desktop uses the local relay', async () => {
    const store = new Store(':memory:');
    const connected: string[] = [];
    const tunnel: TunnelLike = { localUrl: 'ws://127.0.0.1:7778', start: async () => undefined, ready: async () => 'wss://abc-def.trycloudflare.com' };
    const pairing = new Pairing({
      store,
      broker: new PermissionBroker(store, async () => true),
      handler: async () => null,
      env: {},
      tunnel,
      connect: (url) => {
        connected.push(url);
        return { send: () => undefined, close: () => undefined, onopen: null, onmessage: null, onclose: null, onerror: null };
      }
    });
    const { qr } = await pairing.start();
    expect(decodeQr(qr).relay).toBe('wss://abc-def.trycloudflare.com');
    expect(connected[0]).toMatch(/^ws:\/\/127\.0\.0\.1:7778\/room\/[0-9a-f]{32}\?role=desktop/);
    pairing.close();
  });
});
