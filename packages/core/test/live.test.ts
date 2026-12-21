import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod/v4';
import { Jini } from '../src/orchestrator.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };

function model(text: string) {
  const systems: string[] = [];
  const prompts: string[] = [];
  const m = new MockLanguageModelV4({
    doGenerate: async (opts) => {
      const sys = (opts.prompt as { role: string; content: unknown }[]).find((p) => p.role === 'system');
      systems.push(String(sys?.content ?? ''));
      prompts.push(JSON.stringify(opts.prompt));
      return { content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { m, systems, prompts };
}

const socket = () => ({ send: (_d: string, cb?: (e?: Error) => void) => cb?.(), close: () => undefined });

describe('live state and honest replies, end to end', () => {
  it('sees a browser extension that connects in the middle of a chat', async () => {
    const { m, systems } = model('Sure.');
    const j = new Jini({ dbPath: ':memory:', env: {}, model: m, launcher: async () => undefined });
    await j.handle('hi');
    expect(systems[0]).toMatch(/Browser extension: not connected/);
    const s = socket();
    j.browser.handleMessage(s, JSON.stringify({ method: 'browser.hello', params: { bridgeToken: j.bridgeToken } }));
    j.browser.handleMessage(s, JSON.stringify({ method: 'browser.tabs', params: { tabs: [{ id: 1, title: 'YouTube', url: 'https://www.youtube.com/', active: true }] } }));
    await j.handle('now use my browser');
    expect(systems[1]).toMatch(/Browser extension: connected, 1 tab\(s\) open/);
    j.close();
  });

  it('never shows a chat reply that claims an action no tool did', async () => {
    const { m } = model("I've opened YouTube in your current browser for you.");
    const j = new Jini({ dbPath: ':memory:', env: {}, model: m, launcher: async () => undefined });
    const r = await j.handle('open youtube');
    expect(r.reply).not.toMatch(/I've opened YouTube/);
    expect(r.reply).toMatch(/haven't actually done anything/);
    j.close();
  });

  it('remembers the start of a long chat and what its tools did', async () => {
    let turn = 0;
    const prompts: string[] = [];
    const m = new MockLanguageModelV4({
      doGenerate: async (opts) => {
        prompts.push(JSON.stringify(opts.prompt));
        const first = turn++ === 0;
        return first
          ? { content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'open_url', input: JSON.stringify({ url: 'https://www.youtube.com/' }) }], finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] }
          : { content: [{ type: 'text', text: 'Okay.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] };
      }
    });
    const j = new Jini({ dbPath: ':memory:', env: {}, model: m, launcher: async () => undefined, approver: async () => true });
    await j.handle('open youtube');
    await j.handle('my sister is called Priya');
    for (let i = 0; i < 25; i++) await j.handle(`small talk ${i}`);
    const last = prompts.at(-1)!;
    expect(last).toContain('my sister is called Priya');
    expect(last).toMatch(/\[used open_url .*youtube.* -> ok/);
    expect(last).toContain('small talk 0');
    j.close();
  });

  it('tells the model every tool it has, live, including ones added later', async () => {
    const { m, systems } = model('Sure.');
    const j = new Jini({ dbPath: ':memory:', env: {}, model: m, launcher: async () => undefined });
    await j.handle('what can you do?');
    expect(systems[0]).toMatch(/What you can do \(live list of your tools\):/);
    expect(systems[0]).toMatch(/- open_url: /);
    expect(systems[0]).not.toMatch(/- use_app: /);
    j.tools.register({
      name: 'use_app', summary: 'Do something inside a desktop app or on screen.', doc: 'Screen control.',
      args: z.object({ task: z.string() }), examples: [{ call: { task: 'a' }, note: 'a' }, { call: { task: 'b' }, note: 'b' }],
      risk: 'controlled', timeoutMs: 1000, run: async () => ({ status: 'ok', message: 'done' })
    } as never);
    await j.handle('and now?');
    expect(systems[1]).toMatch(/- use_app: Do something inside a desktop app/);
    j.close();
  });
});
