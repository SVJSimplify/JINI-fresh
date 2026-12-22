import { generateText, type LanguageModel } from 'ai';
import type { Fabric, Thing } from './fabric.js';
import type { Job } from './jobs.js';
import { firstJsonObject } from './llm.js';
import { isSecret, searchWords, type Fact } from './memory.js';
import type { Run } from './runs.js';

/**
 * What Jini learns from its own work. Everything here is a small rule over things that are already
 * kept (jobs, runs, chats) and is stored as things in the fabric, so it shows on the Memory screen
 * and can be forgotten there. Only results that were checked and the user's own words teach it.
 * Nothing here can change a permission or make a question go away.
 */

export interface HowTo {
  steps: { text: string; who: string }[];
  /** What was tried first and did not work. */
  avoid: string[];
  worked: number;
  /** Failures in a row. */
  failed: number;
  seconds: number;
  /** The request it was learned from. */
  from: string;
}

const MAX_NOTES = 80;
const UNUSED_MS = 120 * 86400000;
const BAD_IN_A_ROW = 2;
/** With fewer cases than this, a record says nothing. */
const ENOUGH = 5;

const howOf = (t: Thing) => t.data as unknown as HowTo;

/** Share of the words two requests have in common, counted against the shorter one. */
export function alike(a: string, b: string): number {
  const stem = (w: string) => w.replace(/(ing|es|s)$/, '');
  const x = new Set(searchWords(a).map(stem));
  const y = new Set(searchWords(b).map(stem));
  if (!x.size || !y.size) return 0;
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size);
}

export class Experience {
  constructor(
    private readonly fabric: Fabric,
    private readonly on: () => boolean,
    private readonly now: () => number = Date.now
  ) {}

  /** How something like this was done before. */
  find(request: string, limit = 2): Thing[] {
    if (!this.on()) return [];
    return this.fabric
      .search(request, 12, ['howto'])
      .map((t) => ({ t, s: Math.max(alike(request, howOf(t).from), alike(request, t.name)) }))
      .filter((x) => x.s >= 0.6)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.t);
  }

  /** For the planner. */
  hints(request: string): string {
    const found = this.find(request);
    if (!found.length) return '';
    return `How something like this was done before, and checked. Use what fits, change what is different now:\n${found
      .map((t) => {
        const h = howOf(t);
        return `- ${t.name}: ${h.steps.map((s, i) => `${i + 1}) ${s.text}${s.who === 'Jini' ? '' : ` [${s.who}]`}`).join(' ')}${h.avoid.length ? ` Did not work: ${h.avoid.join('; ')}.` : ''}`;
      })
      .join('\n')}`;
  }

  /** After a job ended. `used` are the notes its plan was made with. */
  learnFrom(job: Job, used: string[] = []): Thing | undefined {
    if (!this.on() || job.state === 'stopped' || job.state === 'working' || job.state === 'waiting') return undefined;
    const good = job.state === 'done' && job.steps.some((s) => s.check && s.state === 'done');
    for (const id of used) {
      const t = this.fabric.get(id);
      if (!t) continue;
      const h = howOf(t);
      if (good) this.write(t, { ...h, worked: h.worked + 1, failed: 0 });
      else if (h.failed + 1 >= BAD_IN_A_ROW) this.fabric.drop(id);
      else this.write(t, { ...h, failed: h.failed + 1 });
    }
    if (!good) return undefined;
    const real = job.steps.filter((s) => !s.check);
    const steps = real.filter((s) => s.state === 'done').map((s) => ({ text: s.text.slice(0, 160), who: s.who }));
    if (steps.length < 2 || isSecret(`${job.goal} ${job.request} ${steps.map((s) => s.text).join(' ')}`)) return undefined;
    // A plan made in the middle may have seen what a page said. Addresses in it the user never gave are a sign of that.
    if (steps.some((s) => (s.text.match(/https?:\/\/\S+|\S+@\S+\.\S+/g) ?? []).some((x) => !job.request.includes(x)))) return undefined;
    // The reason a step failed can hold text from a page, so only what was tried is kept.
    const avoid = real.filter((s) => s.replaced).map((s) => s.text.slice(0, 160)).slice(0, 3);
    const same = this.find(job.request, 1)[0];
    const seconds = Math.round((job.updatedAt - job.createdAt) / 1000);
    // A shorter way that worked replaces a longer one. Otherwise the note that proved itself stays.
    if (same) {
      const h = howOf(same);
      if (steps.length >= h.steps.length && !avoid.length) return same;
      this.write(same, { ...h, steps, avoid: [...new Set([...h.avoid, ...avoid])].slice(-3), seconds });
      return this.fabric.get(same.id);
    }
    const id = `howto:${job.id}`;
    this.fabric.put('howto', id, job.goal, { words: searchWords(job.request).join(', ').slice(0, 300), data: { steps, avoid, worked: 1, failed: 0, seconds, from: job.request.slice(0, 300) } satisfies HowTo as unknown as Record<string, unknown> });
    this.fabric.used(id);
    this.trim();
    return this.fabric.get(id);
  }

  private write(t: Thing, h: HowTo): void {
    this.fabric.put('howto', t.id, t.name, { words: t.words, data: h as unknown as Record<string, unknown> });
    this.fabric.used(t.id);
  }

  /** Notes nobody needed for long fade, and there are never more than a few dozen. */
  trim(): void {
    const all = this.fabric.list('howto').sort((a, b) => b.usedAt - a.usedAt);
    all.forEach((t, i) => (i >= MAX_NOTES || this.now() - Math.max(t.usedAt, t.created) > UNUSED_MS) && this.fabric.drop(t.id));
  }
}

