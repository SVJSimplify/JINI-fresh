import { describe, expect, it } from 'vitest';
import type { JiniEvent } from '../src/contracts.js';
import { Jini, parseSearchResults, type Launcher, type WebFetch } from '../src/orchestrator.js';
import { toMindMap } from '../src/visual.js';

const SEARCH_HTML = `<div><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa&amp;rut=1">Alpha &amp; Co</a><a class="result__snippet" href="x">Alpha snippet</a></div>
<div><a class="result__a" href="https://example.net/b">Beta</a><a class="result__snippet" href="x">Beta snippet</a></div>`;

const webFetch: WebFetch = async (url) => ({
  ok: true,
  status: 200,
  text: async () => (url.includes('duckduckgo') ? SEARCH_HTML : `<html><script>x()</script><p>Page for ${url}</p></html>`)
});

function make(approve: boolean = true) {
  const launched: string[] = [];
  const launcher: Launcher = async (t, k) => {
    launched.push(`${k}:${t}`);
  };
  const j = new Jini({ dbPath: ':memory:', env: {}, webFetch, launcher, approver: async () => approve });
  const events: JiniEvent[] = [];
  j.onEvent((e) => events.push(e));
  return { j, launched, events };
}

describe('orchestrator (RuleProvider)', () => {
  it('parses search results', () => {
    expect(parseSearchResults(SEARCH_HTML)).toEqual([
      { title: 'Alpha & Co', url: 'https://example.org/a', snippet: 'Alpha snippet' },
      { title: 'Beta', url: 'https://example.net/b', snippet: 'Beta snippet' }
    ]);
  });

  it('research end to end', async () => {
    const { j, events } = make();
    const r = await j.handle('research the history of espresso');
    expect(r.intent.intent).toBe('research');
    expect(r.goal.status).toBe('completed');
    expect(r.goal.progress).toBe(1);
    expect(r.reply).toContain('https://example.org/a');
    expect(r.goal.plan.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(events.some((e) => e.type === 'goal.updated')).toBe(true);
    expect(events.filter((e) => e.type === 'step.finished')).toHaveLength(3);
    expect(j.getGoal(r.goalId)!.completed.length).toBe(3);
    const map = toMindMap(r.goal);
    expect(map.nodes.some((n) => n.kind === 'step')).toBe(true);
    expect(map.edges.length).toBeGreaterThan(3);
    j.close();
  });

  it('opens apps and browses via launcher', async () => {
    const { j, launched } = make();
    await j.handle('open spotify');
    await j.handle('go to example.com');
    expect(launched).toEqual(['app:spotify', 'url:https://example.com']);
    j.close();
  });

  it('creates employees and automations (controlled -> approval)', async () => {
    const { j } = make();
    const e = await j.handle('create an employee called Scout that monitors competitor pricing');
    expect(e.goal.status).toBe('completed');
    expect(j.workforce.list().map((x) => x.name)).toEqual(['Scout']);
    const a = await j.handle('every morning at 8 research the latest ai news');
    expect(a.goal.status).toBe('completed');
    expect(j.scheduler.list()[0]!.schedule).toEqual({ kind: 'daily', hour: 8, minute: 0 });
    expect(j.store.listAudit().some((x) => x.action === 'automation.create' && x.decision === 'approved')).toBe(true);
    j.close();
  });

  it('denial blocks the goal and is audited', async () => {
    const { j } = make(false);
    const r = await j.handle('every 5 minutes research bitcoin');
    expect(r.goal.status).toBe('blocked');
    expect(r.goal.plan[0]!.status).toBe('denied');
    expect(j.scheduler.list()).toHaveLength(0);
    expect(r.reply).toMatch(/Not done/);
    expect(j.store.listAudit().some((x) => x.decision === 'denied')).toBe(true);
    j.close();
  });

  it('asks for clarification and resumes the same goal', async () => {
    const { j } = make();
    const r1 = await j.handle('remind me to drink water');
    expect(r1.goal.status).toBe('blocked');
    expect(r1.goal.openQuestions).toHaveLength(1);
    const r2 = await j.handle('every 2 hours', { goalId: r1.goalId });
    expect(r2.goalId).toBe(r1.goalId);
    expect(r2.goal.status).toBe('completed');
    expect(r2.goal.requirements).toHaveLength(2);
    expect(j.scheduler.list()[0]!.schedule).toEqual({ kind: 'interval', ms: 7200000 });
    expect(j.scheduler.list()[0]!.action.type).toBe('notify');
    j.close();
  });

  it('chat without provider is honest; ui extension emits event', async () => {
    const { j, events } = make();
    expect((await j.handle('hello there')).reply).toMatch(/No language model/);
    await j.handle('add a dashboard panel for my goals');
    expect(events.some((e) => e.type === 'ui.extension')).toBe(true);
    j.close();
  });

  it('fails a step cleanly when search fails', async () => {
    const j = new Jini({ dbPath: ':memory:', env: {}, webFetch: async () => ({ ok: false, status: 503, text: async () => '' }) });
    const r = await j.handle('research quantum computing');
    expect(r.goal.status).toBe('failed');
    expect(r.goal.plan.map((s) => s.status)).toEqual(['failed', 'skipped', 'skipped']);
    j.close();
  });
});
