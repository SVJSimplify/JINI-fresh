import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod/v4';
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
}

const DAY = 86400000;
const WORKING_TTL = DAY;
const PROMOTE_HITS = 3;
const HALF_LIFE_DAYS = 30;
const LAYER_WEIGHT: Record<Layer, number> = { core: 3, episodic: 1.5, working: 1 };

type Row = { id: string; subject: string; predicate: string; object: string; layer: Layer; strength: number; hits: number; created: number; last_used: number; invalid_at: number | null };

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
  invalidAt: r.invalid_at ?? undefined
});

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
      CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(id UNINDEXED, text);
    `);
  }

  /** Store a fact. A new object for the same subject+predicate replaces the old one unless `additive`. */
  remember(subject: string, predicate: string, object: string, layer: Layer = 'episodic', additive = false): Fact {
    const [s, p, o] = [norm(subject), norm(predicate).toLowerCase(), norm(object)];
    const t = this.now();
    const same = this.db
      .prepare('SELECT * FROM facts WHERE invalid_at IS NULL AND subject = ? COLLATE NOCASE AND predicate = ? COLLATE NOCASE')
      .all(s, p) as Row[];
    const exact = same.find((r) => r.object.toLowerCase() === o.toLowerCase());
    if (exact) {
      const newLayer = rank(layer) > rank(exact.layer) ? layer : exact.layer;
      this.db.prepare('UPDATE facts SET layer = ?, strength = strength + 1, last_used = ? WHERE id = ?').run(newLayer, t, exact.id);
      return toFact({ ...exact, layer: newLayer, strength: exact.strength + 1, last_used: t });
    }
    if (!additive) for (const r of same) this.invalidate(r.id, t);
    const f: Row = { id: randomUUID(), subject: s, predicate: p, object: o, layer, strength: layer === 'core' ? 5 : 1, hits: 0, created: t, last_used: t, invalid_at: null };
    this.db
      .prepare('INSERT INTO facts (id, subject, predicate, object, layer, strength, hits, created, last_used, invalid_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(f.id, f.subject, f.predicate, f.object, f.layer, f.strength, f.hits, f.created, f.last_used);
    this.db.prepare('INSERT INTO facts_fts (id, text) VALUES (?, ?)').run(f.id, `${s} ${p} ${o}`);
    return toFact(f);
  }

  /** Search valid facts, ranked by text match, layer and strength; adds 1-hop neighbours. Recalled facts get stronger. */
  recall(query: string, limit = 8): Fact[] {
    const terms = query.match(/[\p{L}\p{N}_]{2,}/gu)?.map((x) => `"${x}"`).join(' OR ');
    if (!terms) return [];
    const rows = this.db
      .prepare(`SELECT f.*, bm25(facts_fts) AS score FROM facts_fts JOIN facts f ON f.id = facts_fts.id WHERE facts_fts MATCH ? AND f.invalid_at IS NULL ORDER BY score LIMIT 40`)
      .all(terms) as (Row & { score: number })[];
    const t = this.now();
    const ranked = rows
      .map((r) => ({ r, w: -r.score * LAYER_WEIGHT[r.layer] * Math.log2(2 + this.effective(r, t)) }))
      .sort((a, b) => b.w - a.w)
      .slice(0, limit)
      .map((x) => x.r);
    const seen = new Set(ranked.map((r) => r.id));
    const nodes = [...new Set(ranked.flatMap((r) => [r.subject, r.object]))].slice(0, 6);
    const hop = nodes.length
      ? (this.db
          .prepare(`SELECT * FROM facts WHERE invalid_at IS NULL AND (subject IN (${nodes.map(() => '?').join(',')}) COLLATE NOCASE) ORDER BY strength DESC LIMIT ?`)
          .all(...nodes, limit) as Row[])
      : [];
    const all = [...ranked, ...hop.filter((r) => !seen.has(r.id))].slice(0, limit + 4);
    for (const r of ranked) this.touch(r, t);
    return all.map(toFact);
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
    return { expired: working.length, faded };
  }

  /** Text block for the system prompt. */
  contextFor(text: string): string {
    const facts = [...this.core(), ...this.recall(text)];
    const uniq = [...new Map(facts.map((f) => [f.id, f])).values()];
    if (!uniq.length) return '';
    return `\n\nWhat you know about the user (from memory; trust newer user statements over these):\n${uniq.map((f) => `- ${f.subject} ${f.predicate} ${f.object}`).join('\n')}`;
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
    this.db.prepare('DELETE FROM facts_fts WHERE id = ?').run(id);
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
    return this.db.prepare('SELECT f.* FROM facts_fts JOIN facts f ON f.id = facts_fts.id WHERE facts_fts MATCH ? AND f.invalid_at IS NULL').all(terms) as Row[];
  }
}

const FILLER = new Set('user users me my mine myself we our us you your the an and or of to in on at for is are was were be been am do does did have has had that this these those it its about anything everything fact facts thing things please forget remember like likes liked love loves prefer prefers want wants said told know'.split(' '));

function rank(l: Layer): number {
  return l === 'core' ? 2 : l === 'episodic' ? 1 : 0;
}

export function memoryTools(mem: MemoryGraph): ToolDef[] {
  return [
    defineTool({
      name: 'remember',
      summary: 'Save a fact about the user or their world to long-term memory.',
      doc: 'Store one fact as subject, predicate, object, e.g. ("user", "prefers", "aisle seats"). Use layer "core" only when the user asks you to remember something or states a lasting fact about themselves; "working" for facts only needed for the current task; otherwise "episodic". A new value for the same subject and predicate replaces the old one; set additive for lists (e.g. several friends).',
      args: z
        .object({
          subject: z.string().min(1).max(120),
          predicate: z.string().min(1).max(60),
          object: z.string().min(1).max(500),
          layer: z.enum(['working', 'episodic', 'core']).default('episodic'),
          additive: z.boolean().default(false)
        })
        .strict(),
      examples: [
        { say: 'remember that I hate early flights', call: { subject: 'user', predicate: 'dislikes', object: 'flights before 9 AM', layer: 'core' } },
        { say: 'my sister Priya lives in Pune', call: { subject: 'Priya', predicate: 'lives in', object: 'Pune' } }
      ],
      risk: 'automatic',
      async run(a) {
        const f = mem.remember(a.subject, a.predicate, a.object, a.layer, a.additive);
        return ok(`Remembered: ${f.subject} ${f.predicate} ${f.object} (${f.layer}).`, { id: f.id });
      }
    }),
    defineTool({
      name: 'recall',
      summary: 'Search long-term memory for facts.',
      doc: 'Relevant facts are already given to you at the start of each turn; call this only to look for something more specific.',
      args: z.object({ query: z.string().min(1).max(200), limit: z.number().int().min(1).max(20).default(8) }).strict(),
      examples: [
        { say: 'what do you know about my sister', call: { query: 'sister' } },
        { say: 'which seat do I like', call: { query: 'seat preference', limit: 3 } }
      ],
      risk: 'automatic',
      async run({ query, limit }) {
        const facts = mem.recall(query, limit);
        return facts.length ? ok(`Found ${facts.length} facts.`, facts.map((f) => ({ fact: `${f.subject} ${f.predicate} ${f.object}`, layer: f.layer }))) : ok(`Nothing in memory about "${query}".`, []);
      }
    }),
    defineTool({
      name: 'forget',
      summary: 'Remove facts from long-term memory.',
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
