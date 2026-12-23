import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppIndex, findAppTool } from '../src/apps.js';
import { Fabric } from '../src/fabric.js';
import { AppProblem, cameraTool } from '../src/freefall.js';
import { MemoryGraph } from '../src/memory.js';
import { PermissionBroker } from '../src/permissions.js';
import { hitList, pageText, readHits, SearchRefused, WebSearch } from '../src/search.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';
import { builtinTools, type BuiltinDeps } from '../src/tools/builtin.js';
import type { ToolReturn } from '../src/tools/types.js';
import { bestVideo, Browsers, PageCheck, pageTitle, readVideos, sameTitle, videoId, videoIdsIn, type OpenWindow } from '../src/web.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const text = (r: ToolReturn) => (r.status === 'ok' ? r.say : r.reason);
const ctx = () => ({ signal: new AbortController().signal, actor: 'jini', origin: 'user' as const, sessionId: 's1' });
const page = (body: string, status = 200) => async () => ({ ok: status < 400, status, text: async () => body });

const APPS = ['Camera', 'Photos', 'Microsoft Edge', 'Google Chrome', 'Visual Studio Code', 'Visual Studio 2022', 'Spotify', 'Paint', 'Uninstall Spotify', 'Python 3.12 Module Docs', 'Calculator', 'Clock', 'Notepad'].map((name) => ({ name, path: `C:\\x\\${name}`, launch: `C:\\menu\\${name}.lnk` }));

function index(apps: { name: string; path: string; launch?: string }[] = APPS) {
  const db = new DatabaseSync(':memory:');
  const fabric = new Fabric(db, new MemoryGraph(db), new SessionStore(db));
  const box = { apps, reads: 0, now: 1_000_000 };
  const i = new AppIndex(fabric, { run: async () => (box.reads++, { ok: true, result: box.apps }) }, () => box.now);
  return { i, fabric, box };
}

describe('app index', () => {
  it('finds apps by the names people use, and says when it is not sure', async () => {
    const { i } = index();
    await i.refresh();
    const name = (q: string) => {
      const r = i.lookup(q);
      return 'app' in r ? r.app.name : r.close.map((a) => a.name);
    };
    expect(i.list().map((a) => a.name)).not.toContain('Uninstall Spotify');
    expect(i.list().map((a) => a.name)).not.toContain('Python 3.12 Module Docs');
    for (const [q, want] of [['webcam', 'Camera'], ['the camera app', 'Camera'], ['photos', 'Photos'], ['edge', 'Microsoft Edge'], ['vscode', 'Visual Studio Code'], ['VS Code', 'Visual Studio Code'], ['calc', 'Calculator'], ['spotfy', 'Spotify'], ['timer', 'Clock']]) expect(name(q!), q).toBe(want);
    expect(name('visual studio')).toEqual(['Visual Studio 2022', 'Visual Studio Code']);
    expect(name('blender')).toEqual([]);
  });

  it('prefers the one that is used when two fit', async () => {
    const { i, fabric } = index();
    await i.refresh();
    fabric.used('app:visualstudiocode');
    expect(i.lookup('visual studio')).toMatchObject({ app: { name: 'Visual Studio Code' } });
  });

  it('looks again once for an app installed just now, and keeps what it learned about the others', async () => {
    const { i, fabric, box } = index();
    await i.refresh();
    fabric.note('app:spotify', 'Search opens with ctrl+k');
    box.apps = [...APPS, { name: 'Blender 4.5', path: 'b', launch: 'b.lnk' }];
    expect(await i.find('blender')).toEqual({ close: [] });
    box.now += 60000;
    expect(await i.find('blender')).toMatchObject({ app: { name: 'Blender 4.5' } });
    expect(box.reads).toBe(2);
    expect(fabric.get('app:spotify')!.note).toContain('ctrl+k');
    box.apps = [];
    await i.refresh();
    expect(i.list().length).toBeGreaterThan(5);
  });

  it('notices a new Start menu entry by itself', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'menu-'));
    const { i, box } = index();
    i.watch(dir, 40);
    writeFileSync(join(dir, 'New.lnk'), '');
    await expect.poll(() => box.reads, { timeout: 3000 }).toBe(1);
    i.stop();
    rmSync(dir, { recursive: true });
  });

  it('answers what is installed for a purpose', async () => {
    const { i, fabric } = index();
    await i.refresh();
    expect(text(await findAppTool(i, fabric).run({ query: 'music' }, ctx()))).toContain('Spotify');
    expect(text(await findAppTool(i, fabric).run({ query: 'blender' }, ctx()))).toContain('None of the');
  });
});

