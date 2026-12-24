import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod/v4';
import { searchTerms, type Fact, type MemoryGraph } from './memory.js';
import type { SessionStore } from './sessions.js';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * One memory in which everything Jini knows hangs together. A person, an app, a chat, a reminder, an
 * agent, a skill: each is a thing, and ties say how things belong together. Facts are ties too, so
 * "Priya", "my sister" and the chat in which Priya came up lead to each other.
 *
 * It lives in the same SQLite file as the rest and needs no model or network to be searched.
 */
export type Kind = 'you' | 'fact' | 'person' | 'topic' | 'app' | 'profile' | 'chat' | 'reminder' | 'agent' | 'skill' | 'plugin' | 'routine' | 'job' | 'howto' | 'file';

export interface Thing {
  id: string;
  kind: Kind;
  name: string;
  /** Other names for it, separated by commas. */
  words: string;
  /** What Jini has learned about it, for example how to do something in an app. One tip per line. */
  note: string;
  data: Record<string, unknown>;
  created: number;
  usedAt: number;
  uses: number;
}

/** One place on the map. `sub` is the small line with it: what a fact says, when a reminder goes off, who somebody is. */
export interface MapThing {
  id: string;
  kind: Kind;
  name: string;
  sub?: string;
  uses: number;
  ties: number;
}

export interface Tie {
  a: string;
  rel: string;
  b: string;
  weight: number;
}

type Row = { id: string; kind: Kind; name: string; words: string; note: string; data: string; created: number; used_at: number; uses: number };

const toThing = (r: Row): Thing => ({ id: r.id, kind: r.kind, name: r.name, words: r.words, note: r.note, data: JSON.parse(r.data) as Record<string, unknown>, created: r.created, usedAt: r.used_at, uses: r.uses });

export const YOU = 'you';
const isYou = (s: string) => /^(the )?(user|me|i|myself|you)$/i.test(s.trim());
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80);
/** Relations whose other end is a person. */
const FAMILY = /\b(sister|brother|mother|father|mom|mum|dad|wife|husband|partner|girlfriend|boyfriend|son|daughter|friend|boss|manager|colleague|cousin|uncle|aunt|grand\w+|roommate|landlord|doctor|dentist|teacher|married|spouse|child)\b/i;
const MAX_NOTE = 1200;

