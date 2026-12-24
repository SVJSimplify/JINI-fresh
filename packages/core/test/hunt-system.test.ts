import { describe, expect, it, vi, afterEach } from 'vitest';
import { AutomationScheduler } from '../src/scheduler.js';
import { Store } from '../src/store.js';
import { Pairing, type RelaySocket } from '../src/pairing.js';
import { PermissionBroker } from '../src/permissions.js';

afterEach(() => vi.useRealTimers());

describe('reminders and phones', () => {
  it('a once task run by hand is not run a second time at its scheduled time', async () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1, 10, 0, 0).getTime() });
    const store = new Store(':memory:');
    let fires = 0;
    const s = new AutomationScheduler(store, async () => {
      fires++;
      return 'ok';
    });
    s.start();
    const a = s.create({ name: 'remind', schedule: { kind: 'once', at: Date.now() + 60000 }, action: { type: 'notify', message: 'hi' } });
    await s.runNow(a.id);
    expect(fires).toBe(1);
    await vi.advanceTimersByTimeAsync(120000);
    expect(fires).toBe(1);
    s.stop();
  });

  it('paired phones are called when the tunnel is up, and not before', async () => {
    const store = new Store(':memory:');
    const dev = { id: 'd1', name: 'Phone', pairedAt: 1, lastSeen: 1, room: 'a'.repeat(32), relay: 'wss://relay.test', pub: Buffer.alloc(32, 7).toString('base64url'), auth: Buffer.alloc(32, 9).toString('base64url') };
    new Pairing({ store, broker: new PermissionBroker(store, async () => true), handler: async () => null, env: { JINI_RELAY_URL: 'wss://relay.test' }, connect: () => { throw new Error('unused'); } }).close();
    store.setSetting('pairing.devices', [dev]);
    const mk = (tunnel?: object) => {
      const urls: string[] = [];
      const connect = (url: string): RelaySocket => {
        urls.push(url);
        return { send() {}, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null };
      };
      const p = new Pairing({
        store,
        broker: new PermissionBroker(store, async () => true),
        handler: async () => null,
        env: { JINI_RELAY_URL: 'wss://relay.test' },
        connect,
        tunnel: tunnel as never,
        backoffBaseMs: 5,
        backoffMaxMs: 20
      });
      return { p, urls };
    };
    const ok = mk();
    ok.p.init();
    expect(ok.urls.length).toBe(1);
    ok.p.close();

    const failing = mk({ localUrl: 'ws://127.0.0.1:7778', start: () => Promise.reject(new Error('listen EADDRINUSE 127.0.0.1:7778')), ready: () => Promise.reject(new Error('x')) });
    failing.p.init();
    await new Promise((r) => setTimeout(r, 100));
    expect(failing.urls.length).toBe(0);
    failing.p.close();
  });
});

describe('a finished one-time task', () => {
  it('resuming a once task that already ran does not run it again right away', async () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1, 10, 0, 0).getTime() });
    const store = new Store(':memory:');
    let fires = 0;
    const s = new AutomationScheduler(store, async () => {
      fires++;
      return 'ok';
    });
    s.start();
    const a = s.create({ name: 'remind', schedule: { kind: 'once', at: Date.now() + 60000 }, action: { type: 'notify', message: 'hi' } });
    await vi.advanceTimersByTimeAsync(60000);
    expect(fires).toBe(1);
    expect(() => s.resume(a.id)).toThrow(/already passed/);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fires).toBe(1);
    s.stop();
  });
});

describe('a phone link that could not start', () => {
  it('reconnects paired phones once the tunnel can start', async () => {
    vi.useFakeTimers();
    const store = new Store(':memory:');
    const dev = { id: 'd1', name: 'Phone', pairedAt: 1, lastSeen: 1, room: 'a'.repeat(32), relay: 'wss://relay.test', pub: Buffer.alloc(32, 7).toString('base64url'), auth: Buffer.alloc(32, 9).toString('base64url') };
    new Pairing({ store, broker: new PermissionBroker(store, async () => true), handler: async () => null, env: { JINI_RELAY_URL: 'wss://relay.test' }, connect: () => { throw new Error('unused'); } }).close();
    store.setSetting('pairing.devices', [dev]);
    const urls: string[] = [];
    let tries = 0;
    const tunnel = {
      localUrl: 'ws://127.0.0.1:7778',
      start: () => (++tries === 1 ? Promise.reject(new Error('EADDRINUSE')) : Promise.resolve()),
      ready: () => Promise.reject(new Error('x'))
    };
    const p = new Pairing({
      store,
      broker: new PermissionBroker(store, async () => true),
      handler: async () => null,
      env: { JINI_RELAY_URL: 'wss://relay.test' },
      connect: (url: string) => {
        urls.push(url);
        return { send() {}, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null };
      },
      tunnel: tunnel as never,
      backoffBaseMs: 5,
      backoffMaxMs: 20
    });
    p.init();
    await vi.advanceTimersByTimeAsync(100);
    expect(urls.length).toBe(0);
    await vi.advanceTimersByTimeAsync(30000);
    expect(urls.length).toBe(1);
    p.close();
  });
});