describe('web search', () => {
  const ddg = '<a class="result__a" href="https://a.example/">A</a><a class="result__snippet">about a</a>';

  it('tells a refusal from an empty answer', async () => {
    const robot = new WebSearch({ webFetch: page('<form id="challenge-form">bots use DuckDuckGo too</form>', 202), services: false });
    await expect(robot.search('x')).rejects.toThrow(SearchRefused);
    await expect(robot.search('x')).rejects.toThrow(/took me for a robot/);
    expect(await new WebSearch({ webFetch: page('<html>No results</html>'), services: false }).search('x')).toEqual({ by: 'DuckDuckGo', results: [] });
  });

  it('reads both ways the services write results, and hands over all of them', () => {
    const exa = [1, 2, 3, 4, 5].map((n) => `Title: Page ${n}\nURL: https://e.example/${n}\nPublished Date: 2026-01-01\nHighlights:\n${'words '.repeat(200)}`).join('\n\n');
    const hits = readHits(exa);
    expect(hits).toHaveLength(5);
    expect(hits[0]).toMatchObject({ title: 'Page 1', url: 'https://e.example/1' });
    expect(hits[0]!.snippet).not.toContain('Published');
    const list = hitList({ by: 'Exa', results: hits });
    expect(list).toContain('https://e.example/5');
    expect(list.length).toBeLessThan(3000);
    expect(readHits(JSON.stringify({ results: [{ url: 'https://p.example', title: 'P', excerpts: ['one', 'two'] }] }))).toEqual([{ title: 'P', url: 'https://p.example', snippet: 'one two' }]);
  });

  it('asks the services first, sends the key as a header, and falls back when they refuse', async () => {
    const seen: { url: string; key: string | null; body: string }[] = [];
    let refuse = false;
    const serviceFetch = (async (url: string | URL, init?: RequestInit) => {
      if (init?.method !== 'POST') return new Response('', { status: 405 });
      const m = JSON.parse(String(init.body)) as { id?: number; method: string };
      seen.push({ url: String(url), key: new Headers(init.headers).get('x-api-key'), body: String(init.body) });
      if (refuse) return new Response('limit', { status: 429 });
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } } : { content: [{ type: 'text', text: 'Title: T\nURL: https://t.example\nText: hello' }] };
      return m.id === undefined ? new Response(null, { status: 202 }) : new Response(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const s = new WebSearch({ webFetch: page(ddg), serviceFetch, keys: () => ({ exa: 'k1' }) });
    expect(await s.search('tea')).toEqual({ by: 'Exa', results: [{ title: 'T', url: 'https://t.example', snippet: 'hello' }] });
    expect(seen.every((x) => x.url === 'https://mcp.exa.ai/mcp' && x.key === 'k1')).toBe(true);
    refuse = true;
    expect((await s.search('tea')).by).toBe('DuckDuckGo');
    const n = seen.length;
    await s.search('tea');
    expect(seen.length).toBe(n);
  });

  it('starts a page with what it says, not with its menus', () => {
    const menu = '<ul>' + ['Deutsch', 'English', 'Suomi'].map((x) => `<li><a href="/x">${x}</a></li>`).join('') + '</ul>';
    const t = pageText(`<main>${menu.repeat(30)}<p>Billie Jean is a song by <a href="/mj">Michael Jackson</a>. ${'It was released in 1983. '.repeat(30)}</p></main>`);
    expect(t.startsWith('Billie Jean is a song by Michael Jackson')).toBe(true);
    expect(t).not.toContain('Suomi');
  });

  it('never sends an address on this PC to a service', async () => {
    const s = new WebSearch({ webFetch: page('', 500), serviceFetch: (async () => { throw new Error('must not be called'); }) as typeof fetch });
    await expect(s.read('http://192.168.1.1/', true)).rejects.toThrow('error 500');
  });
});

describe('videos', () => {
  const html = (v: [string, string, string][]) => `<script>var ytInitialData = ${JSON.stringify({ a: { b: v.map(([videoId, title, ch]) => ({ videoRenderer: { videoId, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: ch }] }, lengthText: { simpleText: '4:56' } } })) } })};</script>`;
  const JEAN: [string, string, string][] = [['kOnzy4Tj7kI', 'Billie Jean (Karaoke Version)', 'Sing King'], ['Zi_XLOBDo_Y', 'Michael Jackson - Billie Jean (Official Video)', 'michaeljacksonVEVO'], ['lIFqyhjsyn4', 'Michael Jackson - Billie Jean (Live 1983)', 'MJ']];

  it('picks the real one, not a karaoke or live version, and admits when nothing fits', () => {
    const found = readVideos(html(JEAN));
    expect(found).toHaveLength(3);
    expect(bestVideo('play Billie Jean by Michael Jackson', found)!.id).toBe('Zi_XLOBDo_Y');
    expect(bestVideo('Billie Jean karaoke', found)!.id).toBe('kOnzy4Tj7kI');
    expect(bestVideo('Bohemian Rhapsody Queen', found)).toBeUndefined();
  });

  it('reads links and window titles', () => {
    expect(videoId('https://youtu.be/Zi_XLOBDo_Y?t=3')).toBe('Zi_XLOBDo_Y');
    expect(videoId('https://www.youtube.com/results?search_query=x')).toBeUndefined();
    expect(videoIdsIn('see https://www.youtube.com/watch?v=Zi_XLOBDo_Y and more')).toEqual(['Zi_XLOBDo_Y']);
    expect(pageTitle('(3) Billie Jean - YouTube - Work - Microsoft\u200b Edge')).toBe('Billie Jean - YouTube');
    expect(sameTitle('Michael Jackson - Billie Jean (Official Vid…', 'Michael Jackson - Billie Jean (Official Video)')).toBe(true);
    expect(sameTitle('PSY - GANGNAM STYLE', 'Michael Jackson - Billie Jean (Official Video)')).toBe(false);
  });

  function tools(o: { windows: OpenWindow[]; media?: unknown[]; look?: string; ready?: boolean }) {
    const opened: string[] = [];
    let shown = false;
    const ops: string[] = [];
    const ff = {
      getStatus: () => ({ state: o.ready === false ? 'stopped' : 'ready' }) as never,
      call: async (op: string) => {
        ops.push(op);
        if (op === 'windows') return shown ? o.windows : [];
        if (op === 'media') return o.media ?? [];
        return { text: o.look ?? '' };
      }
    };
    const deps = {
      launcher: async (t: string) => void (opened.push(t), (shown = true)),
      customLauncher: true,
      browser: { status: () => ({ connected: false, tabs: [] }) },
      webFetch: async (u: string) => ({ ok: true, status: 200, text: async () => (u.includes('oembed') ? JSON.stringify({ title: 'PSY - GANGNAM STYLE', author_name: 'officialpsy' }) : html(JEAN)) }),
      search: { search: async () => ({ by: 'x', results: [] }) },
      page: new PageCheck(ff as never, 5),
      videoKnown: (id: string) => id === 'Zi_XLOBDo_Y',
      mayPress: () => true
    } as unknown as BuiltinDeps;
    const list = builtinTools(deps);
    const run = (name: string, args: unknown) => {
      const t = list.find((x) => x.name === name)!;
      return t.run(t.args.parse(args) as never, ctx());
    };
    return { run, opened, ops };
  }
  const win = (title: string): OpenWindow => ({ app: 'Edge', title, exe: 'msedge', pid: 7, front: true });

  it('says it plays only when it does', async () => {
    const title = 'Michael Jackson - Billie Jean (Official Video) - YouTube - Microsoft Edge';
    const a = tools({ windows: [win(title)], media: [{ app: 'MSEdge', title: 'Michael Jackson - Billie Jean (Official Video)', artist: '', state: 'playing' }] });
    expect(text(await a.run('play_video', { query: 'Billie Jean Michael Jackson' }))).toMatch(/^Playing "Michael Jackson - Billie Jean \(Official Video\)"/);
    expect(a.opened).toEqual(['https://www.youtube.com/watch?v=Zi_XLOBDo_Y']);
    const b = tools({ windows: [win(title)], look: '[12] button "Pause keyboard shortcut k"' });
    expect(text(await b.run('play_video', { query: 'Billie Jean' }))).toMatch(/^Playing/);
    const none = tools({ windows: [], ready: false });
    expect(text(await none.run('play_video', { query: 'Billie Jean' }))).toContain('do not know whether it is playing');
  });

  it('says so when YouTube wants a sign-in', async () => {
    const t = tools({ windows: [win('Michael Jackson - Billie Jean (Official Video) - YouTube')], look: '"Sign in to confirm you’re not a bot"' });
    expect(text(await t.run('play_video', { query: 'Billie Jean' }))).toContain('asks the user to sign in first');
  }, 15000);

  it('presses Play once when it is paused, and is honest when that does not help', async () => {
    const c = tools({ windows: [win('Michael Jackson - Billie Jean (Official Video) - YouTube')], look: '[12] button "Play (k)"' });
    const p = new PageCheck({ getStatus: () => ({ state: 'ready' }), call: async (op: string) => (c.ops.push(op), op === 'media' ? [] : { text: '[12] button "Play (k)"' }) } as never, 5);
    expect(await p.plays(win('x'), 'Billie Jean', true, undefined, 1500)).toBe('paused');
    expect(c.ops.filter((x) => x === 'act')).toHaveLength(1);
  });

  it('will not open a video link that came from nowhere, and says what it really is', async () => {
    const t = tools({ windows: [] });
    const r = await t.run('open_url', { url: 'https://www.youtube.com/watch?v=9bZkp7q19f0' });
    expect(r.status).toBe('not_possible');
    expect(text(r)).toContain('GANGNAM STYLE');
    expect(t.opened).toEqual([]);
    expect((await t.run('open_url', { url: 'https://www.youtube.com/watch?v=Zi_XLOBDo_Y' })).status).toBe('ok');
  }, 15000);

  it('the browser the user named counts even when the model leaves it out', async () => {
    const run = (said: string, args: object = {}) => {
      const picked: unknown[] = [];
      const deps = { launcher: async () => void picked.push('default'), browser: { status: () => ({ connected: false }) }, browsers: { pick: (b?: string, p?: string) => (picked.push([b, p]), { problem: 'stop here' }) }, asked: () => said } as unknown as BuiltinDeps;
      const t = builtinTools(deps).find((x) => x.name === 'open_url')!;
      return Promise.resolve(t.run(t.args.parse({ url: 'wikipedia.org', ...args }) as never, ctx())).then(() => picked[0]);
    };
    expect(await run('open wikipedia in my Edge browser')).toEqual(['edge', undefined]);
    expect(await run('open wikipedia in Edge', { browser: 'chrome' })).toEqual(['chrome', undefined]);
    expect(await run('open the edge cases page of the wiki')).toBe('default');
    expect(await run('open it in Edge and then in Chrome')).toBe('default');
  });

  it('says what the window shows after opening a page', async () => {
    const t = tools({ windows: [win('Sign in to your account - Work - Microsoft Edge')] });
    expect(text(await t.run('open_url', { url: 'outlook.com' }))).toContain('The window shows "Sign in to your account"');
  });
});

describe('browser profiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'pc-'));
  const put = (p: string, body: string) => (mkdirSync(join(root, p, '..'), { recursive: true }), writeFileSync(join(root, p), body));
  put('pf/Microsoft/Edge/Application/msedge.exe', '');
  put('pf/Google/Chrome/Application/chrome.exe', '');
  put('local/Microsoft/Edge/User Data/Local State', JSON.stringify({ profile: { info_cache: { Default: { name: 'Personal', user_name: 'me@example.com' }, 'Profile 1': { name: 'Work' } } } }));
  put('local/Google/Chrome/User Data/Local State', JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }));
  const b = new Browsers({ ProgramFiles: join(root, 'pf'), LOCALAPPDATA: join(root, 'local') });

  it('finds the one that is meant and asks when it cannot tell', () => {
    expect(b.pick('edge', 'work')).toMatchObject({ args: ['--profile-directory=Profile 1'], label: 'Edge, profile Work' });
    expect(b.pick(undefined, 'Chrome Work')).toMatchObject({ label: 'Chrome, profile Work' });
    expect(b.pick('edge')).toMatchObject({ args: [], label: 'Edge' });
    expect(b.pick(undefined, 'work')).toMatchObject({ problem: expect.stringContaining('More than one') });
    expect(b.pick('edge', 'another')).toMatchObject({ problem: expect.stringContaining('Edge Personal, Edge Work') });
    expect(b.pick('brave')).toMatchObject({ problem: expect.stringContaining('not installed') });
    expect(JSON.stringify(b.pick('edge', 'another'))).not.toContain('example.com');
  });
});

