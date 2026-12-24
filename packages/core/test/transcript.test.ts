import { afterEach, expect, it } from 'vitest';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { partsOf, type Job } from '../src/jobs.js';
import { Jini } from '../src/orchestrator.js';

const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
const text = (id: string, s: string) => [{ type: 'text-start', id }, { type: 'text-delta', id, delta: s }, { type: 'text-end', id }];
const think = (id: string, s: string) => [{ type: 'reasoning-start', id }, { type: 'reasoning-delta', id, delta: s }, { type: 'reasoning-end', id }];

it('keeps every step with what was thought and said before it, in order, and out of the answer', async () => {
  const turns = [
    [...think('r1', 'I should look first.'), ...text('t1', 'Let me look at the folder.'), { type: 'tool-call', toolCallId: 'c1', toolName: 'run_command', input: '{"command":"echo tea","why":"Look"}' }],
    [{ type: 'tool-call', toolCallId: 'c2', toolName: 'run_command', input: '{"command":"ls /nope-nope","why":"Look again"}' }],
    text('t2', 'There is tea.')
  ];
  let n = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const chunks = turns[n++]!;
      return { stream: simulateReadableStream({ chunks: [{ type: 'stream-start', warnings: [] }, ...chunks, { type: 'finish', finishReason: { unified: n < 3 ? 'tool-calls' : 'stop' }, usage }] }) } as never;
    }
  } as never);
  const j = new Jini({ dbPath: ':memory:', env: { PATH: process.env.PATH }, model, streamReplies: true } as never);
  open.push(j);
  const seen: string[] = [];
  j.on('event', (e: { type: string; aside?: { kind: string } }) => void (['aside', 'step.started', 'step.finished', 'step.output'].includes(e.type) && seen.push(e.aside ? e.aside.kind : e.type)));
  const r = await j.handle('is there tea?');
  expect(r.reply).toBe('There is tea.');
  const parts = j.sessions.messages(j.currentSession().id).at(-1)!.parts;
  expect(parts.map((p) => (p.type === 'aside' ? `${p.kind}: ${p.text}` : p.type === 'tool' ? `${p.tool} ${p.status}` : p.type === 'text' ? p.text : p.name))).toEqual(['think: I should look first.', 'say: Let me look at the folder.', 'run_command ok', 'run_command not_possible', 'There is tea.']);
  expect(parts.filter((p) => p.type === 'tool').every((p) => p.type === 'tool' && typeof p.ms === 'number' && typeof p.startedAt === 'number')).toBe(true);
  expect(seen.filter((x, i) => x !== seen[i - 1])).toEqual(['think', 'say', 'step.started', 'step.output', 'step.finished', 'step.started', 'step.output', 'step.finished']);
  // The model's own history is not filled with its thoughts.
  expect(JSON.stringify(j.sessions.history(j.currentSession().id))).not.toContain('I should look first');
}, 20000);

it('a job hands its steps on with the answer', () => {
  const job = { id: 'j', createdAt: 1, steps: [
    { id: 's1', text: 'Find it', who: 'Jini', needs: [], state: 'done', tools: [{ key: 'a', tool: 'web_search', args: { query: 'x' }, status: 'ok', note: 'n', out: 'all of it', startedAt: 20, ms: 5 }], asides: [{ type: 'aside', id: 't', kind: 'think', text: 'hm', at: 10 }] },
    { id: 's2', text: 'Nothing done', who: 'Jini', needs: [], state: 'skipped', tools: [] }
  ] } as unknown as Job;
  expect(partsOf(job).map((p) => (p.type === 'aside' ? `${p.kind} ${p.text}` : p.type === 'tool' ? `${p.tool} ${p.message}` : ''))).toEqual(['say Find it', 'think hm', 'web_search all of it']);
});
