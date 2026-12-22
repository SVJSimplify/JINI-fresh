import { randomUUID } from 'node:crypto';
import { cpus, freemem } from 'node:os';
import type { Employee } from './contracts.js';
import type { Store } from './store.js';

export class CancelledError extends Error {
  constructor(msg = 'task cancelled') {
    super(msg);
    this.name = 'CancelledError';
  }
}

export class DelegationDepthError extends Error {
  constructor(public readonly max: number) {
    super(`maximum delegation depth ${max} exceeded`);
    this.name = 'DelegationDepthError';
  }
}

export const MAX_DELEGATION_DEPTH = 3;

export function deriveConcurrency(cpuCount = cpus().length, free = freemem()): number {
  const byCpu = Math.max(1, cpuCount - 1);
  const byMem = Math.max(1, Math.floor(free / (512 * 1024 * 1024)));
  return Math.max(1, Math.min(8, byCpu, byMem));
}

export interface TaskContext {
  signal: AbortSignal;
  depth: number;
  delegate<T>(spec: TaskSpec<T>): Promise<T>;
}

export interface TaskSpec<T> {
  id?: string;
  title?: string;
  priority?: number;
  run(ctx: TaskContext): Promise<T>;
}

export interface TaskHandle<T> {
  id: string;
  promise: Promise<T>;
  cancel(): void;
}

interface Entry {
  id: string;
  priority: number;
  seq: number;
  depth: number;
  controller: AbortController;
  start(): void;
  reject(e: unknown): void;
}

export class TaskQueue {
  readonly concurrency: number;
  readonly maxDepth: number;
  private running = 0;
  private seq = 0;
  private waiting: Entry[] = [];
  private active = new Map<string, Entry>();

  constructor(opts: { concurrency?: number; maxDepth?: number } = {}) {
    this.concurrency = Math.max(1, opts.concurrency ?? deriveConcurrency());
    this.maxDepth = opts.maxDepth ?? MAX_DELEGATION_DEPTH;
  }

  get stats(): { running: number; queued: number } {
    return { running: this.running, queued: this.waiting.length };
  }

  enqueue<T>(spec: TaskSpec<T>, depth = 0): TaskHandle<T> {
    if (depth > this.maxDepth) throw new DelegationDepthError(this.maxDepth);
    const id = spec.id ?? randomUUID();
    const controller = new AbortController();
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    promise.catch(() => undefined);
    const ctx: TaskContext = {
      signal: controller.signal,
      depth,
      delegate: async <U>(child: TaskSpec<U>): Promise<U> => {
        if (depth + 1 > this.maxDepth) throw new DelegationDepthError(this.maxDepth);
        const h = this.enqueue(child, depth + 1);
        const onAbort = () => h.cancel();
        controller.signal.addEventListener('abort', onAbort, { once: true });
        this.running--;
        this.pump();
        try {
          return await h.promise;
        } finally {
          this.running++;
          controller.signal.removeEventListener('abort', onAbort);
        }
      }
    };
    let settled = false;
    const entry: Entry = {
      id,
      priority: spec.priority ?? 0,
      seq: this.seq++,
      depth,
      controller,
      start: () => {
        this.running++;
        const onAbort = new Promise<never>((_, rej) => {
          if (controller.signal.aborted) rej(new CancelledError());
          controller.signal.addEventListener('abort', () => rej(new CancelledError()), { once: true });
        });
        Promise.race([spec.run(ctx), onAbort])
          .then(
            (v) => {
              if (!settled) {
                settled = true;
                resolve(v);
              }
            },
            (e) => {
              if (!settled) {
                settled = true;
                reject(e);
              }
            }
          )
          .finally(() => {
            this.running--;
            this.active.delete(id);
            this.pump();
          });
      },
      reject: (e) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      }
    };
    this.active.set(id, entry);
    this.waiting.push(entry);
    this.waiting.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    queueMicrotask(() => this.pump());
    return { id, promise, cancel: () => this.cancel(id) };
  }

  cancel(id: string): boolean {
    const e = this.active.get(id);
    if (!e) return false;
    const i = this.waiting.indexOf(e);
    if (i >= 0) {
      this.waiting.splice(i, 1);
      this.active.delete(id);
      e.reject(new CancelledError());
      return true;
    }
    e.controller.abort();
    return true;
  }

  cancelAll(): void {
    for (const id of [...this.active.keys()]) this.cancel(id);
  }

  private pump(): void {
    while (this.running < this.concurrency && this.waiting.length) {
      this.waiting.shift()!.start();
    }
  }

  async idle(): Promise<void> {
    while (this.running > 0 || this.waiting.length > 0) await new Promise((r) => setTimeout(r, 5));
  }
}