describe('camera', () => {
  const run = async (answer: boolean, has = true) => {
    const ops: string[] = [];
    const asked: string[] = [];
    const ff = { call: async (op: string) => (ops.push(op), op === 'camera' ? (has ? { cameras: ['HD Webcam'] } : Promise.reject(new AppProblem('There is no camera on this PC'))) : { path: 'C:\\Users\\a\\Pictures\\Jini\\p.jpg', shown: true }) };
    const r = await cameraTool(ff as never, { request: async (a) => (asked.push(a.type), { approved: answer, risk: 'controlled', reason: 'test' }) }).run({}, ctx());
    return { r, ops, asked };
  };

  it('asks before every photo, and takes none after a no', async () => {
    expect(await run(true)).toMatchObject({ r: { status: 'ok', say: expect.stringContaining('p.jpg') }, ops: ['camera', 'photo'], asked: ['camera.photo'] });
    expect(await run(false)).toMatchObject({ r: { status: 'denied' }, ops: ['camera'] });
    expect(await run(true, false)).toMatchObject({ r: { status: 'not_possible', reason: expect.stringContaining('no camera') }, asked: [] });
  });

  it('a general rule never covers it, only "always allow" on this very question', async () => {
    let n = 0;
    let always = false;
    const broker = new PermissionBroker(new Store(':memory:'), async () => (n++, { approved: true, always }));
    broker.addRule({ tool: '*', effect: 'allow' });
    for (let i = 0; i < 3; i++) await broker.request({ type: 'camera.photo', description: 'Take one photo', params: {} }, 'jini', 'controlled');
    expect(n).toBe(3);
    always = true;
    for (let i = 0; i < 3; i++) await broker.request({ type: 'camera.photo', description: 'Take one photo', params: {} }, 'jini', 'controlled');
    expect(n).toBe(4);
  });
});
