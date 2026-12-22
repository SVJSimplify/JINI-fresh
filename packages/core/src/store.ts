import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AuditEvent, Automation, Employee, Goal } from './contracts.js';

type Table = 'goals' | 'employees' | 'automations';

const { DatabaseSync: Sqlite } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export class Store {
  readonly db: DatabaseSync;
  /** Values that could not be read. They count as never set. */
  readonly damaged = new Set<string>();
  /** Where a file that was no database any more was put. */
  setAside?: string;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    // Wait for another process's write instead of failing at once with "database is locked".
    const open = () => {
      const db = new Sqlite(path, { timeout: 5000 } as ConstructorParameters<typeof Sqlite>[1]);
      try {
        db.exec(path === ':memory:' ? 'SELECT 1' : 'PRAGMA journal_mode = WAL');
        db.prepare('SELECT count(*) FROM sqlite_master').get();
        return db;
      } catch (e) {
        db.close();
        throw e;
      }
    };
    try {
      this.db = open();
    } catch (e) {
      if (!/not a database|malformed/i.test((e as Error).message)) throw e;
      // A broken file must not keep Jini from starting. It is kept, never deleted.
      this.setAside = `${path}.damaged-${Date.now()}`;
      for (const end of ['', '-wal', '-shm']) if (existsSync(path + end)) renameSync(path + end, this.setAside + end);
      this.db = open();
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS goals (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS employees (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS memory (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, data TEXT NOT NULL);
    `);
  }

  private put(t: Table | 'memory' | 'settings', key: string, v: unknown): void {
    const col = t === 'memory' || t === 'settings' ? 'key' : 'id';
    this.db
      .prepare(`INSERT INTO ${t} (${col}, data, updated) VALUES (?, ?, ?) ON CONFLICT(${col}) DO UPDATE SET data=excluded.data, updated=excluded.updated`)
      .run(key, JSON.stringify(v), Date.now());
    this.damaged.delete(key);
  }

  private get<T>(t: Table | 'memory' | 'settings', key: string): T | undefined {
    const col = t === 'memory' || t === 'settings' ? 'key' : 'id';
    const r = this.db.prepare(`SELECT data FROM ${t} WHERE ${col}=?`).get(key) as unknown as { data: string } | undefined;
    if (!r) return undefined;
    try {
      return JSON.parse(r.data) as T;
    } catch {
      this.damaged.add(key);
      return undefined;
    }
  }

  private list<T>(t: Table): T[] {
    const rows = this.db.prepare(`SELECT data FROM ${t} ORDER BY updated DESC, rowid DESC`).all() as unknown as { data: string }[];
    // One unreadable row must not hide the rest or stop start-up.
    return rows.flatMap((r) => {
      try {
        return [JSON.parse(r.data) as T];
      } catch {
        return [];
      }
    });
  }

  private del(t: Table | 'memory' | 'settings', key: string): boolean {
    const col = t === 'memory' || t === 'settings' ? 'key' : 'id';
    return this.db.prepare(`DELETE FROM ${t} WHERE ${col}=?`).run(key).changes > 0;
  }

  saveGoal(g: Goal): void { this.put('goals', g.id, g); }
  getGoal(id: string): Goal | undefined { return this.get<Goal>('goals', id); }
  listGoals(): Goal[] { return this.list<Goal>('goals'); }
  deleteGoal(id: string): boolean { return this.del('goals', id); }

  saveEmployee(e: Employee): void { this.put('employees', e.id, e); }
  getEmployee(id: string): Employee | undefined { return this.get<Employee>('employees', id); }
  listEmployees(): Employee[] { return this.list<Employee>('employees'); }
  deleteEmployee(id: string): boolean { return this.del('employees', id); }

  saveAutomation(a: Automation): void { this.put('automations', a.id, a); }
  getAutomation(id: string): Automation | undefined { return this.get<Automation>('automations', id); }
  listAutomations(): Automation[] { return this.list<Automation>('automations'); }
  deleteAutomation(id: string): boolean { return this.del('automations', id); }

  setMemory(key: string, v: unknown): void { this.put('memory', key, v); }
  getMemory<T>(key: string): T | undefined { return this.get<T>('memory', key); }
  deleteMemory(key: string): boolean { return this.del('memory', key); }
  listMemory(prefix = ''): { key: string; value: unknown }[] {
    const rows = this.db.prepare('SELECT key, data FROM memory WHERE key LIKE ? ORDER BY key').all(prefix.replace(/[%_]/g, '') + '%') as unknown as { key: string; data: string }[];
    return rows.flatMap((r) => {
      const value = this.getMemory(r.key);
      return value === undefined ? [] : [{ key: r.key, value }];
    });
  }

  setSetting(key: string, v: unknown): void { this.put('settings', key, v); }
  getSetting<T>(key: string): T | undefined { return this.get<T>('settings', key); }
  deleteSetting(key: string): boolean { return this.del('settings', key); }

  addAudit(e: AuditEvent): AuditEvent {
    const r = this.db.prepare('INSERT INTO audit (ts, data) VALUES (?, ?)').run(e.ts, JSON.stringify(e));
    // The log keeps the latest few thousand entries.
    if (Number(r.lastInsertRowid) % 200 === 0) this.db.prepare('DELETE FROM audit WHERE id <= ?').run(Number(r.lastInsertRowid) - 6000);
    return { ...e, id: Number(r.lastInsertRowid) };
  }

  listAudit(limit = 100): AuditEvent[] {
    const n = Math.max(1, Math.floor(Number(limit) || 100));
    const rows = this.db.prepare(`SELECT id, data FROM audit ORDER BY id DESC LIMIT ${n}`).all() as unknown as { id: number; data: string }[];
    return rows.flatMap((r) => {
      try {
        return [{ ...(JSON.parse(r.data) as AuditEvent), id: r.id }];
      } catch {
        return [];
      }
    });
  }

  close(): void { this.db.close(); }
}
