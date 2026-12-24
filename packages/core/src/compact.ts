import { generateText, type LanguageModel, type ModelMessage } from 'ai';
import type { SessionStore } from './sessions.js';

/**
 * Keeps long chats within what the model can read, without anything vanishing silently: older messages
 * become a summary, written by a model or, when none answers, put together from the user's own words.
 * The full messages always stay in the chat and in search.
 *
 * The idea (latest turns word for word, everything older folded into one running summary) follows
 * Cline's basic compaction (Apache-2.0); see THIRD_PARTY_NOTICES.md.
 */

/** A safe guess: English runs at about four characters a token, most other scripts at far fewer. */
export function tokens(s: string): number {
  let wide = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x24f) wide++;
  return Math.ceil((s.length - wide) / 3.8 + wide / 1.4);
}

const KNOWN: [RegExp, number][] = [
  [/claude/i, 200000],
  [/gemini/i, 1000000],
  [/gpt-4\.1|gpt-5|\bo[34]\b/i, 200000],
  [/gpt-4o|gpt-4-turbo/i, 128000],
  [/nemotron|qwen3|deepseek|kimi|glm|minimax|grok|mistral-(large|medium)|devstral/i, 128000],
  [/gpt-3\.5|gemma|phi|llama-?3\.?[0-2]?-?(1b|3b|8b)/i, 8000]
];
/** What to assume of a model nobody has told Jini about. */
const UNKNOWN = 32000;

export function contextSize(model: string, told?: number): number {
  return told && told >= 2000 ? told : (KNOWN.find(([re]) => re.test(model))?.[1] ?? UNKNOWN);
}

/** How much of the conversation goes along with a message. More would be possible with big models, but every message would pay for it. */
export const historyBudget = (context: number) => Math.round(context <= 68000 ? Math.min(24000, Math.max(1500, context * 0.35)) : Math.min(90000, Math.max(24000, context * 0.3)));

export const COMPACT_PROMPT = `Summarise the conversation so far between the user and Jini, a desktop assistant, so the chat can continue without the older messages.
Keep: what the user wants and why, facts they told you (names, preferences, dates), decisions made, what Jini actually did with tools and whether it worked, anything still open or promised.
Drop: greetings, repetition and tool output that no longer matters.
Write short plain bullet points, at most 400 words. If an earlier summary is given, merge it in and lose nothing from it that still matters.`;

const SUMMARY_MAX = 6000;
const SUMMARY_MS = 25000;

