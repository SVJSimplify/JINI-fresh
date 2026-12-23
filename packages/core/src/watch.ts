import type { DatabaseSync } from 'node:sqlite';

/**
 * Tells every screen that something they show has changed, whoever changed it: a chat, a job, an agent,
 * another window or the phone. It watches the database itself, so no part of Jini has to remember to say so.
 */
export type Topic = 'agents' | 'schedule' | 'chats' | 'memory' | 'jobs' | 'settings' | 'activity';

const TOPIC: Record<string, Topic> = {
  employees: 'agents',
  runs: 'agents',
  automations: 'schedule',
  sessions: 'chats',
  messages: 'chats',
  summaries: 'chats',
  facts: 'memory',
  things: 'memory',
  ties: 'memory',
  jobs: 'jobs',
  goals: 'jobs',
  settings: 'settings',
  audit: 'activity',
  undo: 'activity'
};

export class ChangeWatch {
  private readonly timer: NodeJS.Timeout;
  private readonly read;
  private readonly wipe;

  constructor(db: DatabaseSync, private readonly tell: (topics: Topic[]) => void, everyMs = 300) {
    db.exec('CREATE TEMP TABLE IF NOT EXISTS changed (what TEXT PRIMARY KEY) WITHOUT ROWID');
    const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
    // Not "insert or ignore": the statement that set off a trigger decides what a conflict does, and it could then fail itself.
    for (const table of Object.keys(TOPIC)) {
      if (!have.has(table)) continue;
      for (const on of ['INSERT', 'UPDATE', 'DELETE']) db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS changed_${table}_${on.toLowerCase()} AFTER ${on} ON main.${table} BEGIN INSERT INTO changed SELECT '${table}' WHERE NOT EXISTS (SELECT 1 FROM changed WHERE what = '${table}'); END`);
    }
    this.read = db.prepare('SELECT what FROM temp.changed');
    this.wipe = db.prepare('DELETE FROM temp.changed');
    this.timer = setInterval(() => this.look(), everyMs);
    this.timer.unref?.();
  }

  /** What changed since the last look. */
  look(): Topic[] {
    let topics: Topic[] = [];
    try {
      topics = [...new Set((this.read.all() as { what: string }[]).map((r) => TOPIC[r.what]!))];
      if (topics.length) this.wipe.run();
    } catch {
      // The database is closing, or busy for a moment. The marks stay for the next look.
      return [];
    }
    if (topics.length) this.tell(topics);
    return topics;
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
