import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { Jini } from '../src/orchestrator.js';
import { pickModel, SERVICES, Setup, whyNot, type SetupDeps } from '../src/setup.js';
import type { ProviderConfig } from '../src/llm.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const says = (f: (c: ProviderConfig) => Promise<string>) => async (c: ProviderConfig) => new MockLanguageModelV4({ doGenerate: (async () => ({ content: [{ type: 'text', text: await f(c) }], finishReason: { unified: 'stop', raw: '' }, usage, warnings: [] })) as never });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));

function setup(o: Partial<SetupDeps>) {
  const saved: { c: ProviderConfig; f: ProviderConfig[] }[] = [];
  const s = new Setup({ save: async (c, f) => void saved.push({ c, f }), current: () => saved.at(-1)?.c, ...o } as SetupDeps);
  return { s, saved };
}

describe('choosing a language model', () => {
  it('picks a sensible one from what the service lists', () => {
    const of = (id: string) => SERVICES.find((s) => s.id === id)!.prefer;
    expect(pickModel(of('openai'), ['gpt-4o', 'gpt-5', 'gpt-5.2', 'gpt-5.2-mini', 'gpt-5.2-codex', 'text-embedding-3', 'gpt-realtime', 'whisper-1'])).toBe('gpt-5.2');
    expect(pickModel(of('anthropic'), ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-sonnet-4-5-20250929', 'claude-haiku-5-5'])).toBe('claude-sonnet-5-6');
    expect(pickModel(of('google'), ['models/gemini-2.5-flash', 'models/gemini-3.1-flash', 'models/gemini-3.1-flash-image', 'models/text-embedding-004'])).toBe('models/gemini-3.1-flash');
    expect(pickModel(of('local'), ['nomic-embed-text', 'qwen3:8b'])).toBe('qwen3:8b');
    expect(pickModel(of('openai'), [])).toBeUndefined();
  });

  it('free: whichever answers first is used, the other stands by', async () => {
    const { s, saved } = setup({ modelFor: says(async (c) => (c.model.startsWith('nvidia') ? (await wait(60), 'ready') : 'ready')) });
    expect(await s.use('free')).toEqual({ model: 'kilo-auto/free', service: 'Free' });
    expect(saved[0]!.c.apiKey).toBe('anonymous');
    expect(saved[0]!.f.map((c) => c.model)).toEqual(['nvidia/nemotron-3-ultra-550b-a55b:free']);
    expect(s.services().find((x) => x.now)!.id).toBe('free');
    const off = setup({ modelFor: says(async () => Promise.reject(Object.assign(new Error('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND') }))) });
    await expect(off.s.use('free')).rejects.toThrow('Is this PC online?');
    expect(off.saved).toEqual([]);
  });

  it('a key: address and model are filled in, it is tried once, and nothing is saved when it fails', async () => {
    const list: SetupDeps['list'] = async (i) => (i.apiKey === 'good' ? ['gpt-5', 'gpt-4o'] : Promise.reject(new Error('model list failed 401: {"error":"Incorrect API key provided: ba****"}')));
    const { s, saved } = setup({ list, modelFor: says(async () => 'ready') });
    expect(await s.use('openai', ' good \n')).toEqual({ model: 'gpt-5', service: 'OpenAI' });
    expect(saved[0]!.c).toEqual({ kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', apiKey: 'good', model: 'gpt-5' });
    await expect(s.use('openai', 'bad')).rejects.toThrow('OpenAI did not accept that key');
    await expect(s.use('openai', '')).rejects.toThrow('Paste the key first');
    await expect(s.use('openai', 'two words')).rejects.toThrow('spaces');
    expect(saved).toHaveLength(1);
  });

  it('says what is wrong in plain words', () => {
    expect(whyNot(new Error('429 Too Many Requests'), 'X')).toContain('too many requests');
    expect(whyNot(new Error('Cannot connect to API: '), 'X')).toContain('online');
    expect(whyNot(Object.assign(new Error('Paid model'), { statusCode: 401 }), 'The free service')).toContain('does not give that model away');
    expect(whyNot(new Error('Sign up for free to continue. Or come back later.'), 'The free service')).toContain('counts by the hour');
    expect(whyNot(new Error('insufficient_quota'), 'X')).toContain('no credit');
    expect(whyNot(new Error('model not found'), 'X')).toContain('does not know that model');
    expect(whyNot(new Error('connect ECONNREFUSED'), 'On this PC')).toContain('No Ollama or LM Studio');
  });
});

describe('everything Jini can use', () => {
  const make = (approver = async () => true) => {
    const j = new Jini({ dbPath: ':memory:', env: { PATH: '' }, dataDir: mkdtempSync(join(tmpdir(), 'jini-set-')), approver, model: new MockLanguageModelV4({}), ownBrowser: { test: { exe: 'x', args: [], local: false } } });
    open.push(j);
    return j;
  };
  it('one list, one state each, and a button only where it does something', async () => {
    const r = await make().setup.reach();
    expect(r.map((x) => [x.id, x.state])).toEqual(expect.arrayContaining([['model', 'missing'], ['browser', 'ready'], ['coder:claude', 'missing'], ['coder:hermes', 'missing'], ['phone', 'missing']]));
    expect(r.find((x) => x.id === 'coder:hermes')!.can).toBeUndefined();
    expect(r.find((x) => x.id === 'coder:claude')!.can).toBe('get');
  });

  it('by asking: opens the right screen, never takes a key, and a no is a no', async () => {
    const j = make(async () => false);
    const went: string[] = [];
    j.onEvent((e) => e.type === 'ui.go' && went.push(e.place));
    const run = (a: object) => j.tools.call('jini_setup', a, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
    expect((await run({ do: 'model' })).status).toBe('ok');
    expect((await run({ do: 'phone' })).status).toBe('ok');
    expect(went).toEqual(['model', 'devices']);
    expect((await run({ do: 'list' })).message).toContain('- Claude Code: not there yet');
    expect((await run({ do: 'sign_in', coder: 'codex' })).message).toBe('Codex is not on this PC yet.');
    expect((await run({ do: 'plugin', plugin: '../evil' })).status).toBe('not_possible');
  });

  it("the free service does not stay behind somebody's own key", async () => {
    const j = make();
    j.store.setSetting('provider.fallbacks', [{ kind: 'openai-compatible', baseUrl: 'https://x.example', apiKey: 'anonymous', model: 'f' }]);
    await j.setProviderConfig({ kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-mine', model: 'gpt-5' }, 'user', true);
    expect(j.store.getSetting('provider.fallbacks')).toEqual([]);
  });
});
