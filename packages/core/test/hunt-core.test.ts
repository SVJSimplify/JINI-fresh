import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { MockLanguageModelV4 } from 'ai/test';
import { Jini } from '../src/orchestrator.js';
import { ConfigurableProvider } from '../src/llm.js';
import { guardClaims } from '../src/agent.js';

const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
type Out = string | { tool: string; args: object };
const out = (r: Out, n: number) => ({ content: [typeof r === 'string' ? { type: 'text' as const, text: r } : { type: 'tool-call' as const, toolCallId: `c${n}`, toolName: r.tool, input: JSON.stringify(r.args) }], finishReason: { unified: (typeof r === 'string' ? 'stop' : 'tool-calls') as 'stop', raw: '' }, usage, warnings: [] });
function mk(answer: (system: string, n: number, q: any) => Out | Promise<Out>, o: object = {}) {
  let n = 0;
  const model = new MockLanguageModelV4({ doGenerate: (async (q: any) => { const s = q.prompt.filter((m: any) => m.role === 'system').map((m: any) => m.content).join('\n'); n++; return out(await answer(s, n, q), n); }) as never });
  const dir = mkdtempSync(join(tmpdir(), 'hunt-'));
  const opened: string[] = [];
  const j = new Jini({ dbPath: ':memory:', env: { HOME: dir }, dataDir: join(dir, 'data'), model, approver: async () => true, launcher: async (t) => void opened.push(t), learnAfterMs: 1e9, ...o });
  open.push(j);
  return { j, dir, opened, calls: () => n };
}

/** OpenAI-compatible fake: script says what each request gets */
async function fake(script: (n: number) => Out | 'hang') {
  let n = 0;
  const bodies: string[] = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST') return void res.writeHead(404).end();
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      bodies.push(body);
      const r = script(n++);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      if (r === 'hang') return;
      const chunk = (delta: unknown, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (typeof r === 'string') { chunk({ role: 'assistant', content: r }); chunk({}, 'stop'); }
      else { chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + n, type: 'function', function: { name: r.tool, arguments: JSON.stringify(r.args) } }] }); chunk({}, 'tool_calls'); }
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, bodies, close: () => { server.closeAllConnections(); server.close(); } };
}
const clineJini = (url: string) => {
  const j = new Jini({ dbPath: ':memory:', env: {}, dataDir: mkdtempSync(join(tmpdir(), 'hunt-')), provider: new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: url, apiKey: 'sk-test', model: 'fake' }), streamReplies: true, learnAfterMs: 1e9 });
  j.store.setSetting('agent.engine', 'cline');
  open.push(j);
  return j;
};


describe('stop means stop', () => {
  it('with Cline, the last answer is not given to a question that was stopped', async () => {
    const api = await fake((n) => (n === 0 ? 'Your sister is Priya.' : 'hang'));
    const j = clineJini(api.url);
    await j.handle('who is my sister?');
    const p = j.handle('what is the capital of France?');
    await expect.poll(() => api.bodies.length, { timeout: 5000 }).toBe(2);
    await wait(100);
    j.cancelTurn();
    const r = await p;
    api.close();
    expect(r.reply).not.toContain('Priya');
    expect(r.goal.status).toBe('cancelled');
  }, 30000);

  it('a question still open after Stop cannot be allowed any more', async () => {
    const target = join(tmpdir(), `hunt-out-${process.pid}.txt`);
    let answer!: (v: boolean) => void;
    const { j } = mk((_s, n) => (n === 1 ? { tool: 'save_file', args: { name: target, text: 'x' } } : 'Saved.'), { approver: () => new Promise<boolean>((r) => (answer = r)) });
    const p = j.handle(`save a file in ${tmpdir()}`);
    await expect.poll(() => j.broker.waiting().length).toBe(1);
    j.cancelTurn();
    await expect.poll(() => j.broker.waiting().length).toBe(0);
    answer(true);
    await p;
    await wait(50);
    expect(existsSync(target)).toBe(false);
  });

  it('reaches automations and what is queued', async () => {
    const auto = mk(async (_s, n, q) => {
      if (n > 1) return 'done';
      await new Promise<void>((_, no) => q.abortSignal?.addEventListener('abort', () => no(new Error('aborted'))));
      return { tool: 'open_url', args: { url: 'https://example.com' } };
    });
    const a = auto.j.handle('open example.com', { origin: 'automation' } as never);
    await wait(100);
    auto.j.stopEverything();
    await a;
    expect(auto.opened).toEqual([]);
    const { j, opened } = mk(async (_s, n) => (n === 1 ? (await wait(200), 'first') : { tool: 'open_url', args: { url: 'https://example.com' } }));
    const both = [j.handle('one'), j.handle('open example.com')];
    await wait(50);
    j.stopEverything();
    await Promise.all(both);
    expect(opened).toEqual([]);
  });
});

describe('a plan waits for a yes', () => {
  const PLAN = JSON.stringify({ simple: false, goal: 'Email the team', steps: [{ do: 'Write the email to the team', who: 'Jini' }, { do: 'Send the email to the team', who: 'Jini', after: [1] }], check: 'sent' });
  it.each(['never mind', 'not now', 'thanks'])('"%s" does not start it', async (no) => {
    let steps = 0;
    const { j } = mk((s) => {
      if (s.startsWith('You break a request')) return PLAN;
      if (s.includes('one step of a bigger job')) steps++;
      return 'ok {"met":true,"evidence":"x","answer":"y"}';
    }, { background: { quietMs: 30, detachMs: 5000, planMs: 60 } });
    j.store.setSetting('agent.mode', 'plan');
    await j.handle('Write an email to the team and then send it to everyone');
    await j.handle(no);
    await wait(150);
    expect(steps).toBe(0);
  });
});

describe('"Never" is never', () => {
  it('for tools that decide for themselves', async () => {
    const { j, opened } = mk((_s, n) => ([{ tool: 'run_command', args: { command: 'ls /etc/hostname' } }, 'b', { tool: 'open_url', args: { url: 'https://youtube.com' } }, 'c'] as Out[])[n - 1]!);
    for (const tool of ['run_command', 'open_url']) j.broker.addRule({ tool, effect: 'deny' });
    for (const say of ['list it', 'open youtube']) expect((await j.handle(say)).goal.plan.map((s) => s.outcome)).toEqual(['denied']);
    expect(opened).toEqual([]);
  });

  it('for Windows paths, in any capitals', async () => {
    const { ruleFor } = await import('../src/permissions.js');
    const { j } = mk(() => 'x');
    j.broker.addRule({ tool: 'run_command', match: '*C:\\Users\\me\\Taxes*', effect: 'deny' });
    expect(ruleFor(j.broker.rules(), 'run_command', { command: 'del c:\\users\\me\\taxes\\a' })?.effect).toBe('deny');
  });
});

it('an honest answer stays as it is', () => {
  const fine = 'I think the report you sent me looks done';
  expect(guardClaims(fine, [], 'what do you make of this?')).toBe(fine);
  expect(guardClaims('I have saved the list to Documents.', [], '')).toMatch(/haven't actually/);
});