export class Fabric {
  constructor(
    private readonly db: DatabaseSync,
    readonly facts: MemoryGraph,
    private readonly chats: SessionStore,
    private readonly now: () => number = Date.now
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS things (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, words TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL, used_at INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS things_kind ON things(kind);
      CREATE INDEX IF NOT EXISTS things_name ON things(name COLLATE NOCASE);
      CREATE VIRTUAL TABLE IF NOT EXISTS things_find USING fts5(id UNINDEXED, text, tokenize = 'porter unicode61 remove_diacritics 2');
      CREATE TABLE IF NOT EXISTS ties (a TEXT NOT NULL, rel TEXT NOT NULL, b TEXT NOT NULL, weight REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (a, rel, b)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS ties_b ON ties(b);
    `);
    this.put('you', YOU, 'You');
    facts.onChange = (f, gone) => {
      this.weave(f, gone);
      this.changed();
    };
    // Facts saved before the fabric existed.
    if (!db.prepare("SELECT 1 FROM things WHERE kind IN ('person', 'topic') LIMIT 1").get()) for (const f of facts.list()) this.weave(f, false);
    this.sweep();
  }

  /** Told once after facts change, however many changed together. */
  onChange?: () => void;
  private telling = false;

  private changed(): void {
    if (this.telling) return;
    this.telling = true;
    queueMicrotask(() => {
      this.telling = false;
      try {
        this.sweep();
      } catch {
        // Jini is closing. The next start sweeps too.
        return;
      }
      this.onChange?.();
    });
  }

  // ------------------------------------------------------------- things

  get(id: string): Thing | undefined {
    const r = this.db.prepare('SELECT * FROM things WHERE id = ?').get(id) as Row | undefined;
    return r && toThing(r);
  }

  list(kind: Kind): Thing[] {
    return (this.db.prepare('SELECT * FROM things WHERE kind = ? ORDER BY name COLLATE NOCASE').all(kind) as Row[]).map(toThing);
  }

  put(kind: Kind, id: string, name: string, more: { words?: string; data?: Record<string, unknown> } = {}): Thing {
    const old = this.get(id);
    const t = { words: more.words ?? old?.words ?? '', data: more.data ?? old?.data ?? {} };
    if (!old) this.db.prepare('INSERT INTO things (id, kind, name, words, data, created) VALUES (?, ?, ?, ?, ?, ?)').run(id, kind, name, t.words, JSON.stringify(t.data), this.now());
    else if (old.name !== name || old.words !== t.words || old.kind !== kind || JSON.stringify(old.data) !== JSON.stringify(t.data)) this.db.prepare('UPDATE things SET kind = ?, name = ?, words = ?, data = ? WHERE id = ?').run(kind, name, t.words, JSON.stringify(t.data), id);
    else return old;
    this.index(id);
    return this.get(id)!;
  }

  private index(id: string): void {
    const t = this.get(id);
    this.db.prepare('DELETE FROM things_find WHERE id = ?').run(id);
    if (t && t.kind !== 'you') this.db.prepare('INSERT INTO things_find (id, text) VALUES (?, ?)').run(id, `${t.name} ${t.words} ${t.note}`);
  }

  drop(id: string): void {
    if (id === YOU) return;
    this.db.prepare('DELETE FROM things WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM things_find WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM ties WHERE a = ? OR b = ?').run(id, id);
  }

  /** Make the things of one kind match what really exists now. Notes and ties of the ones that stay are kept. */
  sync(kind: Kind, now: { id: string; name: string; words?: string; data?: Record<string, unknown> }[]): { added: string[]; removed: string[] } {
    const want = new Set(now.map((t) => `${kind}:${t.id}`));
    const have = new Set((this.db.prepare('SELECT id FROM things WHERE kind = ?').all(kind) as { id: string }[]).map((r) => r.id));
    const removed = [...have].filter((id) => !want.has(id));
    this.db.exec('SAVEPOINT fabric_sync');
    try {
      for (const id of removed) this.drop(id);
      for (const t of now) this.put(kind, `${kind}:${t.id}`, t.name, { words: t.words, data: t.data });
      this.db.exec('RELEASE fabric_sync');
    } catch (e) {
      this.db.exec('ROLLBACK TO fabric_sync; RELEASE fabric_sync');
      throw e;
    }
    return { added: [...want].filter((id) => !have.has(id)), removed };
  }

  used(id: string): void {
    this.db.prepare('UPDATE things SET uses = uses + 1, used_at = ? WHERE id = ?').run(this.now(), id);
  }

  /** Add a tip to a thing. The newest tips stay when there are too many. */
  note(id: string, tip: string): void {
    const t = this.get(id);
    if (!t) return;
    const clean = tip.replace(/\s+/g, ' ').trim().slice(0, 240);
    const lines = [...t.note.split('\n').filter((l) => l && l.toLowerCase() !== clean.toLowerCase()), clean];
    while (lines.join('\n').length > MAX_NOTE) lines.shift();
    this.db.prepare('UPDATE things SET note = ? WHERE id = ?').run(lines.join('\n'), id);
    this.index(id);
  }

  setNote(id: string, note: string): void {
    this.db.prepare('UPDATE things SET note = ? WHERE id = ?').run(note.trim().slice(0, MAX_NOTE), id);
    this.index(id);
  }

  // --------------------------------------------------------------- ties

  tie(a: string, rel: string, b: string): void {
    if (a === b) return;
    this.db.prepare('INSERT INTO ties (a, rel, b, weight, at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(a, rel, b) DO UPDATE SET weight = weight + 1, at = excluded.at').run(a, rel, b, this.now());
  }

  tiesOf(id: string, limit = 60): Tie[] {
    return this.db.prepare('SELECT a, rel, b, weight FROM ties WHERE a = ? OR b = ? ORDER BY weight DESC, at DESC LIMIT ?').all(id, id, limit) as unknown as Tie[];
  }

  /** The thing somebody means by a name: its own name or one of its other names. */
  named(name: string): Thing | undefined {
    if (isYou(name)) return this.get(YOU);
    const n = name.trim();
    const hit = this.db.prepare("SELECT * FROM things WHERE name = ? COLLATE NOCASE AND kind != 'chat' ORDER BY (kind = 'person') DESC, uses DESC LIMIT 1").get(n) as Row | undefined;
    if (hit) return toThing(hit);
    const also = this.db.prepare("SELECT * FROM things WHERE (', ' || lower(words) || ',') LIKE ? AND kind != 'chat' ORDER BY uses DESC LIMIT 1").get(`%, ${n.toLowerCase().replace(/[%_]/g, '')},%`) as Row | undefined;
    return also && toThing(also);
  }

  /** A fact becomes a tie between the two things it is about. */
  private weave(f: Fact, gone: boolean): void {
    const end = (name: string, person: boolean): string | undefined => {
      const known = this.named(name);
      if (known) {
        if (person && known.kind === 'topic') this.put('person', known.id, known.name);
        return known.id;
      }
      // A long object is a description, not a thing of its own.
      if (gone || name.length > 48 || name.split(' ').length > 5 || !slug(name)) return undefined;
      return this.put(person ? 'person' : 'topic', `topic:${slug(name)}`, name).id;
    };
    const a = end(f.subject, false);
    const b = end(f.object, FAMILY.test(f.predicate) && isYou(f.subject));
    if (!a || !b) return;
    if (!gone) return this.tie(a, f.predicate, b);
    this.db.prepare('DELETE FROM ties WHERE a = ? AND rel = ? AND b = ?').run(a, f.predicate, b);
    // Something only that fact spoke of goes with it.
    for (const id of [a, b]) if (id.startsWith('topic:') && !this.tiesOf(id, 1).length) this.drop(id);
  }

  /** A person or topic lives as long as a fact speaks of it. That a chat once said the word does not keep it. */
  private sweep(): void {
    const left = this.db.prepare("SELECT id FROM things WHERE kind IN ('person', 'topic') AND note = '' AND id LIKE 'topic:%' AND id IN (SELECT b FROM ties WHERE rel = 'about' AND a LIKE 'chat:%') AND NOT EXISTS (SELECT 1 FROM ties WHERE (a = things.id OR b = things.id) AND NOT (rel = 'about' AND a LIKE 'chat:%'))").all() as { id: string }[];
    for (const { id } of left) this.drop(id);
  }

  /** Names known to be somebody, in small letters. */
  people(): Set<string> {
    return new Set(this.list('person').map((t) => t.name.toLowerCase()));
  }

  /** Tie a chat to everything it speaks of by name. */
  mention(chatId: string, text: string): void {
    const low = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const rows = this.db.prepare("SELECT id, name FROM things WHERE kind IN ('person', 'topic', 'reminder', 'agent', 'routine')").all() as { id: string; name: string }[];
    for (const r of rows) {
      const n = r.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (n.length > 2 && low.includes(` ${n} `)) this.tie(chatId, 'about', r.id);
    }
  }

  // ------------------------------------------------------------- finding

  search(query: string, limit = 12, kinds?: Kind[]): Thing[] {
    const terms = searchTerms(query);
    if (!terms) return [];
    const rows = this.db.prepare('SELECT t.*, bm25(things_find) AS score FROM things_find JOIN things t ON t.id = things_find.id WHERE things_find MATCH ? ORDER BY score LIMIT 80').all(terms) as (Row & { score: number })[];
    return rows
      .filter((r) => !kinds || kinds.includes(r.kind))
      .sort((x, y) => x.score * (1 + Math.log2(1 + x.uses) / 6) - y.score * (1 + Math.log2(1 + y.uses) / 6))
      .slice(0, limit)
      .map(toThing);
  }

  /**
   * Everything that belongs to a question: facts that match, facts and ties one step further on, the
   * apps, reminders and agents involved, and earlier chats about it.
   */
  recall(query: string, opts: { /** The model asked for it, so weaker matches are welcome. */ asked?: boolean; skipKinds?: Kind[]; skipFacts?: Set<string>; notChat?: string; limit?: number } = {}): string[] {
    const limit = opts.limit ?? 10;
    const facts = this.facts.recall(query, limit);
    const seeds = this.search(query, 6);
    const near = new Map<string, Fact>(facts.map((f) => [f.id, f]));
    for (const t of seeds) if (t.kind !== 'chat') for (const f of this.facts.about(t.name).slice(0, 6)) near.set(f.id, f);
    const out = [...near.values()].filter((f) => !opts.skipFacts?.has(f.id)).slice(0, limit + 6).map((f) => `${f.subject} ${f.predicate} ${f.object}`);
    // What an earlier chat was about, in the note written when it went quiet.
    for (const t of seeds) if (t.kind === 'chat' && t.note && t.id !== `chat:${opts.notChat}`) out.push(`Earlier chat "${t.name}"${typeof t.data.at === 'number' ? ` (${day(t.data.at, this.now())})` : ''}. ${t.note.replace(/\n/g, ' ')}`);
    // Chats come from their own words below. People and topics are in the facts.
    for (const t of seeds) if (!['chat', 'topic', 'person', ...(opts.skipKinds ?? [])].includes(t.kind)) out.push(this.line(t));
    const strict = this.chats.search(query, 3, opts.notChat);
    for (const c of strict.length || !opts.asked ? strict : this.chats.search(query, 3, opts.notChat, true)) out.push(`Earlier chat "${c.title}" (${day(c.at, this.now())}), ${c.role === 'user' ? 'the user said' : 'you said'}: ${c.text}`);
    return out;
  }

  recentChats(notChat?: string, limit = 6): string[] {
    return this.chats
      .list(limit + 1)
      .filter((c) => c.id !== notChat && c.messageCount > 0)
      .slice(0, limit)
      .map((c) => `"${c.title}" (${day(c.updatedAt, this.now())})`);
  }

  private line(t: Thing): string {
    const what = { app: 'app on this PC', profile: 'browser profile', reminder: 'reminder or automation', agent: 'agent', skill: 'skill', plugin: 'plugin', routine: 'routine', job: 'job done in the background', howto: 'way of doing it that worked', file: 'file Jini made', chat: 'chat', you: '', fact: '', person: 'person', topic: '' }[t.kind];
    return `${t.name} (${what}${typeof t.data.when === 'string' ? `, ${t.data.when}` : ''})${typeof t.data.last === 'string' && t.data.last ? `. Last work: ${t.data.last}` : ''}${t.note ? `. Tips: ${t.note.split('\n').slice(-3).join(' | ')}` : ''}`;
  }

  /** For the system prompt. Stays the same between messages unless something new was learned. */
  page(): { text: string; ids: Set<string> } {
    const p = this.facts.page();
    return { ids: p.ids, text: p.text ? `\n\nWhat you know about the user (from memory; trust newer user statements over these):\n${p.text}` : '' };
  }

  /** Goes with one message only: what else memory holds that may matter to it. */
  forMessage(text: string, known: Set<string>, chatId?: string): string {
    // Skills are listed in the system prompt already.
    const lines = this.recall(text, { skipKinds: ['skill', 'plugin', 'profile'], skipFacts: known, notChat: chatId, limit: 6 }).slice(0, 10);
    return lines.length ? `\n\n(Not from the user. Your memory holds this, which may or may not matter here:\n${lines.map((l) => `- ${l}`).join('\n')})` : '';
  }

  // ----------------------------------------------------------- for people

  /**
   * The map shown in the app: you in the middle, then what is known. Facts are things to look at, with their
   * words on them, and so are reminders with their time. Chats, jobs and apps come after, only the latest.
   */
  map(limit = 130): { things: MapThing[]; ties: Tie[] } {
    type R = { id: string; kind: Kind; name: string; uses: number; ties: number; created: number; used_at: number; data: string; note: string };
    const all = this.db.prepare("SELECT t.id, t.kind, t.name, t.uses, t.created, t.used_at, t.data, t.note, (SELECT count(*) FROM ties WHERE a = t.id OR b = t.id) AS ties FROM things t WHERE t.kind NOT IN ('skill', 'plugin', 'profile') OR EXISTS (SELECT 1 FROM ties WHERE a = t.id OR b = t.id)").all() as unknown as R[];
    const byId = new Map(all.map((r) => [r.id, r]));
    const facts = this.facts.list().slice(0, 90);
    const said: Tie[] = [];
    const extra: MapThing[] = [];
    const inFact = new Set<string>();
    const sub = new Map<string, string>();
    for (const f of facts) {
      const a = this.named(f.subject)?.id ?? YOU;
      const b = this.named(f.object);
      // A person is worth a place of their own. What they are to somebody stands under the name.
      if (b && b.kind !== 'topic' && b.id !== a) {
        if (b.kind === 'person') sub.set(b.id, isYou(f.subject) ? `your ${f.predicate}`.replace(/^your (is |has )/, '') : `${f.predicate}, ${f.subject}`);
        said.push({ a, rel: f.predicate, b: b.id, weight: 2 });
        continue;
      }
      extra.push({ id: `fact:${f.id}`, kind: 'fact', name: f.object, sub: isYou(f.subject) || this.named(f.subject) ? f.predicate : `${f.subject}: ${f.predicate}`, uses: f.hits, ties: 1 });
      said.push({ a, rel: f.predicate, b: `fact:${f.id}`, weight: 2 });
      if (b) inFact.add(b.id);
    }
    const ties = (this.db.prepare('SELECT a, rel, b, weight FROM ties').all() as unknown as Tie[]).filter((t) => byId.has(t.a) && byId.has(t.b));
    const known = new Set(facts.map((f) => f.predicate));
    // A topic that only a fact speaks of is that fact. It stays when chats or other things lead to it too.
    const factOf = new Map([...inFact].map((id) => [id, said.find((t) => t.b.startsWith('fact:') && extra.find((e) => e.id === t.b)?.name.toLowerCase() === byId.get(id)?.name.toLowerCase())?.b]));
    const at = (id: string) => factOf.get(id) ?? id;
    const latest = (k: Kind, n: number) => all.filter((r) => r.kind === k && (k === 'reminder' || k === 'agent' || k === 'routine' || k === 'person' || r.ties > 0 || (k === 'chat' && r.note) || k === 'job')).sort((x, y) => Math.max(y.used_at, y.created) - Math.max(x.used_at, x.created)).slice(0, n);
    const keep = new Map<string, MapThing>([[YOU, { id: YOU, kind: 'you', name: 'You', uses: 0, ties: 0 }]]);
    for (const e of extra) keep.set(e.id, e);
    for (const [k, n] of [['person', 40], ['reminder', 30], ['routine', 12], ['agent', 16], ['topic', 20], ['file', 10], ['howto', 6], ['app', 10], ['profile', 6], ['plugin', 10], ['skill', 6], ['job', 8], ['chat', 12]] as [Kind, number][])
      for (const r of latest(k, n)) {
        if (keep.size >= limit || factOf.get(r.id)) continue;
        const d = JSON.parse(r.data) as Record<string, unknown>;
        keep.set(r.id, { id: r.id, kind: r.kind, name: r.name, uses: r.uses, ties: r.ties, sub: sub.get(r.id) ?? (typeof d.when === 'string' ? `${d.when}${d.on === false ? ', paused' : ''}` : r.kind === 'chat' ? r.note.split('\n')[0]?.replace(/^About: /, '') || undefined : undefined) });
      }
    const rows = [...keep.values()];
    const lines = new Map<string, Tie>();
    for (const t of [...said, ...ties.filter((t) => !known.has(t.rel)).map((t) => ({ ...t, a: at(t.a), b: at(t.b) }))]) if (t.a !== t.b && keep.has(t.a) && keep.has(t.b)) lines.set(`${t.a}|${t.rel}|${t.b}`, t);
    const drawn = [...lines.values()];
    // Everything belongs to you in the end: a group that nothing links to you hangs on by its best connected part.
    const next = new Map<string, string[]>(rows.map((r) => [r.id, []]));
    for (const t of drawn) (next.get(t.a)!.push(t.b), next.get(t.b)!.push(t.a));
    const seen = new Set<string>();
    const reach = (from: string) => {
      for (const todo = [from]; todo.length; ) {
        const id = todo.pop()!;
        if (!seen.has(id)) (seen.add(id), todo.push(...next.get(id)!));
      }
    };
    reach(YOU);
    const loose: Tie[] = [];
    for (const r of [...rows].sort((x, y) => next.get(y.id)!.length - next.get(x.id)!.length)) {
      if (seen.has(r.id)) continue;
      loose.push({ a: YOU, rel: 'has', b: r.id, weight: 1 });
      reach(r.id);
    }
    return { things: rows, ties: [...drawn, ...loose] };
  }

  about(id: string): { thing: Thing; facts: Fact[]; ties: { rel: string; out: boolean; id: string; kind: Kind; name: string }[] } | null {
    if (id.startsWith('fact:')) {
      const f = this.facts.list().find((x) => x.id === id.slice(5));
      if (!f) return null;
      const who = this.named(f.subject) ?? this.get(YOU)!;
      const what = this.named(f.object);
      const from = f.chat ? this.get(`chat:${f.chat}`) : undefined;
      const more = (what ? this.tiesOf(what.id) : []).filter((t) => t.rel !== f.predicate).flatMap((t) => this.get(t.a === what!.id ? t.b : t.a) ?? []);
      return {
        thing: { id, kind: 'fact', name: f.object, words: f.words, note: '', data: {}, created: f.createdAt, usedAt: 0, uses: f.hits },
        facts: [f],
        ties: [{ rel: f.predicate, o: who }, ...(from ? [{ rel: 'about', o: from }] : []), ...more.map((o) => ({ rel: 'about', o }))].filter((x, i, a) => a.findIndex((y) => y.o.id === x.o.id) === i).map(({ rel, o }) => ({ rel, out: false, id: o.id, kind: o.kind, name: o.name }))
      };
    }
    const thing = this.get(id);
    if (!thing) return null;
    const facts = id === YOU ? this.facts.list().filter((f) => isYou(f.subject)) : this.facts.about(thing.name);
    const said = new Set(facts.map((f) => f.predicate));
    const ties = this.tiesOf(id)
      .filter((t) => !said.has(t.rel))
      .flatMap((t) => {
        const o = this.get(t.a === id ? t.b : t.a);
        return o ? [{ rel: t.rel, out: t.a === id, id: o.id, kind: o.kind, name: o.name }] : [];
      });
    return { thing, facts, ties };
  }

  /** Forget a person or topic, with every fact about them. Apps, chats and reminders are removed where they live. */
  forget(id: string): number {
    const t = this.get(id);
    if (t?.kind === 'howto') {
      this.drop(id);
      return 0;
    }
    if (!t || (t.kind !== 'person' && t.kind !== 'topic')) return 0;
    const facts = this.facts.about(t.name);
    for (const f of facts) this.facts.forgetOne(f.id);
    this.drop(id);
    return facts.length;
  }

  counts(): Record<string, number> {
    const c = Object.fromEntries((this.db.prepare('SELECT kind, count(*) AS n FROM things GROUP BY kind').all() as { kind: string; n: number }[]).map((r) => [r.kind, r.n]));
    return { ...c, facts: this.facts.list().length, ties: (this.db.prepare('SELECT count(*) AS n FROM ties').get() as { n: number }).n };
  }
}

function day(t: number, now: number): string {
  const d = Math.floor((now - t) / 86400000);
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function recallTool(fabric: Fabric): ToolDef {
  return defineTool({
    name: 'recall',
    summary: 'Search everything you remember: facts, people, apps, reminders, agents and earlier chats.',
    doc: 'The main facts about the user are already in front of you. Use this for more, such as what was said in an earlier chat, or everything around a person. One or two telling words work best.',
    args: z.object({ query: z.string().min(1).max(200) }).strict(),
    examples: [
      { say: 'what do you know about my sister', call: { query: 'sister' } },
      { say: 'what did we decide about the Goa trip', call: { query: 'Goa trip' } }
    ],
    risk: 'automatic',
    async run({ query }, ctx) {
      const lines = fabric.recall(query, { asked: true, notChat: ctx.sessionId, limit: 12 });
      const chats = fabric.recentChats(ctx.sessionId);
      const also = chats.length && !lines.some((l) => l.startsWith('Earlier chat')) ? `\nThe latest other chats, by title: ${chats.join('; ')}` : '';
      return ok(`${lines.length ? `Found ${lines.length} ${lines.length === 1 ? 'thing' : 'things'} about "${query}".\n${lines.map((l) => `- ${l}`).join('\n')}` : `Nothing in memory about "${query}".`}${also}`);
    }
  }) as ToolDef;
}

export function appNoteTool(find: (app: string) => Thing | undefined, fabric: Fabric): ToolDef {
  return defineTool({
    name: 'note_app',
    summary: 'Save a short tip on how to do something in an app, so it works first time next time.',
    doc: 'Use after you found out how to do something in an app and it took more than one try. Name the control and the order, for example "To search: press ctrl+k, type, then enter". Never put personal details or passwords in a tip.',
    args: z.object({ app: z.string().min(1).max(120), tip: z.string().min(8).max(240) }).strict(),
    examples: [
      { say: '(after finding the search box in Spotify)', call: { app: 'Spotify', tip: 'To play a song: press ctrl+k, type the name, wait 1 second, press shift+enter' } },
      { say: '(after exporting in Audacity)', call: { app: 'Audacity', tip: 'Export is under File, Export Audio. The dialog opens in a second window' } }
    ],
    risk: 'automatic',
    async run({ app, tip }) {
      const t = find(app);
      if (!t) return notPossible(`I do not know an app called ${app}.`);
      fabric.note(t.id, tip);
      return ok(`Saved a tip for ${t.name}.`);
    }
  }) as ToolDef;
}
