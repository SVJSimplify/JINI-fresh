import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface SkillMeta {
  name: string;
  description: string;
  dir: string;
  file: string;
}

export interface SkillMatch {
  skill: SkillMeta;
  score: number;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'be', 'this', 'that', 'it', 'use', 'when', 'user', 'me', 'my', 'i', 'you', 'please', 'can', 'do']);

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

export function parseFrontmatter(src: string): { meta: Record<string, string>; body: string } {
  const text = src.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  const lines = m[1]!.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]!);
    if (!kv) continue;
    let v = kv[2]!.trim();
    if (v === '>' || v === '|' || v === '>-' || v === '|-') {
      const buf: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) buf.push(lines[++i]!.trim());
      v = buf.join(v.startsWith('>') ? ' ' : '\n');
    } else if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    meta[kv[1]!] = v;
  }
  return { meta, body: m[2]! };
}

export class SkillRegistry {
  private skills = new Map<string, SkillMeta>();
  private bodies = new Map<string, string>();

  constructor(private dirs: string[] = []) {}

  addDir(dir: string): void {
    this.dirs.push(dir);
  }

  load(): number {
    this.skills.clear();
    this.bodies.clear();
    for (const root of this.dirs) {
      if (!existsSync(root)) continue;
      for (const entry of readdirSync(root)) {
        const dir = join(root, entry);
        try {
          if (!statSync(dir).isDirectory()) continue;
        } catch {
          continue;
        }
        const file = join(dir, 'SKILL.md');
        if (!existsSync(file)) continue;
        const { meta } = parseFrontmatter(readFileSync(file, 'utf8'));
        const name = meta.name || entry;
        if (this.skills.has(name)) continue;
        this.skills.set(name, { name, description: meta.description ?? '', dir, file });
      }
    }
    return this.skills.size;
  }

  list(): SkillMeta[] {
    return [...this.skills.values()];
  }

  get(name: string): SkillMeta | undefined {
    return this.skills.get(name);
  }

  readBody(name: string): string | undefined {
    const s = this.skills.get(name);
    if (!s) return undefined;
    const cached = this.bodies.get(name);
    if (cached !== undefined) return cached;
    const body = parseFrontmatter(readFileSync(s.file, 'utf8')).body.trim();
    this.bodies.set(name, body);
    return body;
  }

  match(query: string, limit = 3, minScore = 0.15): SkillMatch[] {
    const q = new Set(tokenize(query));
    if (!q.size) return [];
    const out: SkillMatch[] = [];
    for (const skill of this.skills.values()) {
      const nameTokens = new Set(tokenize(skill.name));
      const descTokens = new Set(tokenize(skill.description));
      let hit = 0;
      for (const t of q) {
        if (nameTokens.has(t)) hit += 2;
        else if (descTokens.has(t)) hit += 1;
      }
      if (!hit) continue;
      const score = hit / (2 * Math.sqrt(q.size) * Math.sqrt(Math.max(1, nameTokens.size + descTokens.size) / 2));
      if (score >= minScore) out.push({ skill, score });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
