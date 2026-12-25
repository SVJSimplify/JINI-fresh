import http from 'node:http';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OwnBrowser, pageText, type Doing, type Frame, type PageNow } from '../src/own-browser.js';
import { PermissionBroker } from '../src/permissions.js';
import { Store } from '../src/store.js';
import type { ToolCtx, ToolReturn } from '../src/tools/types.js';

const exe = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));
const PAGES: Record<string, string> = {
  '/': `<title>Shop</title><h1>Lamps</h1><p>All prices in <b>rupees</b>.</p><form action="/find"><input name="q" aria-label="Search"><input type="password" aria-label="Password"><input autocomplete="cc-number" aria-label="Card"><button>Go</button></form>
    <a href="/lamp">Desk lamp</a> <a href="/new" target="_blank">New tab</a> <button onclick="alert('Hello there');document.title='Clicked'">Say hello</button> <label><input type="checkbox" id="c"> Only in stock</label> <button onclick="document.body.append('Sent it')">Send message</button> <a href="http://10.0.0.1/admin">Router</a>`,
  '/find': '<title>Results</title><p id=r></p><script>r.textContent="Results for "+new URLSearchParams(location.search).get("q")</script>',
  '/lamp': '<title>Desk lamp</title><h2>Desk lamp</h2><p>1,299 rupees</p>',
  '/new': '<title>Fresh</title><p>I am the new tab</p>'
};

describe('page as text', () => {
  it('numbers what can be used and keeps the reading order', () => {
    const n = (nodeId: string, role: string, name = '', childIds: string[] = [], x = {}) => ({ nodeId, role: { value: role }, name: { value: name }, childIds, backendDOMNodeId: Number(nodeId), parentId: nodeId === '1' ? undefined : '1', ...x });
    const r = pageText([n('1', 'RootWebArea', 'x', ['2', '3', '6']), n('2', 'heading', 'Lamps', []), n('3', 'paragraph', '', ['4', '5']), n('4', 'StaticText', 'Price'), n('5', 'StaticText', '1,299'), n('6', 'checkbox', 'In stock', [], { properties: [{ name: 'checked', value: { value: 'true' } }] })]);
    expect(r.text).toBe('# Lamps\nPrice 1,299\n[1] checkbox "In stock" (on)');
    expect(pageText([n('1', 'RootWebArea', 'x', ['2']), n('2', 'StaticText', 'Hello')], 'price').text).toContain('Nothing on the page fits');
  });
});

