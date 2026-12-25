import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { Jini } from '../src/orchestrator.js';
import { builtinTools, normalizeUrl } from '../src/tools/builtin.js';
import { ToolRegistry } from '../src/tools/registry.js';
import { BrowserError } from '../src/browser.js';

type Content = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: string };

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };

/** A fake model that plays back one response per step and records what it was sent. */
function scripted(steps: Content[][]) {
  const prompts: unknown[] = [];
  let i = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (opts) => {
      prompts.push(opts.prompt);
      const content = steps[Math.min(i++, steps.length - 1)]!;
      const calls = content.some((c) => c.type === 'tool-call');
      return { content, finishReason: { unified: calls ? 'tool-calls' : 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { model, prompts };
}

const call = (toolName: string, input: unknown, id = toolName): Content => ({ type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) });
const say = (text: string): Content => ({ type: 'text', text });

function makeJini(model: MockLanguageModelV4, approve = true) {
  const launched: string[] = [];
  const j = new Jini({
    dbPath: ':memory:',
    env: {},
    model,
    launcher: async (t) => void launched.push(t),
    webFetch: async () => ({ ok: true, status: 200, text: async () => '<html><body>Hello page</body></html>' }),
    approver: async () => approve
  });
  return { j, launched };
}

describe('tool registry', () => {
  const broker = { request: async () => ({ approved: true, risk: 'automatic' as const, reason: 'auto' }), audit: () => undefined };
  const deps = {
    launcher: async () => undefined,
    customLauncher: true,
    desktop: { run: async () => ({ ok: false as const, error: { code: 'UNSUPPORTED_PLATFORM', message: 'Windows only' } }) },
    browser: { run: async () => { throw new BrowserError('not_connected', 'browser extension not connected'); }, status: () => ({ connected: false, tabs: [] }) },
    webFetch: async () => ({ ok: true, status: 200, text: async () => '' }),
    workforce: { create: () => ({}) as never, findByName: () => undefined, remove: () => false },
    scheduler: { create: () => ({}) as never },
    capabilities: { searchDetailed: async () => ({ candidates: [], warnings: [] }), install: async () => ({}) as never },
    parseSearchResults: () => [],
    htmlToText: (h: string) => h
  };
  const reg = new ToolRegistry(broker as never);
  reg.registerAll(builtinTools(deps as never));
  const ctx = { signal: new AbortController().signal, actor: 'test', origin: 'user' as const };

  it('every tool has a summary, a doc and two examples that pass its own schema', () => {
    for (const name of reg.names()) {
      const t = reg.get(name)!;
      expect(t.summary.length, name).toBeGreaterThan(10);
      expect(t.doc.length, name).toBeGreaterThan(10);
      expect(t.examples.length, name).toBeGreaterThanOrEqual(2);
      for (const ex of t.examples) expect(t.args.safeParse(ex.call).success, `${name}: ${JSON.stringify(ex.call)}`).toBe(true);
    }
  });

  it('exports a JSON Schema per tool for the model', () => {
    const open = reg.catalog().find((c) => c.name === 'open_url')!;
    expect(open.parameters).toMatchObject({ type: 'object', properties: { url: { type: 'string' } } });
    expect(open.parameters).not.toHaveProperty('$schema');
  });

  it('rejects bad arguments with the usage doc and never runs the tool', async () => {
    const o = await reg.call('open_search', { query: '', site: 'myspace' }, ctx);
    expect(o.status).toBe('rejected_args');
    expect(o.message).toContain('How to use open_search');
    expect(o.message).toContain('Example:');
  });

  it('rejects unknown tools and extra fields', async () => {
    expect((await reg.call('hack_the_planet', {}, ctx)).status).toBe('unknown_tool');
    expect((await reg.call('open_url', { url: 'x.com', evil: 1 }, ctx)).status).toBe('rejected_args');
  });

  it('reports not_possible separately from failures', async () => {
    expect((await reg.call('list_windows', {}, ctx)).status).toBe('not_possible');
    expect((await reg.call('browser_tabs', {}, ctx)).status).toBe('not_possible');
  });

  it('normalizes urls and refuses other schemes', () => {
    expect(normalizeUrl('youtube')).toBe('https://www.youtube.com/');
    expect(normalizeUrl('github.com/x')).toBe('https://github.com/x');
    expect(() => normalizeUrl('file:///etc/passwd')).toThrow(/only http/);
  });
});

describe('agent loop', () => {
  it('opens the browser with one typed tool call and replies', async () => {
    const { model } = scripted([[call('open_url', {})], [say('Opened your browser.')]]);
    const { j, launched } = makeJini(model);
    const r = await j.handle('open the browser');
    expect(launched).toEqual(['https://www.google.com/']);
    expect(r.reply).toBe('Opened your browser.');
    expect(r.goal.plan[0]).toMatchObject({ title: 'open_url', status: 'done', outcome: 'ok' });
    j.close();
  });

  it('chains tools and feeds results back to the model', async () => {
    const { model, prompts } = scripted([[call('read_webpage', { url: 'example.com' })], [call('open_search', { query: 'hello', site: 'youtube' })], [say('Done.')]]);
    const { j, launched } = makeJini(model);
    const r = await j.handle('read example.com then search youtube');
    expect(r.goal.plan.map((s) => s.outcome)).toEqual(['ok', 'ok']);
    expect(launched[0]).toContain('youtube.com/results?search_query=hello');
    expect(JSON.stringify(prompts[1])).toContain('Hello page');
    j.close();
  });

  it('sends rejected arguments back so the model can fix them', async () => {
    const { model, prompts } = scripted([[call('open_search', { q: 'cats' })], [call('open_search', { query: 'cats' }, 'second')], [say('Searching for cats.')]]);
    const { j, launched } = makeJini(model);
    const r = await j.handle('search cats');
    expect(r.goal.plan.map((s) => s.outcome)).toEqual(['rejected_args', 'ok']);
    expect(JSON.stringify(prompts[1])).toContain('How to use open_search');
    expect(launched).toHaveLength(1);
    j.close();
  });

  it('marks denied tools as denied and keeps going', async () => {
    const { model } = scripted([[call('schedule_task', { task: 'stretch', schedule: { kind: 'every', minutes: 60 }, notify_only: false })], [say('You declined the reminder.')]]);
    const { j } = makeJini(model, false);
    const r = await j.handle('remind me to stretch hourly');
    expect(r.goal.plan[0]).toMatchObject({ status: 'denied', outcome: 'denied' });
    j.close();
  });

  it('stops a repeated identical call on the third try', async () => {
    const c = (id: string) => call('read_webpage', { url: 'example.com' }, id);
    const { model } = scripted([[c('a')], [c('b')], [c('c')], [say('ok')]]);
    const { j } = makeJini(model);
    const r = await j.handle('loop');
    expect(r.goal.plan.map((s) => s.outcome)).toEqual(['ok', 'ok', 'not_possible']);
    j.close();
  });

  it('says plainly when the model cannot be reached', async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error('401 invalid api key'); } });
    const { j } = makeJini(model);
    const r = await j.handle('hi');
    expect(r.reply).toMatch(/did not accept that key/);
    expect(r.goal.status).toBe('failed');
    j.close();
  });

  it('saves conversations and sends earlier turns as history', async () => {
    const { model, prompts } = scripted([[say('Nice to meet you, Amu.')], [say('Your name is Amu.')]]);
    const { j } = makeJini(model);
    j.newSession();
    const first = await j.handle('my name is Amu');
    await j.handle('what is my name?');
    const msgs = j.sessions.messages(first.sessionId!);
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(j.sessions.get(first.sessionId!)!.title).toBe('my name is Amu');
    expect(JSON.stringify(prompts[1])).toContain('Nice to meet you, Amu.');
    const fresh = j.newSession();
    expect(j.sessions.history(fresh.id)).toEqual([]);
    j.close();
  });
});