type Msg = { id: string; role: 'user' | 'assistant'; content: string };

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.floor(n * 0.65))} […] ${s.slice(-Math.floor(n * 0.3))}`);

/** A summary without a model: what the user said, in their words, and what was done. */
export function digest(prev: string | undefined, older: Pick<Msg, 'role' | 'content'>[], max = SUMMARY_MAX): string {
  const each = Math.max(120, Math.min(500, Math.floor(max / Math.max(1, older.length))));
  const lines = older.flatMap((m) => {
    if (m.role === 'assistant') return m.content.trim() === 'OK.' ? [] : [`- Jini said: ${clip(m.content.replace(/\s+/g, ' ').trim(), Math.floor(each / 2))}`];
    const [said = '', log] = m.content.split('\n\n(Log of what was done');
    const done = log ? [...log.matchAll(/^- (\S+) .*?: (ok|failed|denied|not_possible|rejected_args)(.*)$/gm)].map((x) => `${x[1]} ${x[2]}`) : [];
    return [`- The user said: ${clip(said.replace(/\s+/g, ' ').trim(), each)}${done.length ? ` (done: ${done.join(', ')})` : ''}`];
  });
  let text = [prev?.trim(), ...lines].filter(Boolean).join('\n');
  // Too much even so: Jini's own words go first, then the middle.
  if (text.length > max) text = [prev?.trim(), ...lines.filter((l) => l.startsWith('- The user'))].filter(Boolean).join('\n');
  return clip(text, max);
}

export interface RoomOptions {
  budget: number;
  /** Fold when the chat takes more than this share of the budget. */
  at?: number;
  models: LanguageModel[];
  signal?: AbortSignal;
  /** Without a model that answers, use the user's own words. Off for the quiet run after a reply, which can try again later. */
  always?: boolean;
}

export class Compactor {
  /** Chats whose summary could not be written, and when it is worth trying again. */
  private readonly waits = new Map<string, { tries: number; until: number }>();
  private readonly busy = new Map<string, Promise<boolean>>();

  constructor(
    private readonly store: SessionStore,
    private readonly now: () => number = Date.now
  ) {}

  size(sessionId: string): number {
    return this.store.unsummarized(sessionId).reduce((n, m) => n + tokens(m.content), 0) + tokens(this.store.summary(sessionId)?.text ?? '');
  }

  forget(sessionId: string): void {
    this.waits.delete(sessionId);
  }

  /** Make room if it is needed. True when older messages were folded. */
  room(sessionId: string, o: RoomOptions): Promise<boolean> {
    const running = this.busy.get(sessionId);
    // Two runs over one chat would summarise the same messages twice.
    if (running) return running.then((did) => (o.always && this.size(sessionId) > o.budget * (o.at ?? 1) ? this.room(sessionId, o) : did));
    const p = this.fold(sessionId, o).finally(() => this.busy.delete(sessionId));
    this.busy.set(sessionId, p);
    return p;
  }

  private async fold(sessionId: string, o: RoomOptions): Promise<boolean> {
    if (this.size(sessionId) <= o.budget * (o.at ?? 1)) return false;
    const msgs = this.store.unsummarized(sessionId);
    // The newest messages stay word for word, as many as fit in under half the room.
    let keep = msgs.length;
    for (let used = 0; keep > 0; keep--) {
      used += tokens(msgs[keep - 1]!.content);
      if (used > o.budget * 0.4 && keep < msgs.length) break;
    }
    // Start with a request, never with an answer whose question is gone.
    while (keep < msgs.length && msgs[keep]!.role === 'assistant') keep++;
    const older = msgs.slice(0, keep);
    if (!older.length) return false;
    const prev = this.store.summary(sessionId)?.text;
    const wait = this.waits.get(sessionId);
    let text = '';
    if (!wait || this.now() >= wait.until) {
      text = await this.write(prev, older, o);
      if (text) this.waits.delete(sessionId);
      else {
        const tries = (wait?.tries ?? 0) + 1;
        this.waits.set(sessionId, { tries, until: this.now() + Math.min(30 * 60000, 30000 * 2 ** (tries - 1)) });
      }
    }
    if (!text && !o.always) return false;
    if (o.signal?.aborted) return false;
    this.store.setSummary(sessionId, older.at(-1)!.id, (text || digest(prev, older)).slice(0, SUMMARY_MAX * 1.2));
    return true;
  }

  private async write(prev: string | undefined, older: Msg[], o: RoomOptions): Promise<string> {
    // The text to fold must itself fit the model, with room for the answer.
    const each = Math.max(400, Math.floor((o.budget * 6) / older.length));
    const transcript = older.map((m) => `${m.role === 'user' ? 'User' : 'Jini'}: ${clip(m.content, Math.min(6000, each))}`).join('\n\n');
    for (const model of o.models) {
      if (o.signal?.aborted) return '';
      try {
        const r = await generateText({
          model,
          system: COMPACT_PROMPT,
          prompt: `${prev ? `Earlier summary:\n${prev}\n\n` : ''}Conversation to fold in:\n${transcript}`,
          abortSignal: AbortSignal.any([AbortSignal.timeout(SUMMARY_MS), ...(o.signal ? [o.signal] : [])]),
          maxRetries: 0
        });
        const text = r.text.trim();
        if (text.length > 20) return text.slice(0, SUMMARY_MAX);
      } catch {
        // The next model may answer.
      }
    }
    return '';
  }
}

/** The provider said the request does not fit the model. */
export function tooLong(e: unknown): boolean {
  const all: string[] = [];
  for (let x = e as { message?: string; responseBody?: string; cause?: unknown; lastError?: unknown } | undefined, i = 0; x && i < 4; i++) {
    all.push(String(x.message ?? ''), String(x.responseBody ?? ''));
    x = (x.lastError ?? x.cause) as typeof x;
  }
  return /context.{0,20}(length|window|limit|size)|prompt is too long|maximum.{0,20}tokens|too many (input )?tokens|input.{0,20}too long|context_length_exceeded|request too large/i.test(all.join(' '));
}

/** Within one long turn, results from many steps ago are cut to their start once they add up. The newest ones stay whole. */
export function shortenOld(messages: ModelMessage[], budget: number, keepLast = 5): ModelMessage[] | undefined {
  const weight = (m: ModelMessage) => tokens(typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
  if (messages.reduce((n, m) => n + weight(m), 0) <= budget) return undefined;
  const results = messages.flatMap((m, i) => (m.role === 'tool' ? [i] : []));
  const old = new Set(results.slice(0, -keepLast));
  let cut = false;
  const out = messages.map((m, i) => {
    if (!old.has(i) || m.role !== 'tool') return m;
    return {
      ...m,
      content: m.content.map((p) => {
        if (p.type !== 'tool-result') return p;
        const s = JSON.stringify(p.output);
        if (s.length <= 1400) return p;
        cut = true;
        return { ...p, output: { type: 'text' as const, value: `${s.slice(0, 1200)}… [older result, shortened. Call the tool again if you need it]` } };
      })
    };
  });
  return cut ? out : undefined;
}
