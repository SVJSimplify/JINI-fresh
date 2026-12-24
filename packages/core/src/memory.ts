import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod/v4';
import { cleanFact } from './learn.js';
import { oneWord, twins, worth } from './worth.js';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * Layered long-term memory, stored as a small fact graph (subject -predicate-> object).
 *
 *   working   top layer: facts for the task at hand; expire after a day
 *   episodic  middle: things learned in conversation; fade unless used
 *   core      bedrock: what the user said to remember, or facts used often; never fade
 *
 * Facts sink (episodic -> core) as they are recalled. Updating a fact closes the old one
 * (invalid_at) instead of deleting it, so history is kept. Tiering follows the idea in
 * Letta/MemGPT and time-bounded edges follow Graphiti; the code here is Jini's own.
 */
export type Layer = 'working' | 'episodic' | 'core';

export interface Fact {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  layer: Layer;
  strength: number;
  hits: number;
  createdAt: number;
  lastUsed: number;
  invalidAt?: number;
  /** Other words people may use when this matters, so "sibling" finds a sister. */
  words: string;
  /** How Jini came to know it: said in so many words, picked up from a chat, or from a correction. */
  via?: Via;
  /** The chat it was said in. */
  chat?: string;
}
export type Via = 'told' | 'chat' | 'correction';

const DAY = 86400000;
const WORKING_TTL = DAY;
const PROMOTE_HITS = 3;
const HALF_LIFE_DAYS = 30;
const LAYER_WEIGHT: Record<Layer, number> = { core: 3, episodic: 1.5, working: 1 };

type Row = { id: string; subject: string; predicate: string; object: string; layer: Layer; strength: number; hits: number; created: number; last_used: number; invalid_at: number | null; words: string; via?: Via | null; chat?: string | null };

const toFact = (r: Row): Fact => ({
  id: r.id,
  subject: r.subject,
  predicate: r.predicate,
  object: r.object,
  layer: r.layer,
  strength: r.strength,
  hits: r.hits,
  createdAt: r.created,
  lastUsed: r.last_used,
  invalidAt: r.invalid_at ?? undefined,
  words: r.words ?? '',
  via: r.via ?? undefined,
  chat: r.chat ?? undefined
});

/** The page about the user that goes with every message. About 500 tokens at most: with three times as much, the questions in test/fixtures/recall.ts were answered no better. */
const PAGE_CHARS = 2000;

const isUser = (s: string) => /^(user|me|i)$/i.test(s);

const norm = (s: string) => s.trim().replace(/\s+/g, ' ');