describe.skipIf(!exe)("Jini's own browser", () => {
  let site: http.Server;
  let at = '';
  let b: OwnBrowser;
  const asked: string[] = [];
  const doing: Doing[] = [];
  const pages: [string, PageNow | undefined][] = [];
  let yes = true;
  const ctx = (actor = 'jini'): ToolCtx => ({ signal: new AbortController().signal, actor, origin: 'user', sessionId: 's' });
  const use = (name: string, args: object, c = ctx()): Promise<ToolReturn> => b.tools().find((t) => t.name === name)!.run(args as never, c);
  const say = async (p: Promise<ToolReturn>) => (await p as { say?: string; reason?: string }).say ?? ((await p) as { reason: string }).reason;

  beforeAll(async () => {
    site = http.createServer((q, r) => {
      const p = PAGES[q.url!.split('?')[0]!];
      r.writeHead(p ? 200 : 404, { 'content-type': 'text/html' }).end(p ?? 'no');
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    at = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
    b = new OwnBrowser({ dataDir: mkdtempSync(join(tmpdir(), 'own-')), browsers: { exe: () => undefined }, broker: new PermissionBroker(new Store(':memory:'), async (r) => (asked.push(r.action.description), yes)), more: () => false, personal: () => false, onDoing: (d) => doing.push(d), onPage: (k, p) => pages.push([k, p]), test: { exe: exe!, args: ['--no-sandbox'], local: true } });
  });
  afterAll(() => (b.close(), site.close()));

  it('opens, reads, searches and follows links, without asking for ordinary things', async () => {
    const home = await say(use('web_open', { url: at }));
    expect(home).toContain('"Shop"');
    expect(home).toMatch(/# Lamps\nAll prices in rupees\s*\./);
    expect(home).toMatch(/\[\d+\] link "Desk lamp"/);
    expect(await say(use('web_use', { steps: [{ do: 'type', on: 'Search', text: 'lamp' }, { do: 'keys', keys: 'enter' }] }))).toContain('Results for lamp');
    expect(await say(use('web_use', { steps: [{ do: 'back' }, { do: 'click', on: 'Desk lamp' }] }))).toContain('1,299 rupees');
    expect(await say(use('web_open', { find: 'rupees' }))).toContain('1,299');
    expect(asked).toEqual([]);
  }, 60000);

  it('never fills in passwords or card numbers, and asks before it sends', async () => {
    await use('web_open', { url: at });
    for (const f of ['Password', 'Card']) expect(await say(use('web_use', { steps: [{ do: 'type', on: f, text: 'x' }] }))).toContain('Only the user fills those in');
    yes = false;
    expect(await use('web_use', { steps: [{ do: 'click', on: 'Send message' }] })).toMatchObject({ status: 'denied' });
    yes = true;
    expect(await say(use('web_use', { steps: [{ do: 'click', on: 'Send message' }] }))).toContain('Sent it');
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain('Click “Send message”');
  }, 60000);

  it('handles messages, checkboxes and new tabs', async () => {
    const r = await say(use('web_use', { steps: [{ do: 'click', on: 'Say hello' }] }));
    expect(r).toContain('The page showed a message: "Hello there"');
    expect(await say(use('web_use', { steps: [{ do: 'click', on: 'Only in stock' }] }))).toMatch(/checkbox "Only in stock" \(on\)/);
    await use('web_use', { steps: [{ do: 'click', on: 'New tab' }] });
    await expect.poll(async () => say(use('web_open', {})), { timeout: 5000 }).toContain('I am the new tab');
  }, 60000);

  it('can be watched live, two pages at once, with where it presses', async () => {
    const seen: Frame[] = [];
    const other: Frame[] = [];
    await use('web_open', { url: at });
    const stop = b.watch('s', (f) => seen.push(f), 20);
    const stop2 = b.watch('job:9', (f) => other.push(f), 20);
    await expect.poll(() => seen.length, { timeout: 8000 }).toBeGreaterThan(0);
    expect(seen[0]).toMatchObject({ key: 's', width: 1280, height: 800 });
    expect(Buffer.from(seen[0]!.jpeg, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8');
    // The other page is watched before it is there.
    await use('web_open', { url: `${at}/lamp` }, ctx('job:9'));
    await expect.poll(() => other.length, { timeout: 8000 }).toBeGreaterThan(0);
    const before = seen.length;
    doing.length = 0;
    await use('web_use', { steps: [{ do: 'click', on: 'Desk lamp' }] });
    await expect.poll(() => seen.length, { timeout: 8000 }).toBeGreaterThan(before);
    expect(doing.map((d) => d.say).filter((x) => x !== undefined)).toEqual(['Click “Desk lamp”', '']);
    expect(doing.find((d) => d.x)!.y).toBeLessThan(800);
    expect(pages.filter(([k]) => k === 's').at(-1)![1]).toMatchObject({ title: 'Desk lamp', url: `${at}/lamp`, held: false });
    // And it goes on after one page has led to another, several times.
    for (const url of [`${at}/new`, at, `${at}/lamp`]) {
      const n0 = seen.length;
      await use('web_open', { url });
      await expect.poll(() => seen.length, { timeout: 8000 }).toBeGreaterThan(n0);
    }
    stop();
    stop2();
    await new Promise((r) => setTimeout(r, 300));
    const n = seen.length;
    await use('web_open', { url: at });
    expect(seen.length).toBe(n);
  }, 60000);

  it('is taken over and given back, and Jini neither reads nor touches it meanwhile', async () => {
    await use('web_open', { url: at });
    await expect(b.hand('s', { do: 'text', text: 'x' })).rejects.toThrow('Take the page over first');
    const box = async (sel: string) => {
      const i = b as unknown as { live: { send(m: string, p: object, s: string): Promise<{ result: { value: { x: number; y: number } } }> }; tabs: Map<string, { session: string }> };
      return (await i.live.send('Runtime.evaluate', { expression: `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`, returnByValue: true }, i.tabs.get('s')!.session)).result.value;
    };
    expect(b.hold('s', true)).toBe(true);
    let read: string | undefined;
    const waiting = say(use('web_open', {})).then((x) => (read = x));
    const press = async (sel: string) => {
      const at2 = await box(sel);
      for (const type of ['move', 'down', 'up'] as const) await b.hand('s', { do: 'mouse', type, ...at2, button: 'left', clicks: 1 });
    };
    await press('input[type=password]');
    await b.hand('s', { do: 'text', text: 'hunter2' });
    await press('input[name=q]');
    for (const c of 'oil') for (const type of ['down', 'up'] as const) await b.hand('s', { do: 'key', type, key: c, code: `Key${c.toUpperCase()}`, vk: c.toUpperCase().charCodeAt(0), text: c });
    await new Promise((r) => setTimeout(r, 300));
    expect(read).toBeUndefined();
    expect(b.hold('s', false)).toBe(true);
    await waiting;
    expect(read).toContain('had taken over this page');
    expect(read).toContain('"Search" = "oil"');
    expect(read).not.toContain('hunter2');
    await expect(b.hand('s', { do: 'go', url: 'http://10.0.0.1/' })).rejects.toThrow('Take the page over');
    b.shut('s');
    expect(pages.at(-1)).toEqual(['s', undefined]);
  }, 60000);

  it('keeps jobs apart, and stays off the home network', async () => {
    await use('web_open', { url: `${at}/lamp` }, ctx('job:1'));
    await use('web_open', { url: `${at}/find?q=two` }, ctx('job:2 Scout'));
    expect(await say(use('web_open', {}, ctx('job:1')))).toContain('1,299 rupees');
    expect(await say(use('web_open', {}, ctx('job:2')))).toContain('Results for two');
    const strict = new OwnBrowser({ dataDir: mkdtempSync(join(tmpdir(), 'own-')), browsers: { exe: () => exe }, broker: {} as never, more: () => false, personal: () => false });
    const t = strict.tools()[0]!;
    for (const url of ['http://192.168.1.1/', at]) expect((await t.run({ url } as never, ctx())).status, url).toBe('not_possible');
    await expect(t.run({ url: 'file:///etc/passwd' } as never, ctx())).rejects.toThrow('only http(s)');
    expect(strict.state().running).toBe(false);
  }, 60000);
});
