import { generateText, type LanguageModel } from 'ai';
import { isSecret, searchWords, severalOf, type Fact, type MemoryGraph } from './memory.js';

/**
 * Learning from a chat once it has gone quiet. One small model call reads only what the user wrote
 * and lists lasting facts. Every fact is then checked here against the user's own words, because small
 * models like to add things nobody said.
 */

/** Longer messages are usually pasted text, which is about somebody else. */
const PASTED = 1200;
const MAX_SAID = 6000;
const PERSONAL = /\b(my|mine|me|i|i'?m|i'?ve|i'?d|we|our|call me)\b/i;
const NOT_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

const PROMPT = `You keep the long-term memory of a personal assistant. You get what the user wrote, and facts that need search words.

PART 1. List lasting facts the user states about themselves, their people, work, places, plans or tastes. Skip requests, questions, guesses, one-time things and anything about the assistant. Never write passwords, PINs, codes or card numbers. Most chats hold nothing: then list nothing.
One JSON object per line: {"s":"user or a name","p":"short relation","o":"value in the user's own words","words":"4 to 8 other words people use for this"}
Example: the user wrote "gotta pick up Asha, my sister, she just moved to Pune" gives
{"s":"user","p":"sister","o":"Asha","words":"sibling, family, relative, gift"}
{"s":"Asha","p":"lives in","o":"Pune","words":"city, home, address, visit"}

PART 2. For each numbered fact, one JSON object per line: {"n":1,"words":"4 to 8 other words people might use when this matters"}

Write only JSON lines. No other text.`;

export interface Learned {
  facts: Fact[];
  words: number;
}

/** What is worth reading. Commands like "open Spotify" say nothing about a person. */
export function personal(said: string[]): string[] {
  return said.map((s) => s.trim()).filter((s) => s && s.length <= PASTED && !s.startsWith('/') && (PERSONAL.test(s) || NOT_LATIN.test(s)));
}

export async function learn(memory: MemoryGraph, said: string[], model: LanguageModel, signal?: AbortSignal): Promise<Learned> {
  const lines = personal(said);
  const bare = memory.bare(12);
  const none: Learned = { facts: [], words: 0 };
  if (!lines.length && !bare.length) return none;
  const heard = lines.join('\n').slice(-MAX_SAID);
  const r = await generateText({
    model,
    system: PROMPT,
    prompt: `The user wrote:\n${heard || '(nothing new)'}\n\nFacts that need search words:\n${bare.map((f, i) => `${i + 1}. ${f.subject} ${f.predicate} ${f.object}`).join('\n') || '(none)'}`,
    abortSignal: signal,
    maxRetries: 1
  });
  const out = none;
  for (const line of jsonLines(r.text)) {
    if (typeof line.n === 'number' && typeof line.words === 'string') {
      const f = bare[line.n - 1];
      if (!f || isSecret(line.words)) continue;
      memory.setWords(f.id, line.words);
      out.words++;
      continue;
    }
    const [s, p, o] = [line.s, line.p, line.o].map((v) => (typeof v === 'string' ? v.trim() : ''));
    const words = typeof line.words === 'string' ? line.words : '';
    if (!s || !p || !o || s.length > 80 || p.length > 60 || o.length > 200 || isSecret(`${s} ${p} ${o} ${words}`)) continue;
    if (!wasSaid(o, heard) || !(isUser(s) || wasSaid(s, heard))) continue;
    const subject = isUser(s) ? 'user' : s;
    if (memory.about(o).concat(memory.about(subject)).some((f) => same(f.subject, subject) && same(f.object, o))) continue;
    out.facts.push(memory.remember(subject, p, o, 'episodic', severalOf(p), words));
  }
  return out;
}

const isUser = (s: string) => /^(the )?(user|me|i)$/i.test(s);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** At least half of the telling words must be the user's own. */
function wasSaid(value: string, heard: string): boolean {
  const low = heard.toLowerCase();
  const words = searchWords(value);
  if (!words.length) return low.includes(value.toLowerCase());
  const hits = words.filter((w) => low.includes(w.length > 5 ? w.slice(0, 5) : w)).length;
  return hits * 2 >= words.length;
}

function* jsonLines(text: string): Generator<Record<string, unknown>> {
  for (const m of text.matchAll(/\{[^{}]*\}/g)) {
    try {
      yield JSON.parse(m[0]) as Record<string, unknown>;
    } catch {
      // A half-written line is skipped.
    }
  }
}