/** How well somebody did so far, from the work log. Undefined while there are too few cases to say. */
export function record(runs: Pick<Run, 'status' | 'startedAt' | 'endedAt'>[]): { good: number; all: number; minutes: number } | undefined {
  const over = runs.filter((r) => r.status === 'done' || r.status === 'failed');
  if (over.length < ENOUGH) return undefined;
  const good = over.filter((r) => r.status === 'done');
  const mins = good.map((r) => ((r.endedAt ?? r.startedAt) - r.startedAt) / 60000).sort((a, b) => a - b);
  return { good: good.length, all: over.length, minutes: Math.max(1, Math.round(mins[Math.floor(mins.length / 2)] ?? 1)) };
}

// ------------------------------------------------------------ corrections

const CORRECTS = /^(no\b[ ,.!-]|nope\b|not (that|like that|in|there|this)\b|wrong\b|actually\b[ ,]|i (said|meant|wanted|asked for|prefer)\b|always\b|never\b|(please )?(don'?t|do not|stop) \w+ing\b|from now on\b|next time\b|(make it |keep it |be )?(shorter|longer|simpler|brief(er)?)\b|too (long|short|much|many|complicated)\b)/i;
export const corrects = (text: string): boolean => text.length <= 300 && CORRECTS.test(text.trim());

const PREFERENCE = `The user corrected an assistant. Does the correction say how they want such things done in general, so that it should be remembered? Answer with one JSON object and nothing else:
{"keep": true or false, "want": "what they want, in a few words, using their words", "when": "in which situations, a few words", "words": "4 to 8 other words for the situation"}
Not to keep: a changed detail of this one request (another date, name, place or number), a question, or a complaint without a wish.
Example: the assistant opened a link in Edge and the user wrote "no, in Chrome" gives {"keep": true, "want": "Chrome", "when": "opening web pages", "words": "browser, link, website, open, page"}`;

/** A correction becomes a preference with its scope. It must hold the user's own words. */
export async function preferenceIn(said: string, before: { asked: string; did: string }, model: LanguageModel, signal?: AbortSignal): Promise<{ want: string; when: string; words: string } | undefined> {
  const r = await generateText({ model, system: PREFERENCE, prompt: `The user had asked: ${before.asked.slice(0, 600)}\nThe assistant answered: ${before.did.slice(0, 600)}\nThe user then wrote: ${said}`, abortSignal: signal, maxRetries: 1 });
  const j = firstJsonObject(r.text);
  const s = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  const want = s(j?.want, 120);
  const when = s(j?.when, 80);
  if (j?.keep !== true || !want || !when || isSecret(`${said} ${want}`)) return undefined;
  // How careful Jini is with permissions is never something to learn.
  if (/\b(ask(ing)?|permission|approv\w*|confirm\w*|allow\w*|security|warn\w*)\b/i.test(`${said} ${want} ${when}`)) return undefined;
  const low = said.toLowerCase();
  const own = searchWords(want);
  if (!own.some((w) => low.includes(w.slice(0, 5))) && !low.includes(want.toLowerCase())) return undefined;
  return { want, when, words: s(j.words, 200) };
}

export const PREFERS = 'prefers';
export const preferenceText = (p: { want: string; when: string }) => `${p.want} (when: ${p.when})`;
/** A new wish for the same situation takes the place of the old one. */
export const sameScope = (f: Fact, when: string): boolean => f.predicate === PREFERS && alike(/\(when: (.*)\)$/.exec(f.object)?.[1] ?? '', when) >= 0.6;

// ------------------------------------------------------------- repeats

export interface Repeat {
  text: string;
  times: number;
  /** Set when it always came at about the same time of day. */
  hour?: number;
  /** Set when it always came on the same weekday. */
  day?: number;
}

const plainly = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The same request on three different days. Asking twice in a row is not a habit. */
export function repeats(text: string, past: { text: string; at: number }[], now: number): Repeat | undefined {
  const me = plainly(text);
  if (me.split(' ').length < 2 || me.length > 200) return undefined;
  const all = [...past.filter((p) => plainly(p.text) === me), { text, at: now }];
  const days = [...new Map(all.map((p) => [new Date(p.at).toDateString(), new Date(p.at)])).values()].slice(-5);
  if (days.length < 3) return undefined;
  const mins = days.map((d) => d.getHours() * 60 + d.getMinutes());
  const near = Math.max(...mins) - Math.min(...mins) <= 90;
  return { text, times: days.length, hour: near ? days.at(-1)!.getHours() : undefined, day: near && new Set(days.map((d) => d.getDay())).size === 1 ? days[0]!.getDay() : undefined };
}
