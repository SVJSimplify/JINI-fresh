import { generateText, type LanguageModel } from 'ai';
import { isSecret, searchWords, severalOf, type Fact, type MemoryGraph } from './memory.js';
import { oneWord, twins, worth } from './worth.js';

/**
 * Learning from a chat once it has gone quiet. One small model call reads only what the user wrote
 * and lists lasting facts. Every fact is then checked here against the user's own words, because small
 * models like to add things nobody said.
 */

/** Longer messages are usually pasted text, which is about somebody else. */
const PASTED = 1200;
const MAX_SAID = 6000;
const PERSONAL = /\b(my|mine|me|i|i'?m|i'?ve|i'?d|we|our|call me)\b/i;
/** "Find me a car" has "me" in it and says nothing about anybody. */
const ORDER = /^(?:(?:hey|hi|ok|okay|please|jini|now|and|then|can you|could you|will you|would you)[, ]+)*(?:open|find|play|show|search|get|give|go|set|create|make|compare|look|install|run|download|send|close|check|tell|take|bring|help|start|stop|pause|skip|write|explain|summari[sz]e|read|list|build)\b/i;
const STATES = /\b(my|mine|i|i'?m|i'?ve|i'?d|we|our)\b/i;
const NOT_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

const PROMPT = `You keep the long-term memory of a personal assistant. You get what the user wrote, and facts that need search words.

PART 1. List lasting facts the user states about themselves, their people, work, studies, projects, goals, routines, places, things they own, plans, dates that matter, or tastes. Skip requests, questions, guesses, one-time things and anything about the assistant. Never write passwords, PINs, codes or card numbers. Most chats hold nothing: then list nothing.
Test for each: will this still be true and useful next month? If not, leave it out.
One JSON object per line: {"s":"user or a name","p":"short relation","o":"value in the user's own words","words":"4 to 8 other words people use for this"}
Example: the user wrote "gotta pick up Asha, my sister, she just moved to Pune" gives
{"s":"user","p":"sister","o":"Asha","words":"sibling, family, relative, gift"}
{"s":"Asha","p":"lives in","o":"Pune","words":"city, home, address, visit"}
The user wrote "I want you to find a repo for me and open it in my browser" gives nothing, because it is a request.

PART 2. For each numbered fact, one JSON object per line: {"n":1,"words":"4 to 8 other words people might use when this matters"}

Write only JSON lines. No other text.`;

export interface Learned {
  facts: Fact[];
  words: number;
}

/** What is worth reading. Commands like "open Spotify" say nothing about a person. */
export function personal(said: string[]): string[] {
  return said.map((s) => s.trim()).filter((s) => s && s.length <= PASTED && !s.startsWith('/') && ((PERSONAL.test(s) && (STATES.test(s) || !ORDER.test(s))) || NOT_LATIN.test(s)));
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
    for (const [a, b0, c] of cleanFact(memory, subject, p, o)) {
      const b = oneWord(b0);
      const w = worth(a, b, c);
      if (w === 'no' || memory.about(a).some((f) => twins(f, { subject: a, predicate: b, object: c }))) continue;
      out.facts.push(memory.remember(a, b, c, w === 'today' ? 'working' : 'episodic', severalOf(b), words));
    }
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

// ---------------------------------------------------------------- at once

const REL = 'sister|brother|mother|mom|mum|father|dad|wife|husband|partner|girlfriend|boyfriend|son|daughter|best friend|friend|boss|manager|colleague|cousin|uncle|aunt|grandmother|grandfather|roommate|flatmate|landlord|doctor|dentist|teacher|dog|cat';
const NAME = "\\p{Lu}[\\p{L}'-]+(?: \\p{Lu}[\\p{L}'-]+){0,2}";
const END = '(?=\\s*(?:[.,;:!\\n]|$|\\band\\b|\\bbut\\b|\\bso\\b|\\bbecause\\b|\\bwho\\b|\\bwhich\\b|\\bthese days\\b|\\bnow\\b))';
const SAYS: [RegExp, (m: RegExpMatchArray) => [string, string, string][]][] = [
  [new RegExp(`\\b[Mm]y (${REL})(?:'s name)?(?: is| is called| is named|,)? (${NAME})(?: (lives in|works at|works for|studies|likes|loves) ([^.,;!?\\n]{2,50}?)${END})?`, 'gu'), (m) => [['user', m[1]!.toLowerCase(), m[2]!], ...(m[3] ? [[m[2]!, m[3], m[4]!] as [string, string, string]] : [])]],
  [new RegExp(`\\bI(?: now)? (?:live in|moved to|(?:'m|am) living in) (${NAME})`, 'gu'), (m) => [['user', 'lives in', m[1]!]]],
  [new RegExp(`\\bI(?:'m| am) from (${NAME})`, 'gu'), (m) => [['user', 'comes from', m[1]!]]],
  [new RegExp(`\\bI work (at|for) (${NAME})`, 'gu'), (m) => [['user', 'works at', m[2]!]]],
  [new RegExp(`\\bI work as (?:an? )?([^.,;!?\\n]{3,40}?)${END}`, 'giu'), (m) => [['user', 'works as', m[1]!]]],
  [new RegExp(`\\bI(?:'m| am)? (?:study|studying) ([^.,;!?\\n]{3,40}?)${END}`, 'giu'), (m) => [['user', 'studies', m[1]!]]],
  [new RegExp(`\\bI(?:'m| am) allergic to ([^.,;!?\\n]{2,40}?)${END}`, 'giu'), (m) => [['user', 'is allergic to', m[1]!]]],
  [new RegExp(`\\bmy birthday is (?:on )?(?:the )?([^.,;!?\\n]{3,25}?)${END}`, 'giu'), (m) => [['user', 'birthday', m[1]!]]],
  [new RegExp(`\\bmy favou?rite ([\\p{L} ]{3,20}?) is ([^.,;!?\\n]{2,40}?)${END}`, 'giu'), (m) => [['user', `favourite ${m[1]!.toLowerCase()}`, m[2]!]]],
  [new RegExp(`\\bI(?: really| also)? (love|like|enjoy|hate|dislike) ((?!it\\b|this|that|to\\b|how|when|what|your|you\\b|the way|them|him|her\\b)[^.,;!?\\n]{2,40}?)${END}`, 'giu'), (m) => [['user', /hate|dislike/i.test(m[1]!) ? 'dislikes' : 'likes', m[2]!]]]
];
const VERB = 'lives in|works at|works for|works as|studies|studies at|likes|loves|is from|is allergic to';
const HAS_VERB = new RegExp(`^(${NAME})(?:,? \\(?(?:(?:my|your|the user'?s|user'?s|their|the) )?(?:${REL})\\)?,?)?,? (?:who )?(${VERB}) (.+)$`, 'u');
const PLACE: Record<string, string> = { workplace: 'works at', employer: 'works at', company: 'works at', home: 'lives in', city: 'lives in', location: 'lives in', job: 'works as', birthday: 'birthday' };
const REL_ONLY = new RegExp(`^(?:has (?:an? )?)?(${REL})(?:'s name| is| named| is named| called| name)*$`, 'i');

const you = (x: string) => /^(the )?(user|me|i|myself)$/i.test(x.trim());

/**
 * Models write the same fact in many ways: "user's sister" lives in Pune, brother = "Arjun works at Infosys",
 * "has brother named". Here they become what they mean, so each fact stands with the person it is about.
 */
export function cleanFact(memory: MemoryGraph, s0: string, p0: string, o0: string): [string, string, string][] {
  const bare = (x: string) => x.replace(new RegExp(`\\s*\\((?:the |my |user'?s? |your )*(?:${REL})\\)$`, 'i'), '').trim();
  const who = (rel: string) => memory.list().find((f) => you(f.subject) && f.predicate.toLowerCase() === rel.toLowerCase())?.object;
  let [s, p, o] = [bare(s0), p0.replace(/_+/g, ' ').trim(), bare(o0)];
  // "Arjun is brother of user: works at Infosys" says two things.
  const kin = new RegExp(`^(?:is )?(?:the )?(?:user'?s (${REL})|(${REL}) of (?:the )?user)$`, 'i').exec(p) ?? (/^is$/i.test(p) ? new RegExp(`^(?:the )?(?:user'?s (${REL})|(${REL}) of (?:the )?user)$`, 'i').exec(o) : null);
  if (kin && !you(s)) {
    const said = new RegExp(`^(${VERB}) (.+)$`, 'u').exec(o);
    return [['user', (kin[1] ?? kin[2])!.toLowerCase(), s], ...(said ? [[s, said[1]!, said[2]!] as [string, string, string]] : [])];
  }
  // "sister Meera" lives in Pune: she is the sister, and Pune belongs to her.
  const both = new RegExp(`^(?:the |my |user'?s )?(${REL}),? (\\p{Lu}.*)$`, 'u').exec(s);
  if (both) return [['user', both[1]!.toLowerCase(), both[2]!], ...(you(o) ? [] : [[both[2]!, p, o] as [string, string, string]])];
  const mine = new RegExp(`^(?:(?:the )?user'?s?|my|your)? ?(${REL})$`, 'i').exec(s);
  if (mine) {
    const known = who(mine[1]!);
    if (known) s = known;
    // "user's sister" is called Meera: that says who the sister is.
    else if (/^(is|name|is named|named|is called|called)$/i.test(p)) [s, p] = ['user', mine[1]!.toLowerCase()];
  }
  if (you(s)) {
    const of = new RegExp(`^(${REL})(?:'s)? (.+)$`, 'i').exec(p);
    const rel = REL_ONLY.exec(p);
    const known = of && who(of[1]!);
    if (rel) p = rel[1]!.toLowerCase();
    else if (of && known) [s, p] = [known, PLACE[of[2]!.toLowerCase()] ?? of[2]!];
  }
  // Models also write the name small: sister = "meera lives in Pune".
  const two = you(s) && new RegExp(`^(${REL})$`, 'i').test(p) ? HAS_VERB.exec(o.replace(/^\p{Ll}/u, (c) => c.toUpperCase())) : null;
  return two ? [[s, p, two[1]!], [two[1]!, two[2]!, two[3]!]] : [[s, p, o]];
}

/** Facts saved by an older version are put right once, so the map shows them with the right person. */
export function tidyFacts(memory: MemoryGraph): number {
  let n = 0;
  // Who belongs to the user comes first, because the others lean on it.
  for (const f of memory.list().sort((a, b) => Number(you(b.subject)) - Number(you(a.subject)))) {
    const made = cleanFact(memory, f.subject, f.predicate, f.object);
    if (made.length === 1 && made[0]!.join('|').toLowerCase() === [f.subject, f.predicate, f.object].join('|').toLowerCase()) continue;
    memory.forgetOne(f.id);
    for (const [s, p, o] of made) memory.remember(s, p, o, f.layer, true, f.words);
    n++;
  }
  return n;
}

/** Not about real life, or not a statement. */
const NOT_SO = /\?\s*$|^\s*(if|what if|suppose|imagine|pretend|let'?s say|write|draft|translate|say|reply|act as|rewrite)\b|["“”]/i;

/** Plain statements need no model: "my sister Meera lives in Pune" is on the map a moment after it was said. */
export function plainFacts(said: string): [string, string, string][] {
  if (said.length > 600) return [];
  const out: [string, string, string][] = [];
  for (const part of said.split(/(?<=[.!?\n])\s+/)) {
    if (NOT_SO.test(part)) continue;
    for (const [re, get] of SAYS) for (const m of part.matchAll(re)) for (const f of get(m)) if (!isSecret(f.join(' ')) && f[2].trim().split(/\s+/).length <= 6) out.push([f[0], f[1], f[2].trim()]);
  }
  return out;
}

export function learnAtOnce(memory: MemoryGraph, said: string): Fact[] {
  return plainFacts(said).flatMap(([s, p, o]) => {
    if (memory.about(o).concat(memory.about(s)).some((f) => same(f.subject, s) && same(f.object, o))) return [];
    return [memory.remember(s, p, o, 'episodic', severalOf(p) || p === 'likes' || p === 'dislikes' || p === 'is allergic to')];
  });
}

// ------------------------------------------------------- what a chat was about

const RECAP = `You write one short note about a finished chat between a user and their assistant Jini, so Jini remembers it later. Use only what is in the chat.
Answer with these lines and nothing else. Leave a line out when there is nothing to say:
About: what the user wanted, in one sentence
Done: what was really done or found, with names, numbers and places
Decided: what the user decided or prefers
Open: what is still to do or was left open
Never write passwords, PINs, codes or card numbers.`;

/** A few lines that say what a chat was about. Undefined when the model gave nothing usable. */
export async function recap(lines: { role: string; text: string }[], model: LanguageModel, signal?: AbortSignal): Promise<string | undefined> {
  const text = lines.map((l) => `${l.role === 'user' ? 'User' : 'Jini'}: ${l.text.replace(/\s+/g, ' ').slice(0, 700)}`).join('\n').slice(-9000);
  const r = await generateText({ model, system: RECAP, prompt: `The chat:\n${text}`, abortSignal: signal, maxRetries: 1 });
  const out = r.text.split('\n').flatMap((l) => {
    const m = /^\W*(About|Done|Decided|Open)\W*:\W*(.+)$/i.exec(l.trim());
    const v = m?.[2]?.replace(/\*+/g, '').trim();
    return m && v && !/^(none|nothing|n\/?a|-)\.?$/i.test(v) && !isSecret(v) ? [`${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}: ${v.slice(0, 260)}`] : [];
  });
  return out.some((l) => l.startsWith('About')) ? out.join('\n') : undefined;
}
