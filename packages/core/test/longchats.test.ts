import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import type { ModelMessage } from 'ai';
import { fallbackReply } from '../src/agent.js';
import { Compactor, digest, historyBudget, shortenOld, tokens, tooLong } from '../src/compact.js';
import { Jini } from '../src/orchestrator.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
type C = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: string };
function model(answer: (prompt: string, n: number) => string | C[]) {
  const prompts: string[] = [];
  const m = new MockLanguageModelV4({
    doGenerate: async (o) => {
      const p = JSON.stringify(o.prompt);
      prompts.push(p);
      const a = answer(p, prompts.length);
      const content: C[] = typeof a === 'string' ? [{ type: 'text', text: a }] : a;
      return { content, finishReason: { unified: content.some((c) => c.type === 'tool-call') ? 'tool-calls' : 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { m, prompts };
}
const folding = (p: string) => p.includes('Conversation to fold in');
const web = { launcher: async () => undefined, webFetch: async () => ({ ok: false, status: 500, text: async () => '' }) };
const user = (t: string) => [{ type: 'text' as const, text: t }];

describe('long chats', () => {
  it('never drops a message silently, even when no model can write a summary', async () => {
    const { m, prompts } = model((p) => {
      if (folding(p)) throw Object.assign(new Error('rate limited'), { statusCode: 429 });
      return `ok ${'x'.repeat(1500)}`;
    });
    const j = new Jini({ dbPath: ':memory:', env: {}, model: m, ...web });
    const s = j.newSession();
    await j.handle(`My flat number is 42 and the code word is marigold. ${'y'.repeat(300)}`, { sessionId: s.id });
    for (let i = 0; i < 40; i++) await j.handle(`turn ${i} ${'y'.repeat(300)}`, { sessionId: s.id });
    const asked = prompts.filter(folding).length;
    // Before: 30 tries in 41 messages, and the first message gone.
    expect(asked).toBeLessThanOrEqual(3);
    const last = prompts.filter((p) => !folding(p)).at(-1)!;
    expect(last).toContain('marigold');
    expect(j.sessions.messages(s.id)).toHaveLength(82);
    expect(j.sessions.search('marigold')).toHaveLength(1);
    j.close();
  });

  it('folds a chat of a few very long messages too', async () => {
    const chats = new SessionStore(new Store(':memory:').db);
    const s = chats.create();
    for (let i = 0; i < 6; i++) chats.append(s.id, i % 2 ? 'assistant' : 'user', user(`part ${i} ${'word '.repeat(3000)}`));
    const { m } = model(() => '- the user pasted long parts about words');
    const c = new Compactor(chats);
    expect(await c.room(s.id, { budget: 8000, models: [m] })).toBe(true);
    expect(chats.history(s.id, 8000).reduce((n, x) => n + tokens(x.content), 0)).toBeLessThanOrEqual(8200);
    expect(chats.summary(s.id)!.text).toContain('pasted long parts');
  });

  it('asks the backup model, and waits longer after each failure', async () => {
    const chats = new SessionStore(new Store(':memory:').db);
    const s = chats.create();
    for (let i = 0; i < 30; i++) chats.append(s.id, i % 2 ? 'assistant' : 'user', user(`m${i} ${'word '.repeat(300)}`));
    let now = 0;
    const bad = model(() => { throw new Error('busy'); });
    const c = new Compactor(chats, () => now);
    for (let i = 0; i < 20; i++) expect(await c.room(s.id, { budget: 3000, models: [bad.m] })).toBe(false);
    expect(bad.prompts).toHaveLength(1);
    now += 31000;
    await c.room(s.id, { budget: 3000, models: [bad.m] });
    now += 31000;
    await c.room(s.id, { budget: 3000, models: [bad.m] });
    expect(bad.prompts).toHaveLength(2);
    now += 1e7;
    const good = model(() => '- a summary from the backup model');
    expect(await c.room(s.id, { budget: 3000, models: [bad.m, good.m] })).toBe(true);
    expect(chats.summary(s.id)!.text).toContain('backup');
  });

  it('after "too long" it folds and asks once more', async () => {
    let refused = 0;
    const { m, prompts } = model((p) => {
      if (folding(p)) return '- the user counts turns';
      if (p.length > 30000) {
        refused++;
        throw Object.assign(new Error("This model's maximum context length is 8192 tokens"), { statusCode: 400, isRetryable: false });
      }
      return `fine ${'z'.repeat(2500)}`;
    });
    const j = new Jini({ dbPath: ':memory:', env: {}, model: m, ...web });
    const s = j.newSession();
    let r;
    for (let i = 0; i < 14 && !refused; i++) r = await j.handle(`turn ${i} ${'q'.repeat(1500)}`, { sessionId: s.id });
    expect(refused).toBe(1);
    expect(r!.reply).toMatch(/^fine/);
    expect(prompts.at(-1)).toContain('counts turns');
    j.close();
  });

  it('knows what does not fit, and sizes by the model', () => {
    expect(tooLong({ message: 'x', cause: { message: 'prompt is too long: 210000 tokens > 200000 maximum' } })).toBe(true);
    expect(tooLong(new Error('rate limited'))).toBe(false);
    expect(historyBudget(8000)).toBe(2800);
    expect(historyBudget(64000)).toBe(22400);
    // A model that can read a lot remembers more of the chat, but never pays for all it could.
    expect(historyBudget(200000)).toBe(60000);
    expect(historyBudget(1e6)).toBe(90000);
    expect(tokens('नमस्ते दुनिया')).toBeGreaterThan(tokens('hello world.'));
    expect(digest('- old', [{ role: 'user', content: 'buy milk\n\n(Log of what was done for this request, for your information:\n- open_url {"url":"x"}: ok, Opened x)' }])).toBe('- old\n- The user said: buy milk (done: open_url ok)');
  });

  it('shortens old results inside one long turn, not the newest', () => {
    const big = (i: number): ModelMessage => ({ role: 'tool', content: [{ type: 'tool-result', toolCallId: `c${i}`, toolName: 'look', output: { type: 'json', value: { text: `${i}`.repeat(6000) } } }] });
    const all: ModelMessage[] = [{ role: 'user', content: 'go' }, ...[1, 2, 3, 4, 5, 6, 7].map(big)];
    const out = shortenOld(all, 5000)!;
    expect(JSON.stringify(out[1]).length).toBeLessThan(1700);
    for (const i of [3, 7]) expect(JSON.stringify(out[i])).toBe(JSON.stringify(all[i]));
    expect(shortenOld(all, 1e6)).toBeUndefined();
  });
});

describe('when the model says nothing', () => {
  it('gets one more chance, then the person reads a plain sentence', async () => {
    const search: C[] = [{ type: 'tool-call', toolCallId: 'a', toolName: 'web_search', input: '{"query":"tea"}' }];
    const chance = model((p, n) => (n === 1 ? search : p.includes('You have not answered yet') ? 'I could not search just now, sorry.' : ''));
    const j = new Jini({ dbPath: ':memory:', env: {}, model: chance.m, ...web });
    expect((await j.handle('look up tea')).reply).toBe('I could not search just now, sorry.');
    j.close();
    const mute = model((_p, n) => (n === 1 ? search : ''));
    const k = new Jini({ dbPath: ':memory:', env: {}, model: mute.m, ...web });
    const r = (await k.handle('look up tea')).reply;
    expect(r).toMatch(/^I could not search the web\. /);
    expect(r).not.toMatch(/web_search|not possible/);
    expect(mute.prompts).toHaveLength(3);
    k.close();
  });

  it('writes no tool names or codes', () => {
    const t = fallbackReply([{ tool: 'web_search', status: 'not_possible', message: 'not possible: Exa: used up' }, { tool: 'take_photo', status: 'denied', message: 'denied: No photo was taken' }, { tool: 'open_app', status: 'ok', message: 'Opened Paint.\nTips: x' }], false);
    expect(t).toBe('I could not search the web. Exa: used up\nI did not take a photo, because it was not allowed: No photo was taken\nOpened Paint.');
  });
});
