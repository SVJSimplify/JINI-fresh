import { describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';
import { CancelledError, DelegationDepthError, TaskQueue, Workforce, deriveConcurrency } from '../src/workforce.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('workforce', () => {
  it('derives bounded concurrency', () => {
    expect(deriveConcurrency(1, 10 ** 12)).toBe(1);
    expect(deriveConcurrency(64, 10 ** 12)).toBe(8);
    expect(deriveConcurrency(16, 600 * 1024 * 1024)).toBe(1);
  });

  it('respects concurrency limit and priority', async () => {
    const q = new TaskQueue({ concurrency: 2 });
    let cur = 0;
    let max = 0;
    const order: string[] = [];
    const mk = (n: string, p: number) =>
      q.enqueue({
        priority: p,
        run: async () => {
          cur++;
          max = Math.max(max, cur);
          order.push(n);
          await sleep(20);
          cur--;
          return n;
        }
      });
    const hs = [mk('a', 0), mk('b', 0), mk('low', 0), mk('high', 10)];
    expect(await Promise.all(hs.map((h) => h.promise))).toEqual(['a', 'b', 'low', 'high']);
    expect(max).toBe(2);
    expect(order.indexOf('high')).toBeLessThan(order.indexOf('low'));
  });

  it('cancels queued and running tasks', async () => {
    const q = new TaskQueue({ concurrency: 1 });
    let aborted = false;
    const running = q.enqueue({
      run: ({ signal }) =>
        new Promise<string>((res) => {
          signal.addEventListener('abort', () => {
            aborted = true;
          });
          setTimeout(() => res('late'), 500);
        })
    });
    const queued = q.enqueue({ run: async () => 'never' });
    await sleep(10);
    queued.cancel();
    await expect(queued.promise).rejects.toBeInstanceOf(CancelledError);
    running.cancel();
    await expect(running.promise).rejects.toBeInstanceOf(CancelledError);
    expect(aborted).toBe(true);
    const next = q.enqueue({ run: async () => 'ok' });
    expect(await next.promise).toBe('ok');
  });

  it('limits delegation depth to 3 without deadlocking', async () => {
    const q = new TaskQueue({ concurrency: 1 });
    const h = q.enqueue({
      run: (c0) =>
        c0.delegate({
          run: (c1) =>
            c1.delegate({
              run: (c2) =>
                c2.delegate({
                  run: async (c3) => c3.delegate({ run: async () => 'too deep' }).catch((e: unknown) => e)
                })
            })
        })
    });
    expect(await h.promise).toBeInstanceOf(DelegationDepthError);
    const ok = q.enqueue({ run: (c0) => c0.delegate({ run: async (c1) => c1.depth }) });
    expect(await ok.promise).toBe(1);
  });

  it('persists employees and tracks stats', async () => {
    const s = new Store(':memory:');
    const w = new Workforce(s, new TaskQueue({ concurrency: 2 }));
    const e = w.create({ name: 'Ada', role: 'researcher', skills: ['web'] });
    expect(w.list()).toHaveLength(1);
    await w.assign(e.id, { run: async () => 1 }).promise;
    await w
      .assign(e.id, {
        run: async () => {
          throw new Error('x');
        }
      })
      .promise.catch(() => undefined);
    expect(w.get(e.id)!.stats).toEqual({ done: 1, failed: 1 });
    expect(w.get(e.id)!.status).toBe('idle');
  });

  it('finds employees by name case-insensitively and removes them', () => {
    const w = new Workforce(new Store(':memory:'), new TaskQueue({ concurrency: 1 }));
    const e = w.create({ name: 'Researcher', role: 'research' });
    expect(w.findByName('researcher')?.id).toBe(e.id);
    expect(w.findByName('RESEARCHER')?.id).toBe(e.id);
    expect(w.findByName('search')).toBeUndefined();
    expect(w.findByName('nobody')).toBeUndefined();
    expect(w.remove(e.id)).toBe(true);
    expect(w.findByName('researcher')).toBeUndefined();
  });
});
