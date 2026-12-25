import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutomationScheduler, lastDue, missed, nextRun, parseNatural } from '../src/scheduler.js';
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

describe('a PC that sleeps', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();
  const eight = { kind: 'daily', hour: 8, minute: 0 } as const;
  const make = (now: () => number) => {
    const fired: (number | undefined)[] = [];
    const store = new Store(':memory:');
    const s = new AutomationScheduler(store, async (_, late) => void fired.push(late), now, 1000);
    return { s, fired, store };
  };

  it('knows what it missed, and what is too late', () => {
    expect(lastDue(eight, at(10, 9))).toBe(at(10, 8));
    expect(lastDue(eight, at(10, 7))).toBe(at(9, 8));
    // 10 December 2026 is a Thursday.
    expect(lastDue({ kind: 'weekly', days: [1], hour: 8, minute: 0 }, at(10, 9))).toBe(at(7, 8));
    const a = { schedule: eight, createdAt: at(1, 12), lastRun: at(9, 8) };
    expect(missed(a, at(10, 11))).toBe(at(10, 8));
    expect(missed(a, at(10, 20))).toBeUndefined();
    expect(missed({ ...a, lastRun: at(10, 8, 1) }, at(10, 11))).toBeUndefined();
    expect(missed({ ...a, since: at(10, 9) }, at(10, 11))).toBeUndefined();
    expect(missed({ schedule: eight, createdAt: at(10, 9) }, at(10, 11))).toBeUndefined();
  });

  it('catches up once after the PC was off', async () => {
    vi.useFakeTimers({ now: at(9, 7) });
    const { s, fired, store } = make(() => Date.now());
    s.create({ name: 'brief', schedule: eight, action: { type: 'handle', text: 'x' } });
    s.start();
    await vi.advanceTimersByTimeAsync(2 * 3600_000);
    expect(fired).toEqual([undefined]);
    s.stop();
    vi.setSystemTime(at(10, 10, 30));
    const t = new AutomationScheduler(store, async (_, late) => void fired.push(late), () => Date.now(), 1000);
    t.start();
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(fired).toEqual([undefined, at(10, 8)]);
    // And the next morning it is on time again.
    await vi.advanceTimersByTimeAsync(21 * 3600_000);
    expect(fired).toHaveLength(3);
    expect(fired[2]).toBeUndefined();
    t.stop();
  });

  it('notices right after waking up that it was time', async () => {
    vi.useFakeTimers({ now: at(9, 23) });
    // While the PC sleeps the clock goes on, but its timers do not.
    let slept = 0;
    const { s, fired } = make(() => Date.now() + slept);
    s.create({ name: 'brief', schedule: eight, action: { type: 'handle', text: 'x' } });
    s.create({ name: 'too old', schedule: { kind: 'daily', hour: 1, minute: 0 }, action: { type: 'handle', text: 'y' } });
    s.start();
    await vi.advanceTimersByTimeAsync(60_000);
    slept = 10.5 * 3600_000;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(fired).toEqual([at(10, 8)]);
    s.stop();
  });

  it('a reminder for one moment comes on time to the second', async () => {
    vi.useFakeTimers({ now: at(9, 7) });
    const { s, fired } = make(() => Date.now());
    s.create({ name: 'tea', schedule: { kind: 'once', at: at(9, 7) + 95_000 }, action: { type: 'notify', message: 'tea' } });
    s.start();
    await vi.advanceTimersByTimeAsync(94_900);
    expect(fired).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(fired).toEqual([undefined]);
    s.stop();
  });
});
