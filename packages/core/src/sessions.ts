import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { digest, tokens } from './compact.js';
import { searchTerms, searchWords } from './memory.js';
import type { Aside } from './contracts.js';
import type { ToolStatus } from './tools/types.js';

// Session -> message -> parts layout follows the design used by sst/opencode (MIT).

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'tool'; callId: string; tool: string; args: unknown; status: 'running' | ToolStatus; message?: string; /** What a tool brought back besides its message, as far as it is worth keeping. */ data?: string; startedAt?: number; ms?: number }
  | { type: 'file'; id: string; name: string; kind: 'text' | 'image' | 'other'; size: number; chars: number }
  | Aside;

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  createdAt: number;
  parts: MessagePart[];
  goalId?: string;
}

export interface SessionInfo {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  /** One main chat, channels for what goes on, and all the older chats. */
  kind: 'main' | 'channel' | 'chat';
  purpose?: string;
  folder?: string;
  helpers?: string[];
  /** When the user last had it open. */
  seenAt?: number;
}
interface Row {
  id: string;
  title: string;
  created: number;
  updated: number;
  n: number;
  kind: SessionInfo['kind'];
  about: string | null;
}
const COLS = 's.id, s.title, s.created, s.updated, s.kind, s.about, (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS n';
const infoOf = (r: Row): SessionInfo => ({ id: r.id, title: r.title, createdAt: r.created, updatedAt: r.updated, messageCount: r.n, kind: r.kind, ...(r.about ? (JSON.parse(r.about) as object) : {}) });