export class MemoryGraph {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS facts (
        id TEXT PRIMARY KEY, subject TEXT NOT NULL, predicate TEXT NOT NULL, object TEXT NOT NULL,
        layer TEXT NOT NULL, strength REAL NOT NULL, hits INTEGER NOT NULL,
        created INTEGER NOT NULL, last_used INTEGER NOT NULL, invalid_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS facts_sp ON facts(subject COLLATE NOCASE, predicate COLLATE NOCASE) WHERE invalid_at IS NULL;
      CREATE VIRTUAL TABLE IF NOT EXISTS facts_find USING fts5(id UNINDEXED, text, tokenize = 'porter unicode61 remove_diacritics 2');
    `);
    // Databases from before facts had related words.
    if (!(db.prepare('PRAGMA table_info(facts)').all() as { name: string }[]).some((c) => c.name === 'words')) {
      db.exec("ALTER TABLE facts ADD COLUMN words TEXT NOT NULL DEFAULT ''; DROP TABLE IF EXISTS facts_fts;");
      for (const r of db.prepare('SELECT * FROM facts WHERE invalid_at IS NULL').all() as Row[]) this.index(r);
    }
    // And from before they said where they came from.
    if (!(db.prepare('PRAGMA table_info(facts)').all() as { name: string }[]).some((c) => c.name === 'via')) db.exec('ALTER TABLE facts ADD COLUMN via TEXT; ALTER TABLE facts ADD COLUMN chat TEXT;');
  }

  /** Told about every fact that starts or stops being true, so other parts of memory stay in step. */
  onChange?: (f: Fact, gone: boolean) => void;

  /** Told about every fact added or taken away by somebody, not by time. */
  onEdit?: (f: Fact, gone: boolean) => void;
  private tidying = false;

  private index(r: Pick<Row, 'id' | 'subject' | 'predicate' | 'object' | 'words'>): void {
    this.db.prepare('DELETE FROM facts_find WHERE id = ?').run(r.id);
    this.db.prepare('INSERT INTO facts_find (id, text) VALUES (?, ?)').run(r.id, `${r.subject} ${r.predicate} ${r.object} ${r.words}`);
  }

  setWords(id: string, words: string): void {
    const r = this.db.prepare('SELECT * FROM facts WHERE id = ? AND invalid_at IS NULL').get(id) as Row | undefined;
    if (!r) return;
    const w = norm(words).slice(0, 300);
    this.db.prepare('UPDATE facts SET words = ? WHERE id = ?').run(w, id);
    this.index({ ...r, words: w });
  }

  /** Notes where a fact came from. The first source stays. */
  from(id: string, via: Via, chat?: string): void {
    this.db.prepare('UPDATE facts SET via = ?, chat = ? WHERE id = ? AND via IS NULL').run(via, chat ?? null, id);
  }

  /** Facts nobody has given related words yet. */
  bare(limit = 20): Fact[] {
    return (this.db.prepare("SELECT * FROM facts WHERE invalid_at IS NULL AND words = '' ORDER BY created DESC LIMIT ?").all(limit) as Row[]).map(toFact);
  }

  /** Store a fact. A new object for the same subject+predicate replaces the old one unless `additive`. */
  remember(subject: string, predicate: string, object: string, layer: Layer = 'episodic', additive = false, words = ''): Fact {
    const [s, p, o] = [norm(subject), norm(predicate).toLowerCase(), norm(object)];
    const t = this.now();
    const same = this.db
      .prepare('SELECT * FROM facts WHERE invalid_at IS NULL AND subject = ? COLLATE NOCASE AND predicate = ? COLLATE NOCASE')
      .all(s, p) as Row[];
    const exact = same.find((r) => r.object.toLowerCase() === o.toLowerCase());
    if (exact) {
      const newLayer = rank(layer) > rank(exact.layer) ? layer : exact.layer;
      this.db.prepare('UPDATE facts SET layer = ?, strength = strength + 1, last_used = ? WHERE id = ?').run(newLayer, t, exact.id);
      if (words && !exact.words) this.setWords(exact.id, words);
      return toFact({ ...exact, layer: newLayer, strength: exact.strength + 1, last_used: t });
    }
    if (!additive) for (const r of same) this.invalidate(r.id, t);
    const f: Row = { id: randomUUID(), subject: s, predicate: p, object: o, layer, strength: layer === 'core' ? 5 : 1, hits: 0, created: t, last_used: t, invalid_at: null, words: norm(words).slice(0, 300) };
    this.db
      .prepare('INSERT INTO facts (id, subject, predicate, object, layer, strength, hits, created, last_used, invalid_at, words) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(f.id, f.subject, f.predicate, f.object, f.layer, f.strength, f.hits, f.created, f.last_used, f.words);
    this.index(f);
    this.onChange?.(toFact(f), false);
    this.onEdit?.(toFact(f), false);
    return toFact(f);
  }

  /** Search valid facts, ranked by text match, layer and strength; adds 1-hop neighbours. Recalled facts get stronger. */
  recall(query: string, limit = 8): Fact[] {
    const ranked = this.match(query, limit);
    const seen = new Set(ranked.map((r) => r.id));
    const nodes = [...new Set(ranked.flatMap((r) => [r.subject, r.object]))].filter((n) => !isUser(n)).slice(0, 6);
    const hop = nodes.length
      ? (this.db
          .prepare(`SELECT * FROM facts WHERE invalid_at IS NULL AND (subject IN (${nodes.map(() => '?').join(',')}) COLLATE NOCASE) ORDER BY strength DESC LIMIT ?`)
          .all(...nodes, limit) as Row[])
      : [];
    const all = [...ranked, ...hop.filter((r) => !seen.has(r.id))].slice(0, limit + 4);
    const t = this.now();
    for (const r of ranked) this.touch(r, t);
    return all.map(toFact);
  }

  /** The same search for a person browsing: nothing is strengthened by looking. */
  search(query: string, limit = 20): Fact[] {
    return this.match(query, limit).map(toFact);
  }

  private match(query: string, limit: number): Row[] {
    const terms = searchTerms(query);
    if (!terms) return [];
    const t = this.now();
    const rows = this.db
      .prepare('SELECT f.*, bm25(facts_find) AS score FROM facts_find JOIN facts f ON f.id = facts_find.id WHERE facts_find MATCH ? AND f.invalid_at IS NULL ORDER BY score LIMIT 60')
      .all(terms) as (Row & { score: number })[];
    return rows
      .map((r) => ({ r, w: -r.score * (isUser(r.subject) ? 2 : 1) * LAYER_WEIGHT[r.layer] * Math.log2(2 + this.effective(r, t)) }))
      .sort((a, b) => b.w - a.w)
      .slice(0, limit)
      .map((x) => x.r);
  }

  /** The bedrock layer: always given to the model. */
  core(limit = 20): Fact[] {
    return (this.db.prepare("SELECT * FROM facts WHERE invalid_at IS NULL AND layer = 'core' ORDER BY strength DESC, last_used DESC LIMIT ?").all(limit) as Row[]).map(toFact);
  }

  forget(query: string): number {
    const hits = this.recallRaw(query);
    const t = this.now();
    for (const r of hits) this.invalidate(r.id, t);
    return hits.length;
  }

  list(includeInvalid = false): Fact[] {
    const sql = includeInvalid ? 'SELECT * FROM facts ORDER BY created DESC' : 'SELECT * FROM facts WHERE invalid_at IS NULL ORDER BY layer, strength DESC';
    return (this.db.prepare(sql).all() as Row[]).map(toFact);
  }

  /** Expire working facts, let unused episodic facts fade out. Run at start-up and daily. */
  maintain(): { expired: number; faded: number } {
    const t = this.now();
    // What was forgotten stays a week, so it can be brought back, and is then really gone.
    this.db.prepare('DELETE FROM facts WHERE invalid_at IS NOT NULL AND invalid_at < ?').run(t - 7 * DAY);
    this.tidying = true;
    const working = this.db.prepare("SELECT id FROM facts WHERE invalid_at IS NULL AND layer = 'working' AND last_used < ?").all(t - WORKING_TTL) as { id: string }[];
    for (const r of working) this.invalidate(r.id, t);
    const episodic = this.db.prepare("SELECT * FROM facts WHERE invalid_at IS NULL AND layer = 'episodic'").all() as Row[];
    let faded = 0;
    for (const r of episodic) {
      if (this.effective(r, t) < 0.25 && t - r.last_used > 90 * DAY) {
        this.invalidate(r.id, t);
        faded++;
      }
    }
    this.tidying = false;
    return { expired: working.length, faded };
  }

  /**
   * The page about the user that goes with every message: lasting facts first, then the newest. The order never depends on the question,
   * so the text stays the same from message to message and providers can charge the cached price.
   */
  page(): { text: string; ids: Set<string> } {
    // When it does not all fit: what the user asked to keep, then the user, then the people and things in the user's life, then the rest.
    const all = this.db
      .prepare(
        `SELECT f.* FROM facts f WHERE f.invalid_at IS NULL AND f.layer != 'working'
         ORDER BY (f.layer = 'core') DESC, (f.subject = 'user' COLLATE NOCASE) DESC,
           EXISTS (SELECT 1 FROM facts u WHERE u.invalid_at IS NULL AND u.subject = 'user' COLLATE NOCASE AND u.object = f.subject COLLATE NOCASE) DESC, f.created DESC, f.rowid DESC`
      )
      .all() as Row[];
    const pick: Row[] = [];
    let used = 0;
    for (const r of all) {
      const n = r.subject.length + r.predicate.length + r.object.length + 5;
      if (used + n > PAGE_CHARS) break;
      used += n;
      pick.push(r);
    }
    pick.sort((a, b) => a.created - b.created);
    return { text: pick.map((f) => `- ${f.subject} ${f.predicate} ${f.object}`).join('\n'), ids: new Set(pick.map((f) => f.id)) };
  }

  about(name: string): Fact[] {
    return (this.db.prepare('SELECT * FROM facts WHERE invalid_at IS NULL AND (subject = ? COLLATE NOCASE OR object = ? COLLATE NOCASE) ORDER BY created').all(name, name) as Row[]).map(toFact);
  }

  forgetOne(id: string): boolean {
    const r = this.db.prepare('SELECT id FROM facts WHERE id = ? AND invalid_at IS NULL').get(id);
    if (r) this.invalidate(id, this.now());
    return !!r;
  }

  /** Bring back a fact that was forgotten or replaced. */
  restore(id: string): boolean {
    const r = this.db.prepare('SELECT * FROM facts WHERE id = ? AND invalid_at IS NOT NULL').get(id) as Row | undefined;
    if (!r) return false;
    this.db.prepare('UPDATE facts SET invalid_at = NULL, last_used = ? WHERE id = ?').run(this.now(), id);
    this.index(r);
    this.onChange?.(toFact({ ...r, invalid_at: null }), false);
    return true;
  }

  /** The person put a fact right. The old one is kept for a week like any other change. */
  change(id: string, object: string): Fact | undefined {
    const r = this.db.prepare('SELECT * FROM facts WHERE id = ? AND invalid_at IS NULL').get(id) as Row | undefined;
    const o = norm(object).slice(0, 500);
    if (!r || !o) return undefined;
    if (r.object === o) return toFact(r);
    this.invalidate(id, this.now());
    const f = this.remember(r.subject, r.predicate, o, 'core', true);
    this.from(f.id, 'told');
    return f;
  }

  private effective(r: Row, t: number): number {
    if (r.layer === 'core') return r.strength;
    return r.strength * 0.5 ** ((t - r.last_used) / (HALF_LIFE_DAYS * DAY));
  }

  private touch(r: Row, t: number): void {
    const hits = r.hits + 1;
    const layer: Layer = r.layer === 'episodic' && hits >= PROMOTE_HITS ? 'core' : r.layer;
    this.db.prepare('UPDATE facts SET hits = ?, strength = strength + 0.5, last_used = ?, layer = ? WHERE id = ?').run(hits, t, layer, r.id);
  }

  private invalidate(id: string, t: number): void {
    this.db.prepare('UPDATE facts SET invalid_at = ? WHERE id = ?').run(t, id);
    this.db.prepare('DELETE FROM facts_find WHERE id = ?').run(id);
    const r = this.db.prepare('SELECT * FROM facts WHERE id = ?').get(id) as Row | undefined;
    if (r) this.onChange?.(toFact(r), true);
    if (r && !this.tidying) this.onEdit?.(toFact(r), true);
  }

  private recallRaw(query: string): Row[] {
    // Filler words are dropped, so "that I like coffee" finds the coffee fact and "user" alone finds nothing.
    const terms = query
      .toLowerCase()
      .match(/[\p{L}\p{N}_]{2,}/gu)
      ?.filter((x) => !FILLER.has(x))
      .map((x) => `"${x.length > 4 ? x.replace(/(ing|es|s)$/, '') : x}"*`)
      .join(' AND ');
    if (!terms) return [];
    const hits = this.db.prepare('SELECT f.* FROM facts_find JOIN facts f ON f.id = facts_find.id WHERE facts_find MATCH ? AND f.invalid_at IS NULL').all(terms) as Row[];
    // Related words help finding, never deleting: "forget my family" must not remove a sister because "family" is one of her words.
    const stems = [...terms.matchAll(/"([^"]+)"/g)].map((m) => m[1]!.slice(0, Math.max(4, m[1]!.length - 2)));
    return hits.filter((r) => {
      const said = `${r.subject} ${r.predicate} ${r.object}`.toLowerCase();
      return stems.every((x) => said.includes(x));
    });
  }
}

/**
 * What to search for. Words that say nothing are dropped, and a few everyday groups are widened, so a
 * question need not use the words the fact was saved with. Most of that work is done by each fact's own `words`.
 */
export function searchTerms(query: string): string {
  const kept = searchWords(query);
  const wide = new Set(kept);
  for (const w of kept) for (const g of ALIKE) if (g.includes(w.replace(/s$/, ''))) g.forEach((x) => wide.add(x));
  return [...wide].slice(0, 40).map((x) => `"${x}"`).join(' OR ');
}

/** The words of a question that say what it is about. */
export function searchWords(query: string): string[] {
  const all = query.toLowerCase().match(/[\p{L}\p{M}\p{N}_]{2,}/gu) ?? [];
  return [...new Set(all.filter((x) => !FILLER.has(x) && !ASKING.has(x)))];
}

const ASKING = new Set('say talk talked discuss discussed decide decided mention mentioned chat earlier before last time what when where who whom whose which why how can could should would will shall may might any some there here now then today tonight tomorrow tell show give get let make please with from by as if so just also too not no yes ok okay he she his her him they them their'.split(' '));
const ALIKE = [
  'sibling brother sister', 'parent mother father mom mum dad', 'partner wife husband girlfriend boyfriend spouse', 'child kid son daughter', 'pet dog cat puppy kitten',
  'car vehicle drive drives', 'job work works company office shift', 'home house flat apartment live lives', 'doctor hospital clinic medicine health allergic allergy',
  'food eat eats meal lunch dinner breakfast restaurant cuisine snack', 'exam test study studies class college school', 'exercise gym run running workout', 'computer laptop pc machine',
  'money pay rent bill owe salary', 'birthday born gift present', 'sleep bed wake', 'meeting call calls', 'trip travel flight holiday vacation', 'music song songs guitar band'
].map((g) => g.split(' '));

const FILLER = new Set('user users me my mine myself we our us you your the an and or of to in on at for is are was were be been am do does did have has had that this these those it its about anything everything fact facts thing things please forget remember like likes liked love loves prefer prefers want wants said told know'.split(' '));

function rank(l: Layer): number {
  return l === 'core' ? 2 : l === 'episodic' ? 1 : 0;
}

/** Things that must never be written down, whoever asks. */
export function isSecret(s: string): boolean {
  if (/\b(pass ?word|passcode|passphrase|otp|cvv|cvc|api[ _-]?key|secret key|private key|seed phrase|recovery (code|phrase))\b/i.test(s)) return true;
  // "PIN code 500081" is an address in India; four digits after "PIN" are not.
  if (/\bpin\b[^\d]{0,30}\d{4,6}\b/i.test(s) && !/\bpin ?code\b[^\d]{0,30}\d{6}\b/i.test(s)) return true;
  if (/\b(sk|ghp|xox[bp]|AKIA)[-_A-Za-z0-9]{12,}/.test(s)) return true;
  return (s.match(/\d(?:[ -]?\d){12,18}/g) ?? []).some(luhn);
}

/** The check digit every payment card has. Phone and order numbers rarely pass it. */
function luhn(s: string): boolean {
  const d = s.replace(/\D/g, '').split('').reverse().map(Number);
  return d.reduce((n, x, i) => n + (i % 2 ? (x * 2 > 9 ? x * 2 - 9 : x * 2) : x), 0) % 10 === 0;
}

/** What a person can have several of. A new one is added next to the others instead of replacing them. */
const SEVERAL = /^((also |really )?(likes?|loves?|enjoys?|dislikes?|hates?|prefers?|avoids?|speaks?|plays?|uses?|owns?|has|wants?|knows?|allergic( to)?|is allergic( to)?|interested in)|(has )?(a )?(friend|brother|sister|child|son|daughter|cousin|colleague|pet|dog|cat|hobby|skill)s?)$/i;
export const severalOf = (predicate: string) => SEVERAL.test(predicate.trim());

/** The user said to keep it. Then it is kept, whatever it looks like. */
const TOLD_TO = /\b(remember|note (?:that|down)|make a note|don'?t forget|keep in mind|save (?:this|that|it)|memori[sz]e)\b/i;

export function memoryTools(mem: MemoryGraph, asked?: (sessionId?: string) => string | undefined): ToolDef[] {
  return [
    defineTool({
      name: 'remember',
      summary: 'Save a fact about the user or their world to long-term memory.',
      doc: 'Store one fact as subject, predicate, object, e.g. ("user", "prefers", "aisle seats"). Use layer "core" only when the user asks you to remember something or states a lasting fact about themselves; "working" for facts only needed for the current task; otherwise "episodic". A new value for the same subject and predicate replaces the old one; set additive for lists (e.g. several friends). In words, add 4 to 8 other words someone might use when this matters, e.g. for a sister: sibling, family, gift. Never save passwords, PINs or card numbers. Never save what the user wants done now ("wants to open a video"): do it instead.',
      args: z
        .object({
          subject: z.string().min(1).max(120),
          predicate: z.string().min(1).max(60),
          object: z.string().min(1).max(500),
          layer: z.enum(['working', 'episodic', 'core']).default('episodic'),
          additive: z.boolean().default(false),
          words: z.string().max(300).default('')
        })
        .strict(),
      examples: [
        { say: 'remember that I hate early flights', call: { subject: 'user', predicate: 'dislikes', object: 'flights before 9 AM', layer: 'core' } },
        { say: 'my sister Priya lives in Pune', call: { subject: 'Priya', predicate: 'lives in', object: 'Pune', words: 'sister, sibling, family, city, visit' } }
      ],
      risk: 'automatic',
      async run(a, ctx) {
        if (isSecret(`${a.subject} ${a.predicate} ${a.object} ${a.words}`)) return notPossible('Passwords, PINs and card numbers are never saved. Use a password manager for those.');
        const facts = cleanFact(mem, a.subject, a.predicate, a.object).map(([s, p, o]) => [s, oneWord(p), o] as const);
        const told = TOLD_TO.test(asked?.(ctx?.sessionId) ?? '');
        const lasting = told ? facts : facts.filter((f) => worth(...f) !== 'no');
        if (!lasting.length) return notPossible('That is something to do now, not a lasting fact about the user, so it was not saved. Do what was asked instead.');
        const made = lasting.map(([s, p, o]) => {
          // Said at once and saved by the model a moment later, it is still one fact.
          const had = mem.about(s).find((f) => (f.subject.toLowerCase() === s.toLowerCase() && f.object.toLowerCase() === o.toLowerCase()) || twins(f, { subject: s, predicate: p, object: o }));
          return mem.remember(s, had?.predicate ?? p, had?.object ?? o, !told && worth(s, p, o) === 'today' ? 'working' : a.layer, a.additive || severalOf(p), a.words);
        });
        return ok(`Remembered: ${made.map((f) => `${f.subject} ${f.predicate} ${f.object}`).join('; ')} (${a.layer}).`, { id: made[0]!.id });
      }
    }),
    defineTool({
      name: 'forget',
      summary: 'Remove facts from long-term memory.',
      asks: ({ query }: { query: string }) => `Forget what I know about "${query}"`,
      doc: 'Use when the user asks you to forget something. Matches facts containing all the words given.',
      args: z.object({ query: z.string().min(1).max(200) }).strict(),
      examples: [
        { say: 'forget where my sister lives', call: { query: 'Priya lives' } },
        { say: 'forget my seat preference', call: { query: 'seats' } }
      ],
      risk: 'controlled',
      async run({ query }) {
        const n = mem.forget(query);
        return n ? ok(`Forgot ${n} fact${n === 1 ? '' : 's'}.`) : notPossible(`No facts matched "${query}".`);
      }
    })
  ] as ToolDef[];
}
