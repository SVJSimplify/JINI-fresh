import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Aside } from './contracts.js';
import type { MessagePart } from './sessions.js';
import { onlyShows, pieces, safe, type Shell } from './terminal.js';
import { ready, skipBlocked, type Draft, type Step } from './plan.js';

/**
 * Work that goes on while the conversation stays free. A job is a plan being carried out: it keeps its
 * steps, who does each, what came out and why something failed, survives a restart, and is told about
 * once the conversation pauses. How a step is done is decided outside; this file keeps the books.
 */

export type JobState = 'working' | 'waiting' | 'done' | 'partly' | 'failed' | 'stopped';

export interface Job {
  /** Short number people and models can say. */
  no: number;
  id: string;
  sessionId?: string;
  goal: string;
  /** What the user said, word for word. */
  request: string;
  steps: Step[];
  state: JobState;
  /** Why it waits, in words for the user, or the question it has. */
  waits?: string;
  /** Set when it waits for an answer rather than for time. */
  asks?: boolean;
  answer: string;
  /** What shows that the goal was met, or what is missing. */
  evidence?: string;
  /** Things the user said about it while it ran. */
  notes: string[];
  /** Notes from earlier work its plan was made with. */
  used?: string[];
  /** Which language model did it. */
  model?: string;
  /** Planned, and waiting for a yes before anything is done. */
  draft?: boolean;
  /** Started as an ordinary answer that took long. It cannot be picked up again after a restart. */
  loose?: boolean;
  changes: number;
  told: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StepOutcome {
  state: 'done' | 'failed' | 'ask';
  text: string;
}

export interface JobWork {
  /** Carry out one step. Throwing counts as failed. */
  step(job: Job, step: Step, signal: AbortSignal): Promise<StepOutcome>;
  /** Look at the whole: was the goal met, and what is the answer for the user? */
  check(job: Job, step: Step, signal: AbortSignal): Promise<{ met: boolean; evidence: string; answer: string }>;
  /** New steps after something failed or the user changed their mind. Null keeps the old ones. */
  replan(job: Job, why: string, signal: AbortSignal): Promise<Step[] | null>;
}

/** Tools that only look. A step that did nothing else can simply be done again. */
export type LooksOnly = (tool: string) => boolean;

const MAX_CHANGES = 3;
const KEEP = 200;

/** Doing these a second time changes nothing: a page opened in the background, a file read or written once more, a fact saved. */
const AGAIN = new Set(['web_open', 'read_file', 'search_files', 'save_file', 'open_search', 'remember', 'note_app', 'command_output']);
/** Only looks, or makes a folder: a folder that is already there stays as it is. */
const harmless = (a: { command?: string; shell?: Shell } = {}): boolean => {
  const parts = pieces(String(a.command ?? ''), a.shell);
  return !!parts?.length && parts.every((p) => onlyShows(p, a.shell) || /^(mkdir|md)\s[^$`(){}<>]*$/i.test(p));
};
const again = (t: Step['tools'][number]) => AGAIN.has(t.tool) || (t.tool === 'run_command' && harmless(t.args as { command?: string; shell?: Shell } | undefined));

export class Jobs {
  private readonly live = new Map<string, { job: Job; ac: AbortController; stepAc?: AbortController; changed?: string }>();
  onChange?: (j: Job) => void;
  /** A job ended or needs an answer. Saying so is up to the conversation. */
  onNews?: (j: Job) => void;
  /** A job is over, one way or the other. */
  onEnd?: (j: Job) => void;
  /** After a restart: a job whose plan was never made. Answer with give(). */
  onUnplanned?: (j: Job) => void;

  constructor(
    private readonly db: DatabaseSync,
    private readonly work: JobWork,
    private readonly looksOnly: LooksOnly,
    private readonly now: () => number = Date.now
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, no INTEGER NOT NULL, session_id TEXT, state TEXT NOT NULL, updated INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS jobs_session ON jobs(session_id, updated);
    `);
  }

  private write(j: Job): void {
    j.updatedAt = this.now();
    this.db
      .prepare('INSERT INTO jobs (id, no, session_id, state, updated, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated = excluded.updated, data = excluded.data')
      .run(j.id, j.no, j.sessionId ?? null, j.state, j.updatedAt, JSON.stringify(j));
    this.onChange?.(structuredClone(j));
  }

  private make(p: { goal: string; request: string; steps: Step[]; sessionId?: string }): Job {
    const no = ((this.db.prepare('SELECT max(no) AS n FROM jobs').get() as { n: number | null }).n ?? 0) + 1;
    const t = this.now();
    this.db.prepare("DELETE FROM jobs WHERE state NOT IN ('working', 'waiting') AND no <= ?").run(no - KEEP);
    return { no, id: randomUUID(), sessionId: p.sessionId, goal: p.goal, request: p.request, steps: p.steps, state: 'working', answer: '', notes: [], changes: 0, told: false, createdAt: t, updatedAt: t };
  }

  start(draft: Draft, request: string, sessionId?: string): Job {
    const job = this.make({ ...draft, request, sessionId });
    this.run(job);
    return structuredClone(job);
  }

  /** Only a proposal. Nothing happens until go(). */
  propose(draft: Draft, request: string, sessionId?: string): Job {
    const job = this.make({ ...draft, request, sessionId });
    Object.assign(job, { state: 'waiting', asks: true, draft: true, waits: 'Should I start?', told: true });
    this.write(job);
    return structuredClone(job);
  }

  go(id: string): Job | undefined {
    const j = this.get(id);
    if (!j?.draft || j.state !== 'waiting') return undefined;
    Object.assign(j, { state: 'working', asks: false, draft: false, waits: undefined, told: false });
    this.run(j);
    return structuredClone(j);
  }

  /** Taken on before the plan is there. give() brings the plan, or null when it is one piece of work. */
  begin(request: string, sessionId?: string): Job {
    const job = this.make({ goal: request.replace(/\s+/g, ' ').slice(0, 120), request, sessionId, steps: [] });
    this.live.set(job.id, { job, ac: new AbortController() });
    this.write(job);
    return structuredClone(job);
  }

  /** Written down with the job: which notes and which model it was planned with. */
  mark(id: string, p: Pick<Job, 'used' | 'model'>): void {
    const j = this.live.get(id)?.job ?? this.get(id);
    if (!j) return;
    Object.assign(j, p);
    this.write(j);
  }

  signal(id: string): AbortSignal | undefined {
    return this.live.get(id)?.ac.signal;
  }

  give(id: string, draft: Draft | null): void {
    const l = this.live.get(id);
    if (!l || l.job.steps.length) return;
    if (draft) Object.assign(l.job, draft);
    else l.job.steps = [{ id: 's1', text: l.job.request.replace(/\s+/g, ' ').slice(0, 200), who: 'Jini', needs: [], state: 'todo', tools: [] }];
    this.run(l.job);
  }

  /** Work that was started in the conversation and turned out to take long. Whoever started it reports back. */
  adopt(goal: string, sessionId: string | undefined, ac: AbortController, tools: Step['tools']): { id: string; no: number; tool(t: Step['tools'][number]): void; aside(a: Aside): void; end(state: 'done' | 'failed' | 'stopped', answer: string): void } {
    const job = this.make({ goal, request: goal, sessionId, steps: [{ id: 's1', text: goal, who: 'Jini', needs: [], state: 'doing', tools: [...tools] }] });
    job.loose = true;
    this.live.set(job.id, { job, ac });
    this.write(job);
    return {
      id: job.id,
      no: job.no,
      tool: (t) => {
        note(job.steps[0]!, t);
        this.write(job);
      },
      aside: (a) => this.aside(job.id, 's1', a),
      end: (state, answer) => {
        if (!this.live.delete(job.id)) return;
        Object.assign(job.steps[0]!, { state: state === 'done' ? 'done' : state === 'failed' ? 'failed' : 'skipped', result: answer });
        Object.assign(job, { state, answer });
        this.write(job);
        this.onEnd?.(structuredClone(job));
        this.onNews?.(structuredClone(job));
      }
    };
  }

  private run(job: Job): void {
    const was = this.live.get(job.id);
    const l = { job, ac: was?.ac ?? new AbortController(), changed: was?.changed };
    this.live.set(job.id, l);
    this.write(job);
    void this.loop(l).catch((e: Error) => {
      if (this.live.get(job.id) !== l) return;
      this.finish(job, 'failed', `It went wrong: ${e.message}`);
    });
  }

  private finish(job: Job, state: JobState, answer?: string): void {
    this.live.delete(job.id);
    job.state = state;
    if (answer !== undefined) job.answer = answer;
    job.waits = undefined;
    job.asks = false;
    for (const s of job.steps) {
      if (s.state === 'doing' || s.state === 'todo') s.state = 'skipped';
      for (const t of s.tools) if (t.status === 'running') t.status = 'cancelled';
    }
    job.told = false;
    this.write(job);
    this.onEnd?.(structuredClone(job));
    this.onNews?.(structuredClone(job));
  }

  /**
   * Steps that do not need each other are done side by side, one for each worker. Whoever has two of them does
   * one after the other. A question, a failure or a change waits until everybody has put down what they hold.
   */
  private async loop(l: { job: Job; ac: AbortController; stepAc?: AbortController; changed?: string; looks?: number }): Promise<void> {
    const { job, ac } = l;
    const going = new Map<Step, Promise<{ step: Step; r: StepOutcome }>>();
    let question: string | undefined;
    let broke: Step[] = [];
    for (;;) {
      if (ac.signal.aborted) return;
      if (!going.size) {
        if (l.changed !== undefined) {
          const why = l.changed;
          l.changed = undefined;
          question = undefined;
          broke = [];
          await this.revise(job, `The user now says about this: "${why}". Follow that.`, ac.signal);
          continue;
        }
        if (question !== undefined) {
          this.pause(job, question, true);
          this.live.delete(job.id);
          return;
        }
        if (broke.length) {
          const what = broke.map((s) => `The step "${s.text}" did not work: ${(s.result ?? '').slice(0, 400)}.`).join(' ');
          broke = [];
          if (job.changes < MAX_CHANGES) await this.revise(job, `${what} Find another way to reach the goal, or leave that part out if there is none.`, ac.signal);
          skipBlocked(job.steps);
          continue;
        }
      }
      const free = l.changed !== undefined || question !== undefined || broke.length ? [] : ready(job.steps).filter((s) => !s.check);
      if (!going.size) l.stepAc = new AbortController();
      const signal = AbortSignal.any([ac.signal, l.stepAc!.signal]);
      let more = false;
      for (const step of free) {
        if ([...going.keys()].some((x) => x.who === step.who)) continue;
        Object.assign(step, { state: 'doing', startedAt: this.now(), endedAt: undefined });
        job.state = 'working';
        more = true;
        going.set(step, Promise.resolve().then(() => this.work.step(job, step, signal)).then((r) => ({ step, r }), (e: Error) => ({ step, r: { state: 'failed', text: e.message } as StepOutcome })));
      }
      if (more) this.write(job);
      if (!going.size) {
        const last = job.steps.find((s) => s.check && s.state === 'todo');
        if (!last) return this.finish(job, this.outcome(job), job.steps.filter((s) => s.state === 'done').at(-1)?.result ?? job.steps.at(-1)?.result);
        if (await this.lastLook(l, last, signal)) return;
        continue;
      }
      const { step, r } = await Promise.race(going.values());
      going.delete(step);
      step.endedAt = this.now();
      if (ac.signal.aborted) return;
      for (const t of step.tools) if (t.status === 'running') t.status = 'cancelled';
      if (l.changed !== undefined) {
        // The user changed something in the middle of it. What it got so far is only kept if it had finished.
        Object.assign(step, r.state === 'done' && !l.stepAc!.signal.aborted ? { state: 'done', result: r.text } : { state: 'todo' });
        continue;
      }
      step.result = r.text;
      if (r.state === 'ask') {
        step.state = 'todo';
        question ??= r.text;
      } else {
        step.state = r.state;
        if (r.state === 'failed') broke.push(step);
      }
      this.write(job);
    }
  }

  /** Was the goal met? True when the job is over, or was stopped. */
  private async lastLook(l: { job: Job; ac: AbortController; changed?: string; looks?: number }, step: Step, signal: AbortSignal): Promise<boolean> {
    const { job, ac } = l;
    Object.assign(step, { state: 'doing', startedAt: this.now(), endedAt: undefined });
    job.state = 'working';
    this.write(job);
    const c = await this.work.check(job, step, signal).catch(() => {
      if (signal.aborted) return undefined;
      // Not being able to look is no sign that it went wrong. The steps said how they went.
      const done = job.steps.filter((s) => s.state === 'done' && !s.check);
      return { met: this.outcome(job) === 'done', evidence: 'Every step reported that it worked. I could not look at it once more myself.', answer: done.at(-1)?.result ?? '' };
    });
    step.endedAt = this.now();
    if (ac.signal.aborted) return true;
    if (!c) {
      step.state = 'todo';
      return false;
    }
    step.state = c.met ? 'done' : 'failed';
    step.result = c.evidence;
    job.evidence = c.evidence;
    // Not there yet: what is missing becomes the next steps, once. After that the person hears how far it got, instead of waiting for work that never ends.
    l.looks = (l.looks ?? 0) + 1;
    if (!c.met && l.looks < 2 && job.changes < MAX_CHANGES + 2) {
      this.write(job);
      await this.revise(job, `Looking at the whole, the goal is not met yet: ${c.evidence.slice(0, 600)}. Plan what is still missing.`, ac.signal);
      if (ac.signal.aborted) return true;
      if (l.changed !== undefined || job.steps.some((s) => s.state === 'todo' && !s.check)) return false;
    }
    const did = job.steps.filter((s) => s.state === 'done' && !s.check);
    this.finish(job, c.met ? this.outcome(job) : did.length ? 'partly' : 'failed', c.answer || did.map((s) => s.result).filter(Boolean).at(-1) || c.evidence);
    return true;
  }

  /** A step that failed and was done another way does not count against the whole. */
  private outcome(job: Job): JobState {
    const real = job.steps.filter((s) => !s.check);
    if (!real.some((s) => s.state === 'done')) return 'failed';
    return real.some((s) => (s.state === 'failed' && !s.replaced) || s.state === 'skipped') ? 'partly' : 'done';
  }

  private async revise(job: Job, why: string, signal: AbortSignal): Promise<void> {
    job.changes++;
    const next = await this.work.replan(job, why, signal).catch(() => null);
    if (signal.aborted) return;
    // What failed stays in view, as part of what happened.
    if (next) for (const s of job.steps) if (s.state === 'failed' && next.some((n) => !n.check && n.state === 'todo')) s.replaced = true;
    if (next) job.steps = [...job.steps.filter((s) => s.state === 'done' || (s.state === 'failed' && !s.check)), ...next.filter((n) => !job.steps.some((s) => s.id === n.id && s.state === 'done'))];
    this.write(job);
  }

  private pause(job: Job, why: string, asks: boolean): void {
    job.state = 'waiting';
    job.waits = why;
    job.asks = asks;
    job.told = false;
    this.write(job);
    if (asks) this.onNews?.(structuredClone(job));
  }

  /** It cannot go on right now, for a reason that passes by itself. */
  hold(id: string, why: string | undefined): void {
    const l = this.live.get(id);
    if (!l || l.job.asks) return;
    if ((l.job.waits ?? '') === (why ?? '')) return;
    l.job.waits = why;
    l.job.state = why ? 'waiting' : 'working';
    this.write(l.job);
  }

  tool(id: string, stepId: string, t: Step['tools'][number]): void {
    const l = this.live.get(id);
    const s = l?.job.steps.find((x) => x.id === stepId);
    if (!l || !s) return;
    note(s, t);
    this.write(l.job);
  }

  /** Where one can see it being done. */
  watch(id: string, stepId: string, view: string): void {
    const l = this.live.get(id);
    const s = l?.job.steps.find((x) => x.id === stepId);
    if (!l || !s) return;
    s.view = view;
    this.write(l.job);
  }

  aside(id: string, stepId: string, a: Aside): void {
    const l = this.live.get(id);
    const s = l?.job.steps.find((x) => x.id === stepId);
    if (!l || !s) return;
    s.asides = [...(s.asides ?? []).filter((x) => x.id !== a.id), a].slice(-40);
    this.write(l.job);
  }

  /** The user said something about a job: a change, or the answer it was waiting for. */
  change(id: string, said: string): Job | undefined {
    const l = this.live.get(id);
    if (l) {
      l.job.notes.push(said);
      l.changed = l.changed ? `${l.changed}. ${said}` : said;
      l.stepAc?.abort(new Error('changed'));
      this.write(l.job);
      return structuredClone(l.job);
    }
    const j = this.get(id);
    if (!j || (j.state !== 'waiting' && j.state !== 'stopped' && j.state !== 'partly' && j.state !== 'failed')) return undefined;
    const answered = j.asks;
    j.notes.push(answered ? `Asked "${j.waits}", the user said: ${said}` : said);
    Object.assign(j, { state: 'working', waits: undefined, asks: false, told: false });
    for (const s of j.steps) if (s.check || s.state === 'skipped') s.state = 'todo';
    if (j.loose || !j.steps.length) return undefined;
    if (j.draft) j.draft = false;
    const nl: { job: Job; ac: AbortController; changed?: string } = { job: j, ac: new AbortController() };
    if (!answered) nl.changed = said;
    this.live.set(j.id, nl);
    this.write(j);
    void this.loop(nl).catch((e: Error) => this.finish(j, 'failed', `It went wrong: ${e.message}`));
    return structuredClone(j);
  }

  stop(id: string): boolean {
    const l = this.live.get(id);
    const j = l?.job ?? this.get(id);
    if (!j || (j.state !== 'working' && j.state !== 'waiting')) return false;
    l?.ac.abort(new Error('stopped'));
    this.live.delete(id);
    const did = j.steps.filter((s) => s.state === 'done').length;
    for (const s of j.steps) if (s.state === 'doing' || s.state === 'todo') s.state = 'skipped';
    // The person stopped it, so there is nothing to tell them.
    Object.assign(j, { state: 'stopped', waits: undefined, asks: false, told: true, answer: did ? `Stopped after ${did} of ${j.steps.filter((s) => !s.check).length} steps.` : 'Stopped before anything was done.' });
    this.write(j);
    return true;
  }

  stopAll(): void {
    for (const l of this.live.values()) l.ac.abort(new Error('closing'));
    this.live.clear();
  }

  /**
   * After a restart. A step that had only looked at things is simply done again. If it may have changed
   * something, the user is asked, because doing it twice could be worse than not at all.
   */
  resume(): void {
    for (const r of this.db.prepare("SELECT data FROM jobs WHERE state IN ('working', 'waiting') ORDER BY no").all() as { data: string }[]) {
      const j = JSON.parse(r.data) as Job;
      if (this.live.has(j.id) || j.asks) continue;
      const cut = j.steps.filter((s) => s.state === 'doing');
      const unsure = cut.filter((s) => s.tools.some((t) => !this.looksOnly(t.tool) && !again(t)));
      const risky = unsure[0];
      for (const s of cut) {
        s.state = 'todo';
        for (const t of s.tools) if (t.status === 'running') t.status = 'cancelled';
      }
      // Work without a plan of its own cannot be picked up where it was.
      if (!j.steps.length) {
        this.live.set(j.id, { job: j, ac: new AbortController() });
        this.onUnplanned?.(structuredClone(j));
        continue;
      }
      if (j.loose) {
        this.finish(j, 'stopped', `I was closed in the middle of this: ${j.goal}. Ask me again if you still need it.`);
        continue;
      }
      const last = risky?.tools.filter((t) => !this.looksOnly(t.tool) && !again(t)).at(-1);
      const command = last?.tool === 'run_command' ? (last.args as { command?: string } | undefined)?.command : undefined;
      if (risky) this.pause(j, `I was closed in the middle of ${unsure.map((s) => `"${s.text}"`).join(' and ')}, so part of it may already have happened${command ? ` (I was running “${safe(command.slice(0, 120))}”)` : ''}. Should I do ${unsure.length > 1 ? 'those steps' : 'that step'} again, skip ${unsure.length > 1 ? 'them' : 'it'}, or stop?`, true);
      else {
        j.waits = undefined;
        j.state = 'working';
        this.run(j);
      }
    }
  }

  get(id: string): Job | undefined {
    const l = this.live.get(id);
    if (l) return structuredClone(l.job);
    const r = this.db.prepare('SELECT data FROM jobs WHERE id = ?').get(id) as { data: string } | undefined;
    return r && (JSON.parse(r.data) as Job);
  }

  list(sessionId?: string, limit = 40): Job[] {
    const rows = sessionId ? this.db.prepare('SELECT data FROM jobs WHERE session_id = ? ORDER BY no DESC LIMIT ?').all(sessionId, limit) : this.db.prepare('SELECT data FROM jobs ORDER BY no DESC LIMIT ?').all(limit);
    return (rows as { data: string }[]).map((r) => JSON.parse(r.data) as Job);
  }

  open(): Job[] {
    return (this.db.prepare("SELECT data FROM jobs WHERE state IN ('working', 'waiting') ORDER BY no").all() as { data: string }[]).map((r) => JSON.parse(r.data) as Job);
  }

  /** The job somebody means: by number, by words, or the only one there is. Otherwise the choices. */
  find(which: string | number | undefined, sessionId?: string): Job | { choices: Job[] } {
    const open = this.open();
    const n = Number(String(which ?? '').replace(/^#/, ''));
    if (Number.isInteger(n) && n > 0) {
      const hit = open.find((j) => j.no === n) ?? this.list().find((j) => j.no === n);
      return hit ?? { choices: open };
    }
    const words = String(which ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    if (words.length) {
      const hits = open.filter((j) => words.some((w) => `${j.goal} ${j.request}`.toLowerCase().includes(w)));
      if (hits.length === 1) return hits[0]!;
      if (hits.length > 1) return { choices: hits };
    }
    const here = open.filter((j) => j.sessionId === sessionId);
    return open.length === 1 ? open[0]! : here.length === 1 && !words.length ? here[0]! : { choices: open };
  }

  tell(ids: string[]): void {
    for (const id of ids) {
      const l = this.live.get(id);
      const j = l?.job ?? this.get(id);
      if (!j) continue;
      j.told = true;
      this.write(j);
    }
  }

  untold(sessionId: string): Job[] {
    return this.list(sessionId).filter((j) => !j.told && (j.asks || !['working', 'waiting'].includes(j.state))).reverse();
  }

  removeSession(sessionId: string): void {
    for (const j of this.open()) if (j.sessionId === sessionId) this.stop(j.id);
    this.db.prepare('DELETE FROM jobs WHERE session_id = ?').run(sessionId);
  }
}

function note(s: Step, t: Step['tools'][number]): void {
  const list = s.tools;
  const at = t.key ? list.findIndex((x) => x.key === t.key) : -1;
  if (at >= 0) list[at] = { ...list[at], ...t, ms: t.status !== 'running' && list[at]!.startedAt ? Date.now() - list[at]!.startedAt! : list[at]!.ms };
  else list.push({ startedAt: Date.now(), ...t });
  if (list.length > 60) list.splice(0, list.length - 60);
}

const WORD: Record<Step['state'], string> = { todo: 'to do', doing: 'doing now', done: 'done', failed: 'did not work', skipped: 'left out' };

/** What the conversation knows about work in the background. */
export function describeJobs(jobs: Job[], now = Date.now()): string {
  return jobs
    .map((j) => {
      const real = j.steps.filter((s) => !s.check);
      const done = real.filter((s) => s.state === 'done').length;
      const head = `#${j.no} ${j.goal} [${j.state}${j.waits ? `: ${j.waits}` : ''}, ${done} of ${real.length} steps done, started ${Math.max(1, Math.round((now - j.createdAt) / 60000))} min ago]`;
      const steps = j.steps.length > 2 ? `\n${j.steps.map((s) => `   - ${s.text} (${s.who}): ${WORD[s.state]}${s.result ? `. ${s.result.replace(/\s+/g, ' ').slice(0, 220)}` : ''}`).join('\n')}` : '';
      return `${head}${steps}${j.answer ? `\n   Result: ${j.answer.replace(/\s+/g, ' ').slice(0, 500)}` : ''}`;
    })
    .join('\n');
}

/** The steps of a job as they are kept with a message, so the chat can show what was done for the answer. */
export function partsOf(j: Job): MessagePart[] {
  return j.steps.flatMap((s): MessagePart[] => {
    if (!s.tools.length && !s.asides?.length) return [];
    const done = [
      ...s.tools.map((t, i): [number, MessagePart] => [t.startedAt ?? j.createdAt + i, { type: 'tool', callId: t.key ?? `${j.id}-${s.id}-${i}`, tool: t.tool, args: t.args, status: t.status === 'running' ? 'failed' : (t.status as 'ok'), message: t.out ?? t.note, startedAt: t.startedAt, ms: t.ms }]),
      ...(s.asides ?? []).map((a): [number, MessagePart] => [a.at, a])
    ].sort((a, b) => a[0] - b[0]);
    const head: MessagePart[] = j.steps.length > 1 ? [{ type: 'aside', id: `${j.id}-${s.id}`, kind: 'say', text: s.text, at: done[0]![0] }] : [];
    return [...head, ...done.map(([, p]) => p)];
  });
}
