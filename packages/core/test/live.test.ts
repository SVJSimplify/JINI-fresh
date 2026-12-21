import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { Jini } from '../src/orchestrator.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };

function model(text: string) {
  const systems: string[] = [];
  const m = new MockLanguageModelV4({
    doGenerate: async (opts) => {
      const sys = (opts.prompt as { role: string; content: unknown }[]).find((p) => p.role === 'system');
      systems.push(String(sys?.content ?? ''));
      return { content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { m, systems };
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
});
