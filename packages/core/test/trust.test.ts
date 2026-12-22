import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { activity } from '../src/activity.js';
import { Jini } from '../src/orchestrator.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
type Out = string | { tool: string; args: object };

function setup(script: (system: string, n: number) => Out | Promise<Out>, approver: () => Promise<boolean> = async () => true) {
  const home = mkdtempSync(join(tmpdir(), 'jini-tr-'));
  let n = 0;
  const model = new MockLanguageModelV4({ doGenerate: (async (q: { prompt: { role: string; content: unknown }[]; abortSignal?: AbortSignal }) => {
    const gone = new Promise<never>((_, no) => q.abortSignal?.addEventListener('abort', () => no(q.abortSignal!.reason)));
    const r = await Promise.race([gone, script(q.prompt.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n'), n++)]);
    return { content: [typeof r === 'string' ? { type: 'text', text: r } : { type: 'tool-call', toolCallId: `c${n}`, toolName: r.tool, input: JSON.stringify(r.args) }], finishReason: { unified: typeof r === 'string' ? 'stop' : 'tool-calls', raw: '' }, usage, warnings: [] };
  }) as never });
  const j = new Jini({ dbPath: ':memory:', env: { HOME: home }, dataDir: mkdtempSync(join(tmpdir(), 'jini-tr-')), model, approver, launcher: async () => undefined, background: { quietMs: 20, detachMs: 5000, planMs: 300 }, learnAfterMs: 1e9 });
  open.push(j);
  const call = (name: string, args: object) => j.tools.call(name, args, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
  return { j, call, home, at: (f: string) => join(home, 'Documents', 'Jini', f) };
}

describe('undo', () => {
  it('files: the older version comes back, a new one goes, and later work by the user is left alone', async () => {
    const t = setup(() => 'ok');
    await t.call('save_file', { name: 'a.md', text: 'one' });
    await t.call('save_file', { name: 'a.md', text: 'two' });
    expect(t.j.undo.list().map((u) => u.what)).toEqual(['Replaced a.md', 'Saved a.md']);
    expect(t.j.putBack()).toContain('Brought back the earlier version');
    expect(readFileSync(t.at('a.md'), 'utf8')).toBe('one');
    expect(t.j.putBack()).toContain('Removed');
    expect(existsSync(t.at('a.md'))).toBe(false);
    expect(() => t.j.putBack()).toThrow('nothing to put back');
    await t.call('save_file', { name: 'b.md', text: 'one' });
    writeFileSync(t.at('b.md'), 'my own work');
    expect((await t.call('undo', {})).message).toContain('changed since');
    expect(readFileSync(t.at('b.md'), 'utf8')).toBe('my own work');
  });

  it('files: a place the model made up is not asked about, one the user named is', async () => {
    let asks = 0;
    const t = setup(() => 'ok', async () => (asks++, false));
    const made = join(t.home, 'Desktop', 'Rainbows.md');
    t.j.broker.whyFor = () => 'write a short explanation of rainbows and save it as a file';
    expect((await t.call('save_file', { name: made, text: 'x' })).status).toBe('ok');
    expect([asks, existsSync(made), existsSync(t.at('Rainbows.md'))]).toEqual([0, false, true]);
    t.j.broker.whyFor = () => 'save it on my desktop';
    expect((await t.call('save_file', { name: made, text: 'x' })).status).toBe('denied');
    expect(asks).toBe(1);
  });

  it('memory: a replaced fact, a forgotten one, and everything at once', async () => {
    const t = setup(() => 'ok');
    const facts = () => t.j.memory.list().map((f) => `${f.predicate} ${f.object}`).sort();
    t.j.memory.remember('user', 'lives in', 'Pune');
    await wait(1);
    t.j.memory.remember('user', 'lives in', 'Goa');
    await wait(1);
    expect(facts()).toEqual(['lives in Goa']);
    t.j.putBack();
    await wait(2);
    expect(facts()).toEqual(['lives in Pune']);
    t.j.memory.remember('user', 'likes', 'tea');
    await wait(1);
    expect(t.j.forgetAll()).toBe(2);
    await wait(1);
    expect(facts()).toEqual([]);
    t.j.putBack();
    expect(facts()).toEqual(['likes tea', 'lives in Pune']);
    expect(t.j.fabric.about('you')!.facts).toHaveLength(2);
  });

  it('reminders, agents and settings', async () => {
    const t = setup(() => 'ok');
    await t.call('schedule_task', { task: 'Stretch', schedule: { kind: 'every', minutes: 60 }, notify_only: true });
    expect(t.j.putBack()).toBe('Took "Stretch" away again.');
    expect(t.j.scheduler.list()).toEqual([]);
    await t.call('create_agent', { name: 'Scout', role: 'Finds things' });
    t.j.removeAgent(t.j.workforce.findByName('Scout')!.id);
    expect(t.j.putBack()).toBe('Scout is back.');
    expect(t.j.workforce.findByName('Scout')).toBeDefined();
    t.j.setAsksMore(true);
    t.j.putBack();
    expect(t.j.asksMore()).toBe(false);
  });

  it('offers nothing for what cannot be reversed', async () => {
    const t = setup(() => 'ok');
    await t.call('open_url', { url: 'https://example.com' });
    expect(t.j.undo.list()).toEqual([]);
  });
});

describe('activity', () => {
  it('says what, why and how it was allowed, once for each thing', async () => {
    let n = 0;
    const t = setup((s) => (s.includes('You are Jini') && n++ === 0 ? { tool: 'remove_agent', args: { name: 'Scout' } } : 'Done.'));
    t.j.workforce.create({ name: 'Scout', role: 'x' });
    await t.j.handle('delete the Scout agent');
    const a = activity(t.j.store.listAudit(100) as never);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ what: 'remove_agent', why: 'delete the Scout agent', allowed: 'you', ok: true, detail: 'Deleted agent Scout.' });
    const no = setup(() => 'x', async () => false);
    no.j.workforce.create({ name: 'Scout', role: 'x' });
    await no.call('remove_agent', { name: 'Scout' });
    await no.call('open_url', { url: 'https://example.com' });
    expect(activity(no.j.store.listAudit(100) as never).map((x) => [x.what, x.allowed, x.ok])).toEqual([['open_url', 'everyday', true], ['remove_agent', 'refused', false]]);
  });
});

describe('stop everything', () => {
  it('ends answers, jobs and open questions at once, and Jini works again afterwards', async () => {
    let stopped = false;
    const t = setup(async (s) => {
      if (stopped) return 'Hello again.';
      if (s.startsWith('You break a request')) return JSON.stringify({ goal: 'g', steps: [{ do: 'First thing' }, { do: 'Second thing' }], check: 'c' });
      return s.includes('one step of a bigger job') ? { tool: 'remove_agent', args: { name: 'Scout' } } : new Promise<never>(() => undefined);
    }, () => new Promise(() => undefined));
    await t.j.handle('Find the best phones under 20000 and then compare them');
    const other = t.j.newSession().id;
    const slow = t.j.handle('tell me a long story', { sessionId: other });
    await wait(80);
    expect(t.j.stopEverything()).toEqual({ turns: 1, jobs: 1 });
    expect((await slow).reply).toContain('Stopped');
    expect(t.j.jobs.open()).toEqual([]);
    const job = t.j.jobs.list().find((x) => x.state === 'stopped')!;
    const last = t.j.sessions.messages(job.sessionId!).at(-1)!;
    expect(last.role).toBe('assistant');
    expect(JSON.stringify(last.parts)).toContain('Stopped: ');
    expect(t.j.broker.waiting()).toEqual([]);
    stopped = true;
    expect((await t.j.handle('hi', { sessionId: other })).reply).toBe('Hello again.');
  });
});

describe('damage', () => {
  it('starts with settings that cannot be read, and then asks more, not less', () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'jini-dm-')), 'jini.db');
    const a = new Jini({ dbPath, env: {} });
    a.setCallMe('Asha');
    a.memory.remember('Meera', 'lives in', 'Pune');
    a.store.setSetting('permissions.rules', [{ id: 'r', tool: 'open_url', effect: 'deny' }]);
    a.store.setSetting('approvals.more', false);
    a.store.db.exec("UPDATE settings SET data = '{broken'");
    a.close();
    const b = new Jini({ dbPath, env: {} });
    open.push(b);
    expect(b.callMe()).toBe('');
    expect(b.memory.list()).toHaveLength(1);
    expect(b.asksMore()).toBe(true);
    b.setCallMe('Asha');
    expect(b.callMe()).toBe('Asha');
  });

  it('puts a file that is no database aside and starts fresh', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jini-dm-'));
    writeFileSync(join(dir, 'jini.db'), 'this is not a database at all, '.repeat(200));
    const j = new Jini({ dbPath: join(dir, 'jini.db'), env: {} });
    open.push(j);
    expect(j.store.setAside && readFileSync(j.store.setAside, 'utf8')).toContain('not a database');
    expect(j.sessions.list()).toHaveLength(0);
  });
});

describe('the browser the user named', () => {
  it('counts even when the model leaves it out', async () => {
    const t = setup(() => 'ok');
    t.j.broker.whyFor = () => 'open wikipedia in my Edge browser';
    expect((await t.call('open_url', { url: 'wikipedia.org' })).message).toContain('Edge is not installed on this PC');
    t.j.broker.whyFor = () => 'open the edge cases page of the wiki';
    expect((await t.call('open_url', { url: 'wikipedia.org' })).status).toBe('ok');
  });
});
