import { describe, expect, it } from 'vitest';
import { BrowserBridge, BrowserError, looksSensitive, targetsPasswordField, type BrowserSocket } from '../src/browser.js';
import { PermissionBroker } from '../src/permissions.js';
import { Store } from '../src/store.js';

class FakeSocket implements BrowserSocket {
  sent: Record<string, unknown>[] = [];
  closed?: number;
  send(data: string, cb?: (err?: Error) => void): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
    cb?.();
  }
  close(code?: number): void {
    this.closed = code ?? 1000;
  }
  actions(): Record<string, unknown>[] {
    return this.sent.filter((m) => m.method === 'browser.action');
  }
}

const TOKEN = 'tok-123456';
const hello = (b: BrowserBridge, s: FakeSocket, token = TOKEN) => b.handleMessage(s, JSON.stringify({ method: 'browser.hello', params: { bridgeToken: token } }));
const answer = (b: BrowserBridge, s: FakeSocket, i: number, result: Record<string, unknown>) => {
  const m = s.actions()[i]!;
  b.handleMessage(s, JSON.stringify({ id: m.id, result }));
};
const tick = () => new Promise<void>((r) => setTimeout(r, 5));
const tabsMsg = (b: BrowserBridge, s: FakeSocket, tabs: unknown[]) => b.handleMessage(s, JSON.stringify({ method: 'browser.tabs', params: { tabs } }));

