import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/** One piece of work given to an agent, a coding agent or a helper: what it was, each step, and how it ended. */
export interface Run {
  id: string;
  /** Who does it: an agent's id, or "code:claude" and so on. */
  who: string;
  name: string;
  task: string;
  sessionId?: string;
  /** The folder it works in, when it has one. */
  folder?: string;
  /** The terminal in which it can be watched. */
  view?: string;
  /** Its own plan, when it makes one. */
  plan?: { text: string; done: boolean; now?: boolean }[];
  /** Given by hand on the Agents page, so its end is told there. */
  byHand?: boolean;
  status: 'running' | 'done' | 'failed' | 'stopped';
  steps: RunStep[];
  result: string;
  startedAt: number;
  endedAt?: number;
}

export interface RunStep {
  what: string;
  tool?: string;
  args?: unknown;
  status: string;
  note?: string;
  startedAt?: number;
  ms?: number;
  /** All it answered, shortened. */
  out?: string;
}

const KEEP_STEPS = 80;
const KEEP_PER_WORKER = 50;

export class RunLog {
  private readonly live = new Map<string, Run>();
  onChange?: (r: Run) => void;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, who TEXT NOT NULL, session_id TEXT, started INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runs_who ON runs(who, started);
    `);
    // Nothing keeps running while Jini is closed.
    for (const r of db.prepare("SELECT data FROM runs WHERE status = 'running'").all() as { data: string }[]) {
      const run = JSON.parse(r.data) as Run;
      this.write({ ...run, status: 'stopped', result: run.result || 'Jini was closed before this was finished.', endedAt: this.now(), steps: run.steps.map((s) => (s.status === 'running' ? { ...s, status: 'cancelled' } : s)) });
    }
  }

  private write(r: Run): void {
    this.db
      .prepare('INSERT INTO runs (id, who, session_id, started, status, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data')
      .run(r.id, r.who, r.sessionId ?? null, r.startedAt, r.status, JSON.stringify(r));
  }

  start(who: string, name: string, task: string, sessionId?: string, folder?: string): Run {
    const r: Run = { id: randomUUID(), who, name, task, sessionId, ...(folder ? { folder } : {}), status: 'running', steps: [], result: '', startedAt: this.now() };
    this.live.set(r.id, r);
    this.write(r);
    const old = this.db.prepare('SELECT id FROM runs WHERE who = ? ORDER BY started DESC LIMIT -1 OFFSET ?').all(who, KEEP_PER_WORKER) as { id: string }[];
    for (const o of old) this.db.prepare('DELETE FROM runs WHERE id = ?').run(o.id);
    this.onChange?.(structuredClone(r));
    return r;
  }

  /** Add a step, or update the one with the same key. */
  step(id: string, key: string, s: RunStep, plan?: Run['plan']): void {
    const r = this.live.get(id);
    if (!r) return;
    if (plan) r.plan = plan;
    const keyed = r.steps as (RunStep & { key?: string })[];
    const at = keyed.findIndex((x) => x.key === key);
    if (at >= 0) keyed[at] = { ...keyed[at], ...s, key, ...(s.status !== 'running' && keyed[at]!.startedAt ? { ms: this.now() - keyed[at]!.startedAt! } : {}) };
    else keyed.push({ startedAt: this.now(), ...s, key });
    if (keyed.length > KEEP_STEPS) keyed.splice(0, keyed.length - KEEP_STEPS);
    this.write(r);
    this.onChange?.(structuredClone(r));
  }

  end(id: string, status: 'done' | 'failed' | 'stopped', result: string): Run | undefined {
    const r = this.live.get(id);
    if (!r) return undefined;
    this.live.delete(id);
    Object.assign(r, { status, result: result.slice(0, 12000), endedAt: this.now(), steps: r.steps.map((s) => (s.status === 'running' ? { ...s, status: status === 'done' ? 'ok' : 'cancelled' } : s)) });
    this.write(r);
    this.onChange?.(structuredClone(r));
    return r;
  }

  view(id: string, terminal: string): void {
    const r = this.live.get(id);
    if (r) r.view = terminal;
  }

  /** Notes that a person gave this work on the Agents page. */
  byHand(id: string): void {
    const r = this.live.get(id);
    if (!r) return;
    r.byHand = true;
    this.write(r);
    this.onChange?.(structuredClone(r));
  }

  /** The latest work of everybody, newest first. */
  recent(limit = 12): Run[] {
    return (this.db.prepare("SELECT data FROM runs WHERE status != 'running' ORDER BY started DESC LIMIT ?").all(limit) as { data: string }[]).map((r) => JSON.parse(r.data) as Run);
  }

  get(id: string): Run | undefined {
    const live = this.live.get(id);
    if (live) return structuredClone(live);
    const r = this.db.prepare('SELECT data FROM runs WHERE id = ?').get(id) as { data: string } | undefined;
    return r && (JSON.parse(r.data) as Run);
  }

  of(who: string, limit = 10): Run[] {
    return (this.db.prepare('SELECT data FROM runs WHERE who = ? ORDER BY started DESC, rowid DESC LIMIT ?').all(who, limit) as { data: string }[]).map((r) => JSON.parse(r.data) as Run);
  }

  forSession(sessionId: string, limit = 50): Run[] {
    return (this.db.prepare('SELECT data FROM runs WHERE session_id = ? ORDER BY started DESC LIMIT ?').all(sessionId, limit) as { data: string }[]).map((r) => JSON.parse(r.data) as Run);
  }

  running(): Run[] {
    return [...this.live.values()].map((r) => structuredClone(r));
  }

  removeOf(who: string): void {
    this.db.prepare('DELETE FROM runs WHERE who = ?').run(who);
  }

  removeSession(sessionId: string): void {
    this.db.prepare("DELETE FROM runs WHERE session_id = ? AND status != 'running'").run(sessionId);
  }
}
