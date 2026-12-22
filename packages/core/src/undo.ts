import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod/v4';
import type { FileNews } from './files.js';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * Putting things back. Only what Jini changed itself and can truly reverse gets in here: its own
 * files, its memory, its settings, reminders and agents. What left the PC cannot be taken back, so
 * for that there is no entry, and the app shows no button.
 */

export interface UndoEntry {
  id: number;
  at: number;
  what: string;
  kind: string;
  undone: boolean;
}

/** Carries out one kind. Returns a sentence, or throws a sentence saying why it is no longer possible. */
export type Undoer = (data: Record<string, unknown>) => string;

const KEEP = 200;

export class UndoLog {
  private readonly how = new Map<string, Undoer>();
  onChange?: () => void;
  /** Set by the owner when something has to happen around it. */
  via?: (id?: number) => string;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {
    db.exec('CREATE TABLE IF NOT EXISTS undo (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, what TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0)');
  }

  can(kind: string, f: Undoer): void {
    this.how.set(kind, f);
  }

  add(kind: string, what: string, data: Record<string, unknown>): void {
    this.db.prepare('INSERT INTO undo (at, what, kind, data) VALUES (?, ?, ?, ?)').run(this.now(), what.slice(0, 200), kind, JSON.stringify(data));
    for (const old of this.db.prepare('SELECT id, kind, data FROM undo ORDER BY id DESC LIMIT -1 OFFSET ?').all(KEEP) as { id: number; kind: string; data: string }[]) {
      const backup = (JSON.parse(old.data) as { backup?: string }).backup;
      if (old.kind === 'file' && backup) rmSync(backup, { force: true });
      this.db.prepare('DELETE FROM undo WHERE id = ?').run(old.id);
    }
    this.onChange?.();
  }

  list(limit = 30): UndoEntry[] {
    return (this.db.prepare('SELECT id, at, what, kind, undone FROM undo ORDER BY id DESC LIMIT ?').all(limit) as { id: number; at: number; what: string; kind: string; undone: number }[]).filter((r) => this.how.has(r.kind)).map((r) => ({ ...r, undone: !!r.undone }));
  }

  run(id?: number): string {
    const r = (id === undefined ? this.db.prepare('SELECT * FROM undo WHERE undone = 0 ORDER BY id DESC LIMIT 1').get() : this.db.prepare('SELECT * FROM undo WHERE id = ?').get(id)) as { id: number; kind: string; what: string; data: string; undone: number } | undefined;
    if (!r) throw new Error('There is nothing to put back');
    if (r.undone) throw new Error('That was already put back');
    const f = this.how.get(r.kind);
    if (!f) throw new Error('That cannot be put back');
    const said = f(JSON.parse(r.data) as Record<string, unknown>);
    this.db.prepare('UPDATE undo SET undone = 1 WHERE id = ?').run(r.id);
    this.onChange?.();
    return said;
  }

  tool(): ToolDef {
    return defineTool({
      name: 'undo',
      summary: 'Put back something Jini changed: a file it saved, a memory, a reminder, an agent or one of its settings.',
      doc: 'Leave id out for the latest change. With list set, it shows what can be put back. Anything sent, paid, deleted elsewhere or done in another app cannot be undone this way: say so plainly.',
      args: z.object({ id: z.number().int().optional(), list: z.boolean().optional() }).strict(),
      examples: [
        { say: 'undo that', call: {} },
        { say: 'what can you put back?', call: { list: true } }
      ],
      risk: 'automatic',
      run: async ({ id, list }) => {
        if (list) return ok(this.list(12).filter((u) => !u.undone).map((u) => `${u.id}: ${u.what} (${new Date(u.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})`).join('\n') || 'Nothing to put back.');
        try {
          return ok((this.via ?? this.run.bind(this))(id));
        } catch (e) {
          return notPossible(`${(e as Error).message}.`);
        }
      }
    }) as ToolDef;
  }
}

export const hashOf = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Puts a file back only while it is still as Jini left it. Later work by the user is never overwritten. */
export function undoFile(d: Record<string, unknown>): string {
  const { path, backup, hash } = d as unknown as FileNews & { hash: string };
  if (existsSync(path) && hashOf(path) !== hash) throw new Error('That file was changed since, so I leave it as it is');
  if (backup) {
    if (!existsSync(backup)) throw new Error('The older version is not there any more');
    copyFileSync(backup, path);
    return `Brought back the earlier version of ${path}.`;
  }
  rmSync(path, { force: true });
  return `Removed ${path}, which I had made.`;
}