export interface NewEmployee {
  name: string;
  role: string;
  instructions?: string;
  skills?: string[];
  mcpServers?: string[];
  permissions?: string[];
}

export class Workforce {
  constructor(
    private readonly store: Store,
    readonly queue: TaskQueue = new TaskQueue()
  ) {
    // Nothing survives a restart, so anyone still marked busy is not.
    for (const e of store.listEmployees()) if (e.status === 'busy') store.saveEmployee({ ...e, status: 'idle' });
  }

  private readonly running = new Map<string, number>();

  create(input: NewEmployee): Employee {
    if (!input.name.trim()) throw new Error('employee name required');
    const e: Employee = {
      id: randomUUID(),
      name: input.name.trim(),
      role: input.role.trim(),
      instructions: input.instructions ?? '',
      skills: input.skills ?? [],
      mcpServers: input.mcpServers ?? [],
      permissions: input.permissions ?? [],
      status: 'idle',
      stats: { done: 0, failed: 0 }
    };
    this.store.saveEmployee(e);
    return e;
  }

  list(): Employee[] {
    return this.store.listEmployees();
  }

  get(id: string): Employee | undefined {
    return this.store.getEmployee(id);
  }

  findByName(name: string): Employee | undefined {
    const n = name.trim().toLowerCase();
    if (!n) return undefined;
    const all = this.list();
    const exact = all.find((e) => e.name.toLowerCase() === n);
    if (exact) return exact;
    const hits = all.filter((e) => e.name.toLowerCase().includes(n));
    return hits.length === 1 ? hits[0] : undefined;
  }

  update(id: string, patch: Partial<Omit<Employee, 'id'>>): Employee {
    const e = this.get(id);
    if (!e) throw new Error(`unknown employee ${id}`);
    const n = { ...e, ...patch, id };
    this.store.saveEmployee(n);
    return n;
  }

  remove(id: string): boolean {
    return this.store.deleteEmployee(id);
  }

  assign<T>(employeeId: string, spec: TaskSpec<T>): TaskHandle<T> {
    const emp = this.get(employeeId);
    if (!emp) throw new Error(`unknown employee ${employeeId}`);
    if (emp.status === 'disabled') throw new Error(`employee ${emp.name} is disabled`);
    const inner = spec.run;
    const wrapped: TaskSpec<T> = {
      ...spec,
      run: async (ctx) => {
        this.running.set(employeeId, (this.running.get(employeeId) ?? 0) + 1);
        this.update(employeeId, { status: 'busy' });
        let settled = false;
        const settle = (key: 'done' | 'failed') => {
          if (settled) return;
          settled = true;
          const left = Math.max(0, (this.running.get(employeeId) ?? 1) - 1);
          this.running.set(employeeId, left);
          const cur = this.get(employeeId);
          if (cur) this.update(employeeId, { status: left ? 'busy' : 'idle', stats: { ...cur.stats, [key]: cur.stats[key] + 1 } });
        };
        // Cancelled work may ignore the signal, but the agent is free again either way.
        const onAbort = () => settle('failed');
        ctx.signal.addEventListener('abort', onAbort, { once: true });
        try {
          const r = await inner(ctx);
          settle('done');
          return r;
        } catch (err) {
          settle('failed');
          throw err;
        } finally {
          ctx.signal.removeEventListener('abort', onAbort);
        }
      }
    };
    return this.queue.enqueue(wrapped);
  }
}
