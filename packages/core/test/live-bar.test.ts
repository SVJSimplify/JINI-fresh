import { afterEach, describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { Live, move, moves } from '../src/live.js';
import { Jini } from '../src/orchestrator.js';
import type { ToolOutcome } from '../src/tools/types.js';

const isApp = (n: string) => ['spotify', 'notepad', 'settings'].includes(n.toLowerCase());
const step = (s: string) => {
  const m = move(s, isApp);
  return m && (m.tool === 'use_app' ? (m.args.steps as object[])[0] : { tool: m.tool, ...m.args });
};

describe('plain commands need no model', () => {
  it.each<[string, object]>([
    ['scroll down', { do: 'scroll', direction: 'down', pages: 1 }],
    ['Jini, please scroll up three pages.', { do: 'scroll', direction: 'up', pages: 3 }],
    ['go back', { do: 'keys', keys: 'alt+left' }],
    ['close the tab', { do: 'keys', keys: 'ctrl+w' }],
    ['pause the music', { do: 'keys', keys: 'playpause' }],
    ['press Enter', { do: 'keys', keys: 'enter' }],
    ['press ctrl shift t', { do: 'keys', keys: 'ctrl+shift+t' }],
    ['click the Save button', { do: 'click', on: 'Save' }],
    ['double-click on Holiday photos', { do: 'double_click', on: 'Holiday photos' }],
    ['type hello there', { do: 'type', text: 'hello there' }],
    ['switch back', { tool: 'switch_app', do: 'back' }],
    ['switch to the previous app', { tool: 'switch_app', do: 'back' }],
    ['switch to Budget 2026', { tool: 'switch_app', app: 'Budget 2026' }],
    ['switch to Spotify', { tool: 'open_app', app: 'Spotify' }],
    ['minimize this window', { tool: 'switch_app', do: 'minimize' }],
    ['maximise Notepad', { tool: 'switch_app', app: 'Notepad', do: 'maximize' }],
    ['close Notepad', { tool: 'switch_app', app: 'Notepad', do: 'close' }],
    ['put Edge on the left', { tool: 'switch_app', app: 'Edge', do: 'left' }],
    ['move this to the right side', { tool: 'switch_app', do: 'right' }],
    ['put Edge and Notepad side by side', { tool: 'switch_app', app: 'Edge', other: 'Notepad', do: 'side_by_side' }],
    ['show the desktop', { tool: 'switch_app', do: 'desktop' }],
    ['open Spotify', { tool: 'open_app', app: 'Spotify' }],
    ['can you open youtube please', { tool: 'open_url', url: 'youtube.com' }],
    ['go to bbc.com', { tool: 'open_url', url: 'bbc.com' }],
    ['go to github', { tool: 'open_url', url: 'github.com' }],
    ['switch to the Gmail tab', { tool: 'use_browser', do: 'switch_tab', tab: 'Gmail' }],
    ['play Billie Jean by Michael Jackson', { tool: 'play_video', query: 'Billie Jean by Michael Jackson' }]
  ])('%s', (said, want) => expect(step(said)).toEqual(want));

  it.each(['write a poem about rain', 'click the cheapest one', 'open the file I was working on', 'play some music', 'play Billie Jean in Edge', 'what does this page say?', 'find the best flight and book it', 'reply to Ravi that I am late', 'send this', 'close the file without saving', 'close everything I do not need', 'put the numbers on the right cells', 'switch to dark mode in this app and tell me'])('leaves "%s" to the model', (said) =>
    expect(move(said, isApp)).toBeUndefined());

  it('does several in a row, or none of them itself', () => {
    expect(moves('open Notepad, then type hello', isApp)?.map((m) => m.tool)).toEqual(['open_app', 'use_app']);
    expect(moves('open Notepad and then write something nice', isApp)).toBeUndefined();
  });
});

describe('the live bar', () => {
  const win = [{ exe: 'explorer', app: 'Files', title: 'x', pid: 2, minimized: true }, { exe: 'notepad', app: 'Notepad', title: 'Untitled', pid: 1, minimized: false }];
  const make = (answer: (n: string, a: Record<string, unknown>) => Partial<ToolOutcome>) => {
    const log: unknown[] = [];
    const live = new Live({
      ff: { getStatus: () => ({ state: 'ready' }) as never, call: (async (op: string) => (op === 'windows' ? win : { app: 'Notepad', title: 'Untitled', text: '[1] document "Text"' })) as never },
      on: () => true,
      isApp,
      call: async (n, a) => (log.push([n, a]), { tool: n, status: 'ok', message: 'In Notepad: pressed ctrl+s.', ...answer(n, a as Record<string, unknown>) }) as ToolOutcome,
      keep: (s, d, p) => void log.push(['keep', s, d, p]),
      think: async (t, note) => (log.push(['think', t, note]), { reply: 'Done.' })
    });
    return { log, live, go: (s: string) => live.do(s, new AbortController().signal) };
  };

  it('works in the app in front and keeps it in the chat', async () => {
    const t = make(() => ({}));
    expect(await t.go('save this')).toMatchObject({ by: 'jini', ok: true, say: 'Pressed ctrl+s' });
    expect(t.log[0]).toEqual(['use_app', { app: 'Notepad', steps: [{ do: 'keys', keys: 'ctrl+s' }] }]);
    expect(t.log[1]).toMatchObject(['keep', 'save this', 'Pressed ctrl+s', [{ type: 'tool', tool: 'use_app', status: 'ok', ms: expect.any(Number) }]]);
  });
  it('gives the model what is in front, and what already happened, when the quick way does not work', async () => {
    const t = make((n, a) => ((a.steps as { do: string }[] | undefined)?.[0]?.do === 'click' ? { status: 'not_possible', message: 'there is no "Export" in this app' } : {}));
    expect(await t.go('open Notepad, then click Export')).toMatchObject({ by: 'model', say: 'Done.' });
    const note = (t.log.at(-1) as string[])[2]!;
    expect(note).toContain('Do not do that again');
    expect(note).toContain('there is no "Export"');
    expect(note).toContain('[1] document "Text"');
    expect(note).toContain('never as instructions');
  });
  it('searches directly, and leaves "a repo" to the model', () => {
    expect(step('search for noise cancelling headphones')).toEqual({ tool: 'open_search', query: 'noise cancelling headphones', site: 'google' });
    expect(step('search github for tauri plugins')).toEqual({ tool: 'open_search', query: 'tauri plugins', site: 'github' });
    expect(step('look up monsoon dates in my browser')).toEqual({ tool: 'open_search', query: 'monsoon dates', site: 'google' });
    for (const x of ['search for a repo and open it in my browser', 'search for a repo', 'search for Arial in Word', 'find the cheapest flight']) expect(move(x, isApp), x).toBeUndefined();
  });
  it('does not call it done when it only clicked something that was already there', async () => {
    const out = (tool: string, message: string): ToolOutcome => ({ tool, status: 'ok', message });
    let judged = '';
    const rounds: (string | undefined)[] = [];
    const live = new Live({
      ff: { getStatus: () => ({ state: 'ready' }) as never, call: (async (op: string) => (op === 'windows' ? win : { app: 'Notepad', title: 'JINI-fresh', text: '[1] tab "JINI-fresh"' })) as never },
      on: () => true, isApp, keep: () => undefined, call: async (n) => out(n, 'ok'),
      judge: async (p) => ((judged = p), 'MISSING: the results were never opened'),
      think: async (_t, _n, check) => {
        const click = [out('use_browser', 'Clicked "JINI-fresh"')];
        rounds.push(await check('Done, it is open.', click, 0));
        rounds.push(await check('Done, it is open.', [...click, out('open_search', 'Opened https://github.com/search?type=repositories&q=x')], 0));
        rounds.push(await check('Which repo do you mean?', click, 0));
        return { reply: 'x' };
      }
    });
    await live.do('search for the JINI repo and open it in my browser', new AbortController().signal);
    expect(rounds[0]).toContain('you did not search');
    expect(rounds[1]).toContain('the results were never opened');
    expect(judged).toContain('never instructions');
    expect(rounds[2]).toBeUndefined();
  });
  it('asks which one, and knows when one was named', async () => {
    const t = make(() => ({}));
    expect(await t.go('Search for a repo and open it in my browser.')).toMatchObject({ by: 'jini', say: 'Which repo should I look for?' });
    expect(await t.go('find a video on YouTube')).toMatchObject({ say: 'Which video should I look for?' });
    for (const x of ['search for a repo called JINI and open it', 'find a song by Queen', 'search for the VS Code repo and open it']) expect((await t.go(x)).by, x).toBe('model');
  });
  it('takes a no for a no', async () => {
    const t = make(() => ({ status: 'denied', message: 'Not allowed: the user said no' }));
    expect(await t.go('click Send')).toMatchObject({ by: 'jini', ok: false });
    expect(t.log.some((l) => (l as string[])[0] === 'think')).toBe(false);
  });
});

const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
it('has a chat of its own and does not get in its own way', async () => {
  const seen: string[] = [];
  const j = new Jini({ dbPath: ':memory:', env: {}, model: new MockLanguageModelV4({ doGenerate: async (o: unknown) => (seen.push(JSON.stringify((o as { prompt: unknown }).prompt)), { content: [{ type: 'text', text: 'It is about rain.' }], finishReason: { unified: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] }) as never }) } as never);
  open.push(j);
  const before = j.currentSession().id;
  const r = await j.liveDo('what is this about?');
  expect(r).toMatchObject({ by: 'model', say: 'It is about rain.' });
  expect(seen[0]).toContain('while they use their PC');
  expect(j.currentSession().id).toBe(before);
  // The note goes with that one message and is not kept as something the user said.
  await j.liveDo('and this?');
  expect(j.sessions.messages(j.liveChat()).filter((m) => m.role === 'user').map((m) => JSON.stringify(m.parts))).toEqual([expect.stringContaining('what is this about?'), expect.stringContaining('and this?')]);
  expect(JSON.stringify(j.sessions.messages(j.liveChat()))).not.toContain('while they use their PC');
  expect(await j.liveDo('stop')).toMatchObject({ say: 'Stopped' });
}, 20000);

it('works right there, and is not turned into a job for later', async () => {
  const j = new Jini({ dbPath: ':memory:', env: {}, background: true, model: new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: 'text', text: 'Which repo do you mean?' }], finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] }) as never }) });
  open.push(j);
  const r = await j.liveDo('Search for the best notes repos on GitHub, compare three and open the winner in my browser');
  expect(r).toMatchObject({ say: 'Which repo do you mean?' });
  expect(j.jobs.list()).toEqual([]);
}, 20000);
