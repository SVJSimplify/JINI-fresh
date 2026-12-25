import { realpathSync } from 'node:fs';
import { dirname, parse, resolve, sep } from 'node:path';
import type { Store } from './store.js';

/**
 * Folders in which Jini works without asking at every step: changing files, running commands, letting other
 * agents work. Only the person adds one. What could wreck something, and everything outside, is still asked about.
 */
const low = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** The real place, also of something that does not exist yet. */
export function realPlace(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    const up = dirname(p);
    return up === p ? p : resolve(realPlace(up), p.slice(up.length).replace(/^[\\/]+/, ''));
  }
}

/** Programs, settings and keys live here, and nobody's project does. */
const SYSTEM = /^(?:[a-z]:)?[\\/](?:windows|program files(?: \(x86\))?|programdata|etc|usr|var|bin|sbin|system|library)(?:[\\/]|$)|[\\/](?:appdata|\.ssh|\.aws|\.config)(?:[\\/]|$)/i;

export class Trust {
  constructor(
    private readonly store: Store,
    private readonly home: () => string
  ) {}

  folders(): string[] {
    return this.store.getSetting<string[]>('trust.folders') ?? [];
  }

  /** The folder of one project. Throws, with the reason, when it is a drive, holds everything, or belongs to the system. */
  fit(folder: string): string {
    const at = realPlace(resolve(folder.trim()));
    if (!folder.trim() || parse(at).root === at) throw new Error('That is a whole drive. Choose the folder of one project.');
    if (low(at) === low(realPlace(this.home())) || low(realPlace(this.home())).startsWith(low(at) + sep)) throw new Error('That holds everything you have. Choose the folder of one project.');
    if (SYSTEM.test(at) || !/[\\/][^\\/]+[\\/]?$/.test(at)) throw new Error('Programs and settings live there. Choose the folder of one project.');
    return at;
  }

  add(folder: string): string[] {
    const at = this.fit(folder);
    const all = this.folders().filter((f) => low(f) !== low(at));
    this.store.setSetting('trust.folders', [...all, at].slice(-30));
    return this.folders();
  }

  remove(folder: string): string[] {
    this.store.setSetting('trust.folders', this.folders().filter((f) => low(f) !== low(folder)));
    return this.folders();
  }

  covers(path: string): boolean {
    const real = low(realPlace(resolve(path)));
    return this.folders().some((f) => real === low(f) || real.startsWith(low(f) + sep));
  }
}
