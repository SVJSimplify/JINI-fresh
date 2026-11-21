import { randomUUID } from 'node:crypto';
import type { Automation, AutomationAction, AutomationRun, Schedule } from './contracts.js';
import type { Store } from './store.js';

const UNIT_MS: Record<string, number> = { second: 1000, sec: 1000, minute: 60000, min: 60000, hour: 3600000, hr: 3600000, day: 86400000 };
const PERIOD_HOUR: Record<string, number> = { morning: 8, afternoon: 14, evening: 18, night: 21 };
const MAX_HISTORY = 50;
const MAX_TIMER = 2 ** 31 - 1;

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

export function parseNatural(text: string): Schedule | null {
  const l = text.toLowerCase();
  const iv = /\bevery\s+(\d+)\s*(second|sec|minute|min|hour|hr|day)s?\b/.exec(l);
  if (iv) {
    const ms = Number(iv[1]) * UNIT_MS[iv[2]!]!;
    return ms > 0 ? { kind: 'interval', ms } : null;
  }
  const single = /\bevery\s+(minute|hour)\b/.exec(l);
  if (single) return { kind: 'interval', ms: UNIT_MS[single[1]!]! };
  const per = /\bevery\s+(morning|afternoon|evening|night)\b(?:\s+at\s+([\d:apm. ]+))?/.exec(l);
  if (per) {
    const period = per[1]!;
    if (per[2]) {
      const t = parseTime(per[2], period);
      return t ? { kind: 'daily', ...t } : null;
    }
    return { kind: 'daily', hour: PERIOD_HOUR[period]!, minute: 0 };
  }
  const daily = /\b(?:daily|every day|each day)\b(?:\s+at\s+([\d:apm. ]+))?/.exec(l);
  if (daily) {
    if (!daily[1]) return { kind: 'daily', hour: 9, minute: 0 };
    const t = parseTime(daily[1]);
    return t ? { kind: 'daily', ...t } : null;
  }
  return null;
}

export function nextRun(a: Pick<Automation, 'schedule' | 'lastRun'>, now: number): number {
  const s = a.schedule;
  if (s.kind === 'interval') return a.lastRun ? Math.max(a.lastRun + s.ms, now) : now + s.ms;
  const d = new Date(now);
  d.setHours(s.hour, s.minute, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export type FireHandler = (a: Automation) => Promise<string | void>;

export class AutomationScheduler {
  private timers = new Map<string, NodeJS.Timeout>();
  private started = false;
  onFired?: (a: Automation, run: AutomationRun) => void;
  onCreated?: (a: Automation) => void;

  constructor(
    private readonly store: Store,
    private readonly fire: FireHandler,
    private readonly now: () => number = Date.now
  ) {}

  start(): number {
    this.started = true;
    const all = this.store.listAutomations();
    for (const a of all) if (a.enabled) this.arm(a);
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

  create(input: { name: string; action: AutomationAction; schedule?: Schedule; when?: string }): Automation {
    const schedule = input.schedule ?? (input.when ? parseNatural(input.when) : null);
    if (!schedule) throw new Error('could not determine schedule');
    if (schedule.kind === 'interval' && schedule.ms < 1000) throw new Error('interval must be at least 1 second');
    const a: Automation = { id: randomUUID(), name: input.name, schedule, action: input.action, enabled: true, history: [] };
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
    a.enabled = true;
    this.store.saveAutomation(a);
    if (this.started) this.arm(a);
    return a;
  }

  cancel(id: string): boolean {
    this.disarm(id);
    return this.store.deleteAutomation(id);
  }

  async runNow(id: string): Promise<AutomationRun> {
    const a = this.must(id);
    let run: AutomationRun;
    try {
      const r = await this.fire(a);
      run = { at: this.now(), ok: true, result: typeof r === 'string' ? r : 'ok' };
    } catch (e) {
      run = { at: this.now(), ok: false, result: (e as Error).message };
    }
    const cur = this.get(id);
    if (cur) {
      cur.lastRun = run.at;
      cur.history = [...cur.history, run].slice(-MAX_HISTORY);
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
    const delay = Math.max(0, nextRun(a, this.now()) - this.now());
    const t = setTimeout(() => {
      this.timers.delete(a.id);
      if (delay > MAX_TIMER) {
        const cur = this.get(a.id);
        if (cur?.enabled) this.arm(cur);
        return;
      }
      void this.runNow(a.id).finally(() => {
        const cur = this.get(a.id);
        if (this.started && cur?.enabled) this.arm(cur);
      });
    }, Math.min(delay, MAX_TIMER));
    t.unref?.();
    this.timers.set(a.id, t);
  }
}
