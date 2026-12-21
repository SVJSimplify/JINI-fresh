import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ToolStatus } from './tools/types.js';

// Session -> message -> parts layout follows the design used by sst/opencode (MIT).

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'tool'; callId: string; tool: string; args: unknown; status: 'running' | ToolStatus; message?: string };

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
}

export class SessionStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, created);
    `);
  }

  create(title = 'New chat'): SessionInfo {
    const now = Date.now();
    const id = randomUUID();
    this.db.prepare('INSERT INTO sessions (id, title, created, updated) VALUES (?, ?, ?, ?)').run(id, title, now, now);
    return { id, title, createdAt: now, updatedAt: now, messageCount: 0 };
  }

  get(id: string): SessionInfo | undefined {
    const r = this.db
      .prepare('SELECT s.id, s.title, s.created, s.updated, (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS n FROM sessions s WHERE s.id = ?')
      .get(id) as { id: string; title: string; created: number; updated: number; n: number } | undefined;
    return r ? { id: r.id, title: r.title, createdAt: r.created, updatedAt: r.updated, messageCount: r.n } : undefined;
  }

  list(limit = 100): SessionInfo[] {
    const rows = this.db
      .prepare('SELECT s.id, s.title, s.created, s.updated, (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS n FROM sessions s ORDER BY s.updated DESC LIMIT ?')
      .all(limit) as { id: string; title: string; created: number; updated: number; n: number }[];
    return rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.created, updatedAt: r.updated, messageCount: r.n }));
  }

  rename(id: string, title: string): boolean {
    return this.db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(title.slice(0, 120), id).changes > 0;
  }

  delete(id: string): boolean {
    this.db.prepare('DELETE FROM messages WHERE session_id = ?').run(id);
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  append(sessionId: string, role: ChatMessage['role'], parts: MessagePart[], goalId?: string): ChatMessage {
    if (!this.get(sessionId)) throw new Error(`no session ${sessionId}`);
    const msg: ChatMessage = { id: randomUUID(), sessionId, role, createdAt: Date.now(), parts, goalId };
    this.db.prepare('INSERT INTO messages (id, session_id, role, created, data) VALUES (?, ?, ?, ?, ?)').run(msg.id, sessionId, role, msg.createdAt, JSON.stringify({ parts, goalId }));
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

  /**
   * Past turns for the model, text only. Tool traffic from old turns is left out on purpose:
   * it is already summarised in the assistant's reply and would waste tokens.
   */
  /**
   * Conversation for the model, oldest first. Keeps what tools did (as one short line each),
   * so the model remembers its own actions, and fits a character budget instead of a fixed,
   * small message count, so long chats keep their earlier turns.
   */
  history(sessionId: string, maxChars = 24000, maxMessages = 200): { role: 'user' | 'assistant'; content: string }[] {
    const all = this.messages(sessionId)
      .map((m) => {
        const lines: string[] = [];
        for (const p of m.parts) {
          if (p.type === 'text') lines.push(p.text);
          else if (p.type === 'tool') {
            const args = JSON.stringify(p.args ?? {});
            lines.push(`[used ${p.tool} ${args.length > 160 ? args.slice(0, 160) + '…' : args} -> ${p.status}${p.message ? `: ${String(p.message).split('\n')[0]!.slice(0, 160)}` : ''}]`);
          }
        }
        return { role: m.role, content: lines.join('\n') };
      })
      .filter((m) => m.content.trim() !== '')
      .slice(-maxMessages);
    let used = 0;
    let start = all.length;
    while (start > 0 && used + all[start - 1]!.content.length <= maxChars) used += all[--start]!.content.length;
    return all.slice(start);
  }
}
