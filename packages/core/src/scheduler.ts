import { randomUUID } from 'node:crypto';
import type { Automation, AutomationAction, AutomationRun, Schedule } from './contracts.js';
import type { Store } from './store.js';

const UNIT_MS: Record<string, number> = { second: 1000, sec: 1000, minute: 60000, min: 60000, hour: 3600000, hr: 3600000, day: 86400000 };
const PERIOD_HOUR: Record<string, number> = { morning: 8, afternoon: 14, evening: 18, night: 21 };
const MAX_HISTORY = 50;
/** A sleeping PC stops the clock of a timer. So nothing is waited for longer than this in one piece. */
const CHUNK = 30_000;
/** A morning briefing is still worth having at noon, not at midnight. */
const LATE = 6 * 3600_000;

function parseTime(s: string, period?: string): { hour: number; minute: number } | null {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i.exec(s);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const mer = m[3]?.toLowerCase().replace(/\./g, '');
  if (mer === 'pm' && hour < 12) hour += 12;
  else if (mer === 'am' && hour === 12) hour = 0;
  else if (!mer && period && period !== 'morning' && hour < 12 && PERIOD_HOUR[period]! >= 12) hour += 12;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_RE = '(sun|mon|tue|tues|wed|wednes|thu|thur|thurs|fri|sat|satur)(?:day)?s?';
const AT = /\bat\s+(noon|midday|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)/;

const dayIndex = (s: string) => DAYS.findIndex((d) => d.startsWith(s.slice(0, 3)));

/** The clock time after "at". `undefined` when there is none, `null` when it cannot be read. */
function clock(l: string, period?: string): { hour: number; minute: number } | null | undefined {
  const m = AT.exec(l);
  if (!m) return /\bat\s+\d/.test(l) ? null : undefined;
  if (m[1] === 'noon' || m[1] === 'midday') return { hour: 12, minute: 0 };
  if (m[1] === 'midnight') return { hour: 0, minute: 0 };
  // A bare "at 5" for a chore nearly always means the afternoon.
  const bare = /^\d{1,2}(?::\d{2})?$/.test(m[1]!.trim());
  const t = parseTime(m[1]!, period);
  if (t && bare && !period && t.hour >= 1 && t.hour <= 6) t.hour += 12;
  return t;
}

/**
 * Turn a phrase into a schedule, or null when it does not name one Jini supports.
 * Null means "ask the user"; it must never mean "guess".
 */
export function parseNatural(text: string, now: number = Date.now()): Schedule | null {
  const l = text.toLowerCase();
  const iv = /\bevery\s+(\d+)\s*(second|sec|minute|min|hour|hr|day)s?\b/.exec(l);
  if (iv) {
    const ms = Number(iv[1]) * UNIT_MS[iv[2]!]!;
    // "every 2 days at 9" has no matching schedule kind.
    if (iv[2] === 'day' && AT.test(l)) return iv[1] === '1' ? daily(clock(l)) : null;
    return ms > 0 ? { kind: 'interval', ms } : null;
  }
  const single = /\bevery\s+(minute|hour)\b/.exec(l);
  if (single) return { kind: 'interval', ms: UNIT_MS[single[1]!]! };

  const soon = /\bin\s+(an?|\d+)\s*(second|sec|minute|min|hour|hr|day)s?\b/.exec(l);
  if (soon) return { kind: 'once', at: now + (/^an?$/.test(soon[1]!) ? 1 : Number(soon[1])) * UNIT_MS[soon[2]!]! };

  const per = /\b(?:every|each)\s+(morning|afternoon|evening|night)\b/.exec(l);
  if (per) {
    const t = clock(l, per[1]!);
    return t === undefined ? { kind: 'daily', hour: PERIOD_HOUR[per[1]!]!, minute: 0 } : daily(t);
  }
  const weekdays = /\b(?:every|each|on)\s+week\s?days?\b/.test(l) ? [1, 2, 3, 4, 5] : /\b(?:every|each|on)\s+weekends?\b/.test(l) ? [0, 6] : undefined;
  const named = new RegExp(`\\b(?:every|each)\\s+${DAY_RE}\\b(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*,\\s*and\\s+)${DAY_RE}\\b)*`).exec(l);
  const days = weekdays ?? (named ? [...named[0].matchAll(new RegExp(`\\b${DAY_RE}\\b`, 'g'))].map((m) => dayIndex(m[1]!)) : undefined);
  if (days?.length) {
    const part = /\b(morning|afternoon|evening|night)\b/.exec(l)?.[1];
    const t = clock(l, part);
    if (t === null) return null;
    return { kind: 'weekly', days: [...new Set(days)].sort(), ...(t ?? { hour: part ? PERIOD_HOUR[part]! : 9, minute: 0 }) };
  }
  if (/\b(?:daily|every day|each day)\b/.test(l)) {
    const t = clock(l);
    return t === undefined ? { kind: 'daily', hour: 9, minute: 0 } : daily(t);
  }
  const day = /\b(today|tonight|tomorrow)\b/.exec(l)?.[1];
  const t = clock(l, day === 'tonight' ? 'night' : /\b(morning|afternoon|evening|night)\b/.exec(l)?.[1]);
  if (t && (day || /\bremind me\b/.test(l))) {
    const d = new Date(now);
    d.setHours(t.hour, t.minute, 0, 0);
    if (day === 'tomorrow') d.setDate(d.getDate() + 1);
    else if (d.getTime() <= now) {
      if (day) return null;
      d.setDate(d.getDate() + 1);
    }
    return { kind: 'once', at: d.getTime() };
  }
  return null;
}

const daily = (t: { hour: number; minute: number } | null | undefined): Schedule | null => (t ? { kind: 'daily', ...t } : null);

const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

/** A schedule in words, for replies and the Tasks screen. */
export function describeSchedule(s: Schedule): string {
  if (s.kind === 'daily') return `every day at ${hhmm(s.hour, s.minute)}`;
  if (s.kind === 'once') return `once, on ${new Date(s.at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  if (s.kind === 'weekly') {
    const set = s.days.join();
    const names = set === '1,2,3,4,5' ? 'weekday' : set === '0,6' ? 'Saturday and Sunday' : s.days.map((d) => DAYS[d]!.replace(/^./, (c) => c.toUpperCase())).join(', ');
    return `every ${names} at ${hhmm(s.hour, s.minute)}`;
  }
  const [n, unit] = s.ms % UNIT_MS.day! === 0 ? [s.ms / UNIT_MS.day!, 'day'] : s.ms % UNIT_MS.hour! === 0 ? [s.ms / UNIT_MS.hour!, 'hour'] : s.ms % UNIT_MS.minute! === 0 ? [s.ms / UNIT_MS.minute!, 'minute'] : [Math.round(s.ms / 1000), 'second'];
  return n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
}

/** Schedules can come from a language model, so the shape is checked before anything is armed. */
export function assertSchedule(s: Schedule): void {
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  const time = (v: { hour: number; minute: number }) => int(v.hour, 0, 23) && int(v.minute, 0, 59);
  const good =
    s?.kind === 'interval' ? Number.isFinite(s.ms) && s.ms >= 1000
    : s?.kind === 'daily' ? time(s)
    : s?.kind === 'weekly' ? time(s) && Array.isArray(s.days) && s.days.length > 0 && s.days.every((d) => int(d, 0, 6))
    : s?.kind === 'once' ? Number.isFinite(s.at)
    : false;
  if (!good) throw new Error(s?.kind === 'interval' ? 'interval must be at least 1 second' : 'that schedule is not valid');
}

export function nextRun(a: Pick<Automation, 'schedule' | 'lastRun' | 'createdAt'>, now: number): number {
  const s = a.schedule;
  if (s.kind === 'once') return Math.max(s.at, now);
  if (s.kind === 'interval') {
    const from = a.lastRun ?? a.createdAt;
    return from ? Math.max(from + s.ms, now) : now + s.ms;
  }
  const d = new Date(now);
  d.setHours(s.hour, s.minute, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  if (s.kind === 'weekly') while (!s.days.includes(d.getDay())) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** The last time it should have run by now, for what has a time of day. */
export function lastDue(s: Schedule, now: number): number | undefined {
  if (s.kind !== 'daily' && s.kind !== 'weekly') return undefined;
  const d = new Date(now);
  d.setHours(s.hour, s.minute, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  if (s.kind === 'weekly') for (let i = 0; i < 7 && !s.days.includes(d.getDay()); i++) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** The PC was off or asleep when it was time, and it is not too late yet. */
export function missed(a: Pick<Automation, 'schedule' | 'lastRun' | 'createdAt' | 'since'>, now: number): number | undefined {
  const due = lastDue(a.schedule, now);
  const from = Math.max(a.lastRun ?? 0, a.createdAt ?? 0, a.since ?? 0);
  return due && from && due > from && now - due < LATE ? due : undefined;
}

/** `late`: when it should have been, if the PC was off or asleep then. */
export type FireHandler = (a: Automation, late?: number) => Promise<string | void>;

export class AutomationScheduler {
  private timers = new Map<string, NodeJS.Timeout>();
  private started = false;
  onFired?: (a: Automation, run: AutomationRun) => void;
  onCreated?: (a: Automation) => void;

  constructor(
    private readonly store: Store,
    private readonly fire: FireHandler,
    private readonly now: () => number = Date.now,
    private readonly settle = 20_000
  ) {}

  start(): number {
    this.started = true;
    const all = this.store.listAutomations();
    for (const a of all) {
      if (!a.enabled) continue;
      try {
        assertSchedule(a.schedule);
        this.arm(a);
      } catch {
        // Saved by an older build with a bad shape: keep it visible, but switched off.
        this.store.saveAutomation({ ...a, enabled: false });
      }
    }
    return all.length;
  }

  stop(): void {
    this.started = false;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  parseNatural(text: string): Schedule | null {
    return parseNatural(text);
  }

  create(input: { name: string; action: AutomationAction; schedule?: Schedule; when?: string; sessionId?: string; onlyNews?: boolean }): Automation {
    const schedule = input.schedule ?? (input.when ? parseNatural(input.when) : null);
    if (!schedule) throw new Error('could not determine schedule');
    assertSchedule(schedule);
    const a: Automation = { id: randomUUID(), name: input.name, schedule, action: input.action, enabled: true, createdAt: this.now(), history: [], ...(input.sessionId ? { sessionId: input.sessionId } : {}), ...(input.onlyNews ? { onlyNews: true } : {}) };
    this.store.saveAutomation(a);
    if (this.started) this.arm(a);
    this.onCreated?.(a);
    return a;
  }

  list(): Automation[] {
    return this.store.listAutomations();
  }

  get(id: string): Automation | undefined {
    return this.store.getAutomation(id);
  }

  history(id: string): AutomationRun[] {
    return this.get(id)?.history ?? [];
  }

  pause(id: string): Automation {
    const a = this.must(id);
    this.disarm(id);
    a.enabled = false;
    this.store.saveAutomation(a);
    return a;
  }

  resume(id: string): Automation {
    const a = this.must(id);
    if (a.schedule.kind === 'once' && a.schedule.at <= this.now()) throw new Error('Its time has already passed. Set a new one instead.');
    a.enabled = true;
    a.since = this.now();
    this.store.saveAutomation(a);
    if (this.started) this.arm(a);
    return a;
  }

  /** Somebody took it away before it was over. */
  onRemoved?: (a: Automation) => void;

  cancel(id: string): boolean {
    this.disarm(id);
    const a = this.store.getAutomation(id);
    const ok = this.store.deleteAutomation(id);
    if (ok && a) this.onRemoved?.(a);
    return ok;
  }

  async runNow(id: string, late?: number): Promise<AutomationRun> {
    const a = this.must(id);
    let run: AutomationRun;
    try {
      const r = await this.fire(a, late);
      run = { at: this.now(), ok: true, result: typeof r === 'string' ? r : 'ok' };
    } catch (e) {
      run = { at: this.now(), ok: false, result: (e as Error).message };
    }
    const cur = this.get(id);
    if (cur) {
      cur.lastRun = run.at;
      cur.history = [...cur.history, run].slice(-MAX_HISTORY);
      if (cur.schedule.kind === 'once') {
        cur.enabled = false;
        this.disarm(id);
      }
      this.store.saveAutomation(cur);
      this.onFired?.(cur, run);
    }
    return run;
  }

  private must(id: string): Automation {
    const a = this.get(id);
    if (!a) throw new Error(`unknown automation ${id}`);
    return a;
  }

  private disarm(id: string): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }

  private arm(a: Automation): void {
    this.disarm(a.id);
    const late = missed(a, this.now());
    // The window, the model and the network need a moment after a start.
    this.wait(a.id, late ? this.now() + this.settle : nextRun(a, this.now()), late);
  }
  /** Looks again every half minute, so that sleep, a changed clock and another time zone do no harm. */
  private wait(id: string, due: number, late?: number): void {
    const t = setTimeout(() => {
      this.timers.delete(id);
      const cur = this.get(id);
      if (!this.started || !cur?.enabled) return;
      const now = this.now();
      if (now < due) return this.wait(id, late ? due : Math.min(due, nextRun(cur, now)), late);
      // Woken up hours after it was time: it counts as late too.
      const was = late ?? missed(cur, now);
      const away = cur.schedule.kind === 'daily' || cur.schedule.kind === 'weekly' ? was === undefined : false;
      if (away) return this.arm(cur);
      void this.runNow(id, was !== undefined && now - was > 5 * 60_000 ? was : undefined).finally(() => {
        const after = this.get(id);
        if (this.started && after?.enabled) this.arm(after);
      });
    }, Math.max(0, Math.min(due - this.now(), CHUNK)));
    t.unref?.();
    this.timers.set(id, t);
  }
}
