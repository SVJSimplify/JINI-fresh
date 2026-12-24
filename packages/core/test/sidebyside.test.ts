import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { Jobs, type JobWork, type StepOutcome } from '../src/jobs.js';
import { readPlan, type Step } from '../src/plan.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (id: string, who: string, needs: string[] = []): Step => ({ id, text: `Do ${id}`, who, needs, state: 'todo', tools: [] });
const last = (ids: string[]): Step => ({ ...step('check', 'Jini', ids), check: true });

/** Jobs whose steps end when the test says so. */
function setup(replan: JobWork['replan'] = async () => null) {
  const open = new Map<string, { end(r: StepOutcome): void; signal: AbortSignal }>();
  const order: string[] = [];
  const why: string[] = [];
  const jobs = new Jobs(
    new DatabaseSync(':memory:'),
    {
      step: (_j, s, signal) =>
        new Promise((end, no) => {
          order.push(`+${s.id}`);
          open.set(s.id, { end: (r) => (order.push(`-${s.id}`), open.delete(s.id), end(r)), signal });
          signal.addEventListener('abort', () => (open.delete(s.id), no(new Error('stopped'))));
        }),
      check: async () => ({ met: true, evidence: 'seen', answer: 'all there' }),
      replan: (j, w, s) => (why.push(w), replan(j, w, s))
    },
    () => true
  );
  const end = async (id: string, state: StepOutcome['state'] = 'done', text = `result of ${id}`) => (open.get(id)!.end({ state, text }), await wait(5));
  const start = async (steps: Step[]) => {
    const j = jobs.start({ goal: 'x', steps: [...steps, last(steps.map((s) => s.id))] }, 'x', 's');
    await wait(5);
    return j.id;
  };
  return { jobs, open, order, why, end, start };
}

describe('steps side by side', () => {
  it('different workers start together, and what needs them waits for both', async () => {
    const t = setup();
    const id = await t.start([step('a', 'Claude Code'), step('b', 'Codex'), step('c', 'Jini', ['a', 'b'])]);
    expect([...t.open.keys()]).toEqual(['a', 'b']);
    expect(t.jobs.get(id)!.steps.map((s) => s.state)).toEqual(['doing', 'doing', 'todo', 'todo']);
    await t.end('b');
    expect([...t.open.keys()]).toEqual(['a']);
    await t.end('a');
    expect([...t.open.keys()]).toEqual(['c']);
    await t.end('c');
    expect(t.jobs.get(id)).toMatchObject({ state: 'done', answer: 'all there' });
  });

  it('one worker does its steps one after the other', async () => {
    const t = setup();
    await t.start([step('a', 'Codex'), step('b', 'Codex'), step('c', 'Scout')]);
    expect([...t.open.keys()]).toEqual(['a', 'c']);
    await t.end('a');
    expect([...t.open.keys()].sort()).toEqual(['b', 'c']);
  });

  it('when one fails the others finish first, and nothing they did is lost', async () => {
    const t = setup(async () => [step('d', 'Jini'), last(['d'])]);
    const id = await t.start([step('a', 'Claude Code'), step('b', 'Codex'), step('c', 'Scout', ['a'])]);
    await t.end('a', 'failed', 'no such folder');
    expect(t.why).toEqual([]);
    expect([...t.open.keys()]).toEqual(['b']);
    await t.end('b');
    expect(t.why[0]).toContain('no such folder');
    expect([...t.open.keys()]).toEqual(['d']);
    await t.end('d');
    const j = t.jobs.get(id)!;
    expect(j.steps.map((s) => [s.id, s.state])).toEqual([['a', 'failed'], ['b', 'done'], ['d', 'done'], ['check', 'done']]);
    expect(j.state).toBe('done');
  });

  it('a question waits for the others, and the answer starts only what is left', async () => {
    const t = setup();
    const id = await t.start([step('a', 'Claude Code'), step('b', 'Codex')]);
    await t.end('a', 'ask', 'Which folder?');
    expect(t.jobs.get(id)!.state).toBe('working');
    await t.end('b');
    expect(t.jobs.get(id)).toMatchObject({ state: 'waiting', asks: true, waits: 'Which folder?' });
    t.jobs.change(id, 'C:\\work');
    await wait(5);
    expect([...t.open.keys()]).toEqual(['a']);
    await t.end('a');
    expect(t.jobs.get(id)!.state).toBe('done');
  });

  it('a change reaches everybody at once, and stopping stops everybody', async () => {
    const t = setup(async () => [step('n', 'Jini'), last(['n'])]);
    const id = await t.start([step('a', 'Claude Code'), step('b', 'Codex')]);
    const signals = [...t.open.values()].map((x) => x.signal);
    t.jobs.change(id, 'do it in blue');
    await wait(10);
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(t.why).toHaveLength(1);
    expect([...t.open.keys()]).toEqual(['n']);
    const u = setup();
    const other = await u.start([step('a', 'Claude Code'), step('b', 'Codex')]);
    const both = [...u.open.values()].map((x) => x.signal);
    expect(u.jobs.stop(other)).toBe(true);
    await wait(5);
    expect(both.every((s) => s.aborted)).toBe(true);
    expect(u.jobs.get(other)!.steps.every((s) => s.state === 'skipped')).toBe(true);
  });

  it('a plan that leaves the order out is done in the order it was written', () => {
    const d = readPlan(JSON.stringify({ goal: 'x', steps: [{ do: 'Find hotels' }, { do: 'Book a table' }, { do: 'Look up trains', after: [] }] }), 'x', []);
    if (!d || d === 'broken') throw new Error('no plan');
    expect(d.steps.slice(0, 3).map((s) => s.needs)).toEqual([[], ['s1'], []]);
  });
});
