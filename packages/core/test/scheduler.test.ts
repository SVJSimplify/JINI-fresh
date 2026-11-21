import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutomationScheduler, nextRun, parseNatural } from '../src/scheduler.js';
import { Store } from '../src/store.js';

afterEach(() => vi.useRealTimers());

describe('scheduler', () => {
  it('parses natural language', () => {
    expect(parseNatural('every morning at 8')).toEqual({ kind: 'daily', hour: 8, minute: 0 });
    expect(parseNatural('every 5 minutes')).toEqual({ kind: 'interval', ms: 300000 });
    expect(parseNatural('daily at 9:30')).toEqual({ kind: 'daily', hour: 9, minute: 30 });
    expect(parseNatural('every evening at 7')).toEqual({ kind: 'daily', hour: 19, minute: 0 });
    expect(parseNatural('daily at 5pm')).toEqual({ kind: 'daily', hour: 17, minute: 0 });
    expect(parseNatural('every hour')).toEqual({ kind: 'interval', ms: 3600000 });
    expect(parseNatural('whenever')).toBeNull();
  });

  it('computes next daily run', () => {
    const base = new Date(2026, 0, 1, 7, 0, 0).getTime();
    expect(new Date(nextRun({ schedule: { kind: 'daily', hour: 8, minute: 0 } }, base)).getDate()).toBe(1);
    expect(new Date(nextRun({ schedule: { kind: 'daily', hour: 6, minute: 0 } }, base)).getDate()).toBe(2);
  });

  it('persists across a new instance and keeps pause state', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'jini-sched-')), 'db.sqlite');
    const s1 = new Store(path);
    const a = new AutomationScheduler(s1, async () => 'ran');
    const x = a.create({ name: 'news', when: 'every morning at 8', action: { type: 'handle', text: 'summarize news' } });
    const y = a.create({ name: 'ping', when: 'every 5 minutes', action: { type: 'notify', message: 'hi' } });
    a.pause(y.id);
    const run = await a.runNow(x.id);
    expect(run.ok).toBe(true);
    a.stop();
    s1.close();

    const s2 = new Store(path);
    const b = new AutomationScheduler(s2, async () => 'ran');
    expect(b.start()).toBe(2);
    const list = b.list();
    expect(list.find((q) => q.id === x.id)!.enabled).toBe(true);
    expect(list.find((q) => q.id === y.id)!.enabled).toBe(false);
    expect(b.history(x.id)).toHaveLength(1);
    expect(b.cancel(x.id)).toBe(true);
    expect(b.list()).toHaveLength(1);
    b.stop();
    s2.close();
  });

  it('fires interval automations on timer and records failures', async () => {
    vi.useFakeTimers();
    const s = new Store(':memory:');
    let n = 0;
    const sch = new AutomationScheduler(s, async () => {
      n++;
      if (n === 2) throw new Error('boom');
      return 'ok';
    });
    sch.start();
    const a = sch.create({ name: 't', schedule: { kind: 'interval', ms: 1000 }, action: { type: 'notify', message: 'x' } });
    await vi.advanceTimersByTimeAsync(2100);
    const h = sch.history(a.id);
    expect(h.length).toBeGreaterThanOrEqual(2);
    expect(h[0]!.ok).toBe(true);
    expect(h[1]!.ok).toBe(false);
    sch.pause(a.id);
    const len = sch.history(a.id).length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(sch.history(a.id)).toHaveLength(len);
    sch.stop();
  });
});
