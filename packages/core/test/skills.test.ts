import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SkillRegistry } from '../src/skills.js';

function mk(root: string, dir: string, fm: string, body: string) {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'SKILL.md'), `---\n${fm}\n---\n${body}`);
}

describe('skills', () => {
  const root = mkdtempSync(join(tmpdir(), 'jini-skills-'));
  mk(root, 'pdf-tools', 'name: pdf-tools\ndescription: Extract text and merge PDF documents', '# PDF\nUse pdftotext.');
  mk(root, 'email-triage', 'name: "email-triage"\ndescription: >\n  Sort and prioritize incoming email\n  messages for the inbox', 'Triage body');
  mk(root, 'weather', "name: weather\ndescription: 'Get the forecast for a city'", 'Weather body');
  mkdirSync(join(root, 'not-a-skill'));

  it('loads frontmatter and ignores non-skills', () => {
    const r = new SkillRegistry([root]);
    expect(r.load()).toBe(3);
    expect(r.get('email-triage')!.description).toBe('Sort and prioritize incoming email messages for the inbox');
    expect(r.get('weather')!.description).toBe('Get the forecast for a city');
  });

  it('matches by token overlap and loads body lazily', () => {
    const r = new SkillRegistry([root]);
    r.load();
    expect(r.match('merge these pdf files')[0]!.skill.name).toBe('pdf-tools');
    expect(r.match('prioritize my inbox emails')[0]!.skill.name).toBe('email-triage');
    expect(r.match('quantum chromodynamics')).toEqual([]);
    expect(r.readBody('pdf-tools')).toBe('# PDF\nUse pdftotext.');
  });
});