describe('browser bridge', () => {
  it('rejects bad token and accepts good one', () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const bad = new FakeSocket();
    hello(b, bad, 'nope');
    expect(bad.closed).toBe(4401);
    expect(b.status().connected).toBe(false);
    const ok = new FakeSocket();
    hello(b, ok);
    expect(ok.sent[0]?.method).toBe('browser.welcome');
    expect(b.status().connected).toBe(true);
  });

  it('ignores traffic before handshake', () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const s = new FakeSocket();
    tabsMsg(b, s, [{ id: 1, url: 'https://a.com', title: 'a', owned: true }]);
    expect(b.status().tabs).toEqual([]);
  });

  it('fails when not connected and on invalid input', async () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    await expect(b.run({ action: 'tabs' })).rejects.toMatchObject({ code: 'not_connected' });
    hello(b, new FakeSocket());
    await expect(b.run({ action: 'navigate', url: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.run({ action: 'navigate', url: 'file:///etc/passwd' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.run({ action: 'click', tabId: 1 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.run({ action: 'bogus' })).rejects.toBeInstanceOf(BrowserError);
  });

  it('navigates, correlates the response and tracks the owned tab', async () => {
    const events: number[] = [];
    const b = new BrowserBridge({ bridgeToken: TOKEN, onStatus: (s) => events.push(s.tabs.length) });
    const s = new FakeSocket();
    hello(b, s);
    const p = b.run({ action: 'navigate', url: 'example.com' });
    await tick();
    expect(s.actions()[0]?.params).toEqual({ action: 'navigate', url: 'https://example.com/' });
    answer(b, s, 0, { tabId: 7, url: 'https://example.com/', title: 'Example' });
    expect(await p).toMatchObject({ tabId: 7 });
    expect(b.status().tabs).toEqual([{ id: 7, url: 'https://example.com/', title: 'Example', owned: true }]);
    expect(events.at(-1)).toBe(1);
  });

  it('surfaces remote errors and times out', async () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN, timeoutMs: 20 });
    const s = new FakeSocket();
    hello(b, s);
    const p = b.run({ action: 'read', tabId: 1 });
    await tick();
    b.handleMessage(s, JSON.stringify({ id: s.actions()[0]!.id, error: 'tab not owned' }));
    await expect(p).rejects.toMatchObject({ code: 'remote', message: 'tab not owned' });
    await expect(b.run({ action: 'screenshot', tabId: 1 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('serializes actions per tab but not across tabs', async () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const s = new FakeSocket();
    hello(b, s);
    const p1 = b.run({ action: 'read', tabId: 1 });
    const p2 = b.run({ action: 'read', tabId: 1 });
    const p3 = b.run({ action: 'read', tabId: 2 });
    await tick();
    expect(s.actions().map((m) => (m.params as { tabId: number }).tabId)).toEqual([1, 2]);
    answer(b, s, 0, { text: 'one' });
    await tick();
    expect(s.actions()).toHaveLength(3);
    answer(b, s, 1, { text: 'two' });
    answer(b, s, 2, { text: 'three' });
    expect(await Promise.all([p1, p2, p3])).toEqual([{ text: 'one' }, { text: 'three' }, { text: 'two' }]);
  });

  it('rejects pending requests when the extension disconnects', async () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const s = new FakeSocket();
    hello(b, s);
    const p = b.run({ action: 'read', tabId: 1 });
    await tick();
    b.handleClose(s);
    await expect(p).rejects.toMatchObject({ code: 'disconnected' });
    expect(b.status()).toEqual({ connected: false, tabs: [] });
  });

  it('replaces an old connection with a new one', async () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const a = new FakeSocket();
    const c = new FakeSocket();
    hello(b, a);
    const p = b.run({ action: 'read', tabId: 1 });
    await tick();
    hello(b, c);
    expect(a.closed).toBe(4000);
    await expect(p).rejects.toMatchObject({ code: 'disconnected' });
    b.handleClose(a);
    expect(b.status().connected).toBe(true);
  });

  it('refuses password fields without asking anyone', async () => {
    let asked = 0;
    const broker = new PermissionBroker(new Store(':memory:'), async () => {
      asked++;
      return true;
    });
    const b = new BrowserBridge({ bridgeToken: TOKEN, broker });
    hello(b, new FakeSocket());
    for (const selector of ['input[type=password]', '#login-password', 'input[name="pwd"]', 'input[autocomplete=cvv]']) {
      await expect(b.run({ action: 'type', tabId: 1, selector, text: 'x' })).rejects.toMatchObject({ code: 'refused' });
    }
    expect(asked).toBe(0);
    expect(targetsPasswordField('input[name=email]')).toBe(false);
    expect(targetsPasswordField('#passport-number')).toBe(false);
  });

  it('classifies click/type by ownership and content', () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const s = new FakeSocket();
    hello(b, s);
    tabsMsg(b, s, [
      { id: 1, url: 'https://a.com', title: 'a', owned: true },
      { id: 2, url: 'https://b.com', title: 'b', owned: false }
    ]);
    expect(b.classify({ action: 'navigate', url: 'https://x.com' })).toBe('automatic');
    expect(b.classify({ action: 'read', tabId: 2 })).toBe('automatic');
    expect(b.classify({ action: 'screenshot', tabId: 2 })).toBe('automatic');
    expect(b.classify({ action: 'click', tabId: 1, text: 'Next' })).toBe('automatic');
    expect(b.classify({ action: 'click', tabId: 1, text: 'Place order' })).toBe('controlled');
    expect(b.classify({ action: 'click', tabId: 2, text: 'Next' })).toBe('controlled');
    expect(b.classify({ action: 'click', tabId: 99, selector: 'a' })).toBe('controlled');
    expect(b.classify({ action: 'type', tabId: 1, selector: '#q', text: 'cats' })).toBe('automatic');
    expect(b.classify({ action: 'type', tabId: 1, selector: '#q', text: '4242 4242 4242 4242' })).toBe('controlled');
    expect(b.classify({ action: 'type', tabId: 1, selector: '#q', text: 'sk-abcdefghijklmnop1234' })).toBe('controlled');
    expect(b.classify({ action: 'type', tabId: 2, selector: '#q', text: 'cats' })).toBe('controlled');
    expect(b.classify({ action: 'close', tabId: 2 })).toBe('controlled');
    expect(looksSensitive('4242 4242 4242 4241')).toBe(false);
    expect(looksSensitive('call 555 1234')).toBe(false);
  });

  it('gates controlled actions through the broker and never leaks typed text', async () => {
    const store = new Store(':memory:');
    const seen: unknown[] = [];
    let allow = false;
    const broker = new PermissionBroker(store, async (r) => {
      seen.push(r.action);
      return allow;
    });
    const b = new BrowserBridge({ bridgeToken: TOKEN, broker });
    const s = new FakeSocket();
    hello(b, s);
    tabsMsg(b, s, [{ id: 2, url: 'https://b.com/x', title: 'b', owned: false }]);
    await expect(b.run({ action: 'type', tabId: 2, selector: '#q', text: 'hello secret-ish' })).rejects.toMatchObject({ code: 'denied' });
    expect(s.actions()).toHaveLength(0);
    expect(JSON.stringify(seen)).not.toContain('hello secret-ish');
    expect(JSON.stringify(seen)).toContain('b.com');
    allow = true;
    const p = b.run({ action: 'type', tabId: 2, selector: '#q', text: 'hi', submit: true });
    await tick();
    expect(s.actions()[0]?.params).toMatchObject({ action: 'type', text: 'hi', submit: true });
    answer(b, s, 0, { typed: 2 });
    expect(await p).toEqual({ typed: 2 });
  });

  it('denies controlled actions when no broker is configured', async () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const s = new FakeSocket();
    hello(b, s);
    await expect(b.run({ action: 'click', tabId: 5, text: 'Go' })).rejects.toMatchObject({ code: 'denied' });
  });

  it('answers pings and accepts pushed tab lists', () => {
    const b = new BrowserBridge({ bridgeToken: TOKEN });
    const s = new FakeSocket();
    hello(b, s);
    b.handleMessage(s, JSON.stringify({ method: 'browser.ping' }));
    expect(s.sent.at(-1)?.method).toBe('browser.pong');
    tabsMsg(b, s, [{ id: 3, url: 'https://c.com', title: 'c', owned: true }, { nope: 1 }]);
    expect(b.status().tabs).toHaveLength(1);
    b.handleMessage(s, 'not json');
    expect(s.sent.at(-1)?.error).toBe('invalid json');
  });
});
