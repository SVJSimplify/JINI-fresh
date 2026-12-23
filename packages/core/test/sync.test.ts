import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Coders, readsAsYes } from '../src/coders.js';
import { Jini } from '../src/orchestrator.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));

describe('signed in or not', () => {
  it('takes only a real no for a no', () => {
    expect(readsAsYes('{ "loggedIn": true, "email": "a@b.c" }', 0)).toBe(true);
    expect(readsAsYes('{ "loggedIn": false }', 1)).toBe(false);
    expect(readsAsYes('Logged in using ChatGPT', 0)).toBe(true);
    expect(readsAsYes('Not logged in', 1)).toBe(false);
    // Too old to know the question, broken or too slow: that says nothing about the sign-in.
    expect(readsAsYes("error: unknown command 'auth'", 1)).toBeUndefined();
    expect(readsAsYes('Segmentation fault', 139)).toBeUndefined();
    expect(readsAsYes('', null)).toBeUndefined();
  });

  it('notices a sign-in and a sign-out by itself, and never opens the sign-in file', async () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    const bin = join(home, 'bin');
    mkdirSync(bin);
    mkdirSync(join(home, '.claude'));
    const file = join(home, '.claude', '.credentials.json');
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ -f "${file}" ]; then echo '{"loggedIn": true}'; else echo '{"loggedIn": false}'; exit 1; fi\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    let signed: Record<string, boolean> = {};
    const c = new Coders({ dataDir: home, runs: { of: () => [], running: () => [] } as never, broker: {} as never, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` }, platform: 'linux', getSigned: () => signed, setSigned: (v) => void (signed = v as never) });
    await c.refreshSignIns();
    expect(signed.claude).toBe(false);
    const before = c.trace();
    writeFileSync(file, '{"not":"read"}');
    expect(c.trace()).not.toBe(before);
    await c.refreshSignIns();
    expect(signed.claude).toBe(true);
    // An old version that cannot be asked: the file counts, and without one nothing is claimed.
    writeFileSync(join(bin, 'claude'), "#!/bin/sh\necho \"error: unknown command 'auth'\"; exit 1\n");
    signed = {};
    await c.refreshSignIns();
    expect(signed.claude).toBe(true);
    rmSync(file);
    signed = {};
    await c.refreshSignIns();
    expect(signed.claude).toBeUndefined();
  });
});

describe('everything that is kept says when it changed', () => {
  const start = () => {
    const j = new Jini({ dbPath: ':memory:', env: {}, dataDir: mkdtempSync(join(tmpdir(), 'jini-')) } as never);
    open.push(j);
    const topics = new Set<string>();
    j.onEvent((e) => e.type === 'changed' && e.topics.forEach((t) => topics.add(t)));
    return { j, topics };
  };

  it.each<[string, (j: Jini) => unknown]>([
    ['agents', (j) => j.workforce.create({ name: 'Scout', role: 'research' })],
    ['schedule', (j) => j.scheduler.create({ name: 'Water', schedule: { kind: 'interval', ms: 3600000 }, action: { type: 'notify', message: 'drink' } } as never)],
    ['memory', (j) => j.memory.remember('user', 'sister', 'Meera')],
    ['settings', (j) => j.store.setSetting('x', 1)],
    ['chats', (j) => j.newSession()],
    ['activity', (j) => j.broker.audit('jini', 'x', 'automatic', 'executed', 'y')]
  ])('%s', async (topic, act) => {
    const { j, topics } = start();
    await wait(400);
    topics.clear();
    act(j);
    await wait(450);
    expect([...topics]).toContain(topic);
  });

  it('memory follows agents and reminders without being asked, and then rests', async () => {
    const { j, topics } = start();
    j.workforce.create({ name: 'Scout', role: 'research' });
    await wait(700);
    expect(j.fabric.search('Scout').map((t) => t.kind)).toContain('agent');
    await wait(400);
    topics.clear();
    await wait(900);
    expect([...topics]).toEqual([]);
  });
});

it('never gets in the way of a save, whichever way the save handles conflicts', () => {
  const j = new Jini({ dbPath: ':memory:', env: {} } as never);
  open.push(j);
  const db = j.store.db;
  for (let i = 0; i < 3; i++) {
    j.store.setSetting('same', i);
    db.prepare("INSERT OR ABORT INTO settings (key, data, updated) VALUES (?, '1', 1)").run(`k${i}`);
    db.prepare("INSERT OR REPLACE INTO settings (key, data, updated) VALUES ('r', '1', 1)").run();
    db.prepare("INSERT INTO settings (key, data, updated) VALUES ('u', '1', 1) ON CONFLICT(key) DO UPDATE SET data = '2'").run();
  }
  expect(j.store.getSetting('same')).toBe(2);
});
