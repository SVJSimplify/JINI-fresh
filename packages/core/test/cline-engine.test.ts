import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Jini } from '../src/orchestrator.js';
import { ConfigurableProvider } from '../src/llm.js';

/** A tiny OpenAI-compatible server: first asks for web_search, then answers. */
function fakeOpenAI() {
  let turn = 0;
  const bodies: string[] = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST') return void res.writeHead(404).end();
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      bodies.push(body);
      const n = turn++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: unknown, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (n === 0) {
        chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'recall', arguments: '{"query":"sister"}' } }] });
        chunk({}, 'tool_calls');
      } else {
        chunk({ role: 'assistant', content: 'Your sister is ' });
        chunk({ content: 'Priya.' });
        chunk({}, 'stop');
      }
      res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise<{ url: string; bodies: string[]; close: () => void }>((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, bodies, close: () => server.close() })));
}

describe('Cline engine switch', () => {
  it('runs a turn on Cline’s agent loop with Jini’s tools', async () => {
    const api = await fakeOpenAI();
    const j = new Jini({ dbPath: ':memory:', env: {}, provider: new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: api.url, apiKey: 'sk-test', model: 'fake' }), streamReplies: true });
    j.memory.remember('user', 'sister', 'Priya', 'core');
    j.store.setSetting('agent.engine', 'cline');
    const deltas: string[] = [];
    j.onEvent((e) => e.type === ('message.delta' as never) && deltas.push((e as unknown as { text: string }).text));
    const r = await j.handle("what's my sister called?");
    api.close();
    j.close();
    expect(r.goal.decisions.join(' ')).toMatch(/engine: cline/);
    expect(r.goal.plan.map((s) => `${s.title}=${s.outcome}`)).toContain('recall=ok');
    expect(r.reply).toBe('Your sister is Priya.');
    expect(deltas.join('')).toBe('Your sister is Priya.');
    expect(api.bodies[0]).toContain('"recall"');
  }, 30000);

  it('streams Jini’s own loop the same way', async () => {
    const api = await fakeOpenAI();
    const j = new Jini({ dbPath: ':memory:', env: {}, provider: new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: api.url, apiKey: 'sk-test', model: 'fake' }), streamReplies: true });
    j.memory.remember('user', 'sister', 'Priya', 'core');
    const deltas: string[] = [];
    j.onEvent((e) => e.type === ('message.delta' as never) && deltas.push((e as unknown as { text: string }).text));
    const r = await j.handle("what's my sister called?");
    api.close();
    j.close();
    expect(r.goal.decisions.join(' ')).toMatch(/engine: jini/);
    expect(r.goal.plan.map((s) => `${s.title}=${s.outcome}`)).toContain('recall=ok');
    expect(r.reply).toBe('Your sister is Priya.');
    expect(deltas.join('')).toBe('Your sister is Priya.');
  }, 30000);
});