export class SessionStore {
  /** What is said about files the user attached, when an old message is read again. */
  files?: (parts: Extract<MessagePart, { type: 'file' }>[]) => string;

  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, created);
      CREATE TABLE IF NOT EXISTS summaries (session_id TEXT PRIMARY KEY, upto TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_find USING fts5(id UNINDEXED, session_id UNINDEXED, text, tokenize = 'porter unicode61 remove_diacritics 2');
    `);
    if (!(db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).some((c) => c.name === 'kind')) {
      // Every chat there is stays as it is, with the older ones.
      db.exec("ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'chat'");
      db.exec('ALTER TABLE sessions ADD COLUMN about TEXT');
    }
    // Chats from before they could be searched.
    if (!db.prepare('SELECT 1 FROM messages_find LIMIT 1').get() && db.prepare('SELECT 1 FROM messages LIMIT 1').get()) {
      db.exec('BEGIN');
      try {
        for (const r of db.prepare('SELECT id, session_id, data FROM messages').all() as { id: string; session_id: string; data: string }[]) this.index(r.id, r.session_id, (JSON.parse(r.data) as { parts: MessagePart[] }).parts);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  private index(id: string, sessionId: string, parts: MessagePart[]): void {
    this.db.prepare('INSERT INTO messages_find (id, session_id, text) VALUES (?, ?, ?)').run(id, sessionId, plain(parts));
  }

  /**
   * Earlier chats that spoke of something, the best line of each. Two of the words asked about must be
   * there (or the only one), so one common word does not drag in chats that have nothing to do with it.
   */
  search(query: string, limit = 5, notChat?: string, loose = false): { sessionId: string; title: string; at: number; role: ChatMessage['role']; text: string }[] {
    const terms = searchTerms(query);
    if (!terms) return [];
    const rows = this.db
      .prepare(
        `SELECT f.session_id AS sid, s.title, m.created, m.role, f.text, snippet(messages_find, 2, '', '', '…', 28) AS part
         FROM messages_find f JOIN messages m ON m.id = f.id JOIN sessions s ON s.id = f.session_id
         WHERE messages_find MATCH ? ORDER BY bm25(messages_find) LIMIT 60`
      )
      .all(terms) as { sid: string; title: string; created: number; role: ChatMessage['role']; text: string; part: string }[];
    const words = searchWords(query).map((w) => (w.length > 5 ? w.slice(0, 5) : w));
    const need = loose ? 1 : Math.min(2, words.length);
    const seen = new Set(notChat ? [notChat] : []);
    const out = [];
    for (const r of rows) {
      const low = r.text.toLowerCase();
      if (seen.has(r.sid) || words.filter((w) => low.includes(w)).length < need) continue;
      seen.add(r.sid);
      out.push({ sessionId: r.sid, title: r.title, at: r.created, role: r.role, text: r.part.replace(/\s+/g, ' ').trim() });
      if (out.length >= limit) break;
    }
    return out;
  }

  create(title = 'New chat', kind: SessionInfo['kind'] = 'chat'): SessionInfo {
    const now = Date.now();
    const id = randomUUID();
    this.db.prepare('INSERT INTO sessions (id, title, created, updated, kind) VALUES (?, ?, ?, ?, ?)').run(id, title, now, now, kind);
    return { id, title, createdAt: now, updatedAt: now, messageCount: 0, kind };
  }

  get(id: string): SessionInfo | undefined {
    const r = this.db.prepare(`SELECT ${COLS} FROM sessions s WHERE s.id = ?`).get(id) as unknown as Row | undefined;
    return r && infoOf(r);
  }

  /** The main chat and the channels first, whatever their age: they never fall off the end. */
  list(limit = 100): SessionInfo[] {
    return (this.db.prepare(`SELECT ${COLS} FROM sessions s ORDER BY s.kind = 'chat', s.updated DESC LIMIT ?`).all(limit) as unknown as Row[]).map(infoOf);
  }
  main(): SessionInfo | undefined {
    const r = this.db.prepare(`SELECT ${COLS} FROM sessions s WHERE s.kind = 'main'`).get() as unknown as Row | undefined;
    return r && infoOf(r);
  }
  /** What a chat is for. What is not given stays; an empty text takes it away. */
  about(id: string, p: { kind?: SessionInfo['kind']; purpose?: string; folder?: string; helpers?: string[]; seenAt?: number }): void {
    const s = this.get(id);
    if (!s) return;
    const a = { purpose: p.purpose ?? s.purpose, folder: p.folder ?? s.folder, helpers: p.helpers ?? s.helpers, seenAt: p.seenAt ?? s.seenAt };
    this.db.prepare('UPDATE sessions SET kind = ?, about = ? WHERE id = ?').run(p.kind ?? s.kind, JSON.stringify({ ...(a.purpose ? { purpose: a.purpose } : {}), ...(a.folder ? { folder: a.folder } : {}), ...(a.helpers?.length ? { helpers: a.helpers } : {}), ...(a.seenAt ? { seenAt: a.seenAt } : {}) }), id);
  }
  last(sessionId: string): ChatMessage | undefined {
    const r = this.db.prepare('SELECT id, role, created, data FROM messages WHERE session_id = ? ORDER BY created DESC, rowid DESC LIMIT 1').get(sessionId) as { id: string; role: ChatMessage['role']; created: number; data: string } | undefined;
    return r && { id: r.id, sessionId, role: r.role, createdAt: r.created, parts: (JSON.parse(r.data) as { parts: MessagePart[] }).parts };
  }

  /** Jini's last words in a chat, to say them once more. */
  lastSaid(sessionId: string): string | undefined {
    const rows = this.db.prepare("SELECT data FROM messages WHERE session_id = ? AND role = 'assistant' ORDER BY created DESC, rowid DESC LIMIT 5").all(sessionId) as { data: string }[];
    return rows.map((r) => (JSON.parse(r.data) as { parts: MessagePart[] }).parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim()).find(Boolean);
  }

  rename(id: string, title: string): boolean {
    return this.db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(title.slice(0, 120), id).changes > 0;
  }

  delete(id: string): boolean {
    this.db.prepare('DELETE FROM messages WHERE session_id = ?').run(id);
    this.db.prepare('DELETE FROM messages_find WHERE session_id = ?').run(id);
    this.db.prepare('DELETE FROM summaries WHERE session_id = ?').run(id);
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  /** Chats left waiting for a reply when Jini last stopped get a line saying so. */
  closeInterrupted(note: string): number {
    const open = this.db
      .prepare(`SELECT s.id FROM sessions s WHERE (SELECT role FROM messages m WHERE m.session_id = s.id ORDER BY created DESC, rowid DESC LIMIT 1) = 'user'`)
      .all() as { id: string }[];
    for (const s of open) this.append(s.id, 'assistant', [{ type: 'text', text: note }]);
    return open.length;
  }

  append(sessionId: string, role: ChatMessage['role'], parts: MessagePart[], goalId?: string): ChatMessage {
    if (!this.get(sessionId)) throw new Error(`no session ${sessionId}`);
    const msg: ChatMessage = { id: randomUUID(), sessionId, role, createdAt: Date.now(), parts, goalId };
    this.db.prepare('INSERT INTO messages (id, session_id, role, created, data) VALUES (?, ?, ?, ?, ?)').run(msg.id, sessionId, role, msg.createdAt, JSON.stringify({ parts, goalId }));
    this.index(msg.id, sessionId, parts);
    this.db.prepare('UPDATE sessions SET updated = ? WHERE id = ?').run(msg.createdAt, sessionId);
    return msg;
  }

  messages(sessionId: string): ChatMessage[] {
    const rows = this.db.prepare('SELECT id, role, created, data FROM messages WHERE session_id = ? ORDER BY created, rowid').all(sessionId) as { id: string; role: ChatMessage['role']; created: number; data: string }[];
    return rows.map((r) => {
      const d = JSON.parse(r.data) as { parts: MessagePart[]; goalId?: string };
      return { id: r.id, sessionId, role: r.role, createdAt: r.created, parts: d.parts, goalId: d.goalId };
    });
  }

  /** What the user wrote lately, in all chats, newest first. */
  said(limit = 400): { text: string; at: number }[] {
    const rows = this.db.prepare("SELECT created, data FROM messages WHERE role = 'user' ORDER BY created DESC LIMIT ?").all(limit) as { created: number; data: string }[];
    return rows.map((r) => ({ at: r.created, text: (JSON.parse(r.data) as { parts: MessagePart[] }).parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n') }));
  }

  /** The rolling summary of older turns, written by compaction, and the last message it covers. */
  summary(sessionId: string): { upto: string; text: string } | undefined {
    return this.db.prepare('SELECT upto, text FROM summaries WHERE session_id = ?').get(sessionId) as { upto: string; text: string } | undefined;
  }

  setSummary(sessionId: string, upto: string, text: string): void {
    this.db.prepare('INSERT INTO summaries (session_id, upto, text, created) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET upto = excluded.upto, text = excluded.text, created = excluded.created').run(sessionId, upto, text, Date.now());
  }

  /**
   * Messages after the summary point, as the model sees them. What the tools did is noted under the
   * request that caused it, never in Jini's own words: a small model that sees itself writing tool
   * lines soon writes new ones instead of calling the tool, and reports things that never happened.
   */
  unsummarized(sessionId: string): { id: string; role: 'user' | 'assistant'; content: string }[] {
    const sum = this.summary(sessionId);
    const msgs = this.messages(sessionId);
    const from = sum ? msgs.findIndex((m) => m.id === sum.upto) + 1 : 0;
    const out: { id: string; role: 'user' | 'assistant'; content: string }[] = [];
    // What the latest steps found is kept in more detail, so the next question can build on it.
    const fresh = new Set(msgs.filter((m) => m.parts.some((p) => p.type === 'tool')).slice(-3).map((m) => m.id));
    for (const m of msgs.slice(from)) {
      const files = m.parts.filter((p) => p.type === 'file');
      const text = [...m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])), ...(files.length && this.files ? [this.files(files)] : [])].join('\n');
      let room = fresh.has(m.id) ? FOUND_ALL : 0;
      const found = new Map<MessagePart, string>();
      // The last steps matter most, so they get the room first.
      for (const p of [...m.parts].reverse()) {
        if (p.type !== 'tool' || p.status !== 'ok' || room < 200) continue;
        const what = `${p.message?.split('\n').slice(1).join('\n') ?? ''}\n${p.data ?? ''}`.trim().slice(0, Math.min(FOUND_EACH, room));
        if (what.length > 40) found.set(p, what);
        room -= what.length;
      }
      const log = m.parts.flatMap((p) => (p.type === 'tool' ? [toolLine(p) + (found.has(p) ? `\n  Found: ${found.get(p)!.replace(/\n/g, '\n  ')}` : '')] : []));
      if (log.length) {
        // Of long work the start and the end are enough.
        const short = log.length > 26 ? [...log.slice(0, 8), `- ... ${log.length - 24} more steps ...`, ...log.slice(-16)] : log;
        const note = `(Log of what was done for this request, for your information:\n${short.join('\n')})`;
        const last = out.at(-1);
        if (last?.role === 'user') last.content += `\n\n${note}`;
        else out.push({ id: m.id, role: 'user', content: note });
      }
      if (text.trim() || log.length) out.push({ id: m.id, role: m.role, content: text.trim() ? text : 'OK.' });
    }
    return out.filter((m) => m.content.trim() !== '');
  }

  /**
   * The conversation for the model, oldest first, within a budget of tokens. What does not fit is told
   * in short, never dropped without a word.
   */
  history(sessionId: string, budget = 6000): { role: 'user' | 'assistant'; content: string }[] {
    const sum = this.summary(sessionId);
    const all = this.unsummarized(sessionId);
    // A single huge paste is shortened, not allowed to push the whole chat out of memory.
    const cap = Math.floor(budget * 0.5 * 3.8);
    const fit = all.map((m) => ({ role: m.role, content: tokens(m.content) <= budget * 0.5 ? m.content : `${m.content.slice(0, Math.floor(cap * 0.6))}\n[... ${m.content.length - Math.floor(cap * 0.8)} characters left out ...]\n${m.content.slice(-Math.floor(cap * 0.2))}` }));
    let used = tokens(sum?.text ?? '');
    let start = fit.length;
    while (start > 0 && used + tokens(fit[start - 1]!.content) <= budget) used += tokens(fit[--start]!.content);
    while (start > 0 && start < fit.length && fit[start]!.role === 'assistant') start++;
    const early = start > 0 ? digest(sum?.text, all.slice(0, start), 4000) : sum?.text;
    const lead: { role: 'user' | 'assistant'; content: string }[] = early ? [{ role: 'user', content: `Summary of our earlier conversation:\n${early}` }, { role: 'assistant', content: 'Got it. I will keep that in mind.' }] : [];
    return [...lead, ...fit.slice(start)];
  }
}

/** What a message is found by: its words, and one line for each thing that was done. */
const plain = (parts: MessagePart[]) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : p.type === 'file' ? [p.name] : p.type === 'tool' && p.status === 'ok' && p.message ? [p.message.split('\n')[0]!.slice(0, 200)] : [])).join('\n').slice(0, 8000);

const FOUND_EACH = 1800;
const FOUND_ALL = 7000;

function toolLine(p: Extract<MessagePart, { type: 'tool' }>): string {
  const args = JSON.stringify(p.args ?? {});
  return `- ${p.tool} ${args.length > 160 ? `${args.slice(0, 160)}…` : args}: ${p.status}${p.message ? `, ${String(p.message).split('\n')[0]!.slice(0, 160)}` : ''}`;
}
