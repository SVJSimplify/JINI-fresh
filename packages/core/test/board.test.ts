import { chmodSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { commandLine } from '../src/coders.js';
import { LOOK, mannerText, mix, PLAIN, STYLES } from '../src/look.js';
import { Jini } from '../src/orchestrator.js';
import { outside } from '../src/outside.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'board-'));
const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
const fake = fileURLToPath(new URL('./fixtures/acp-fake.mjs', import.meta.url));
const make = (o: { approve?: (type: string, text: string, canRemember?: boolean) => boolean; answer?: () => Promise<string> } = {}) => {
  const home = tmp();
  const model = new MockLanguageModelV4({ doGenerate: (async () => ({ content: [{ type: 'text', text: (await o.answer?.()) ?? 'Three headlines.' }], finishReason: { unified: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] })) as never });
  const j = new Jini({ dbPath: ':memory:', dataDir: join(home, 'data'), env: { HOME: home, PATH: process.env.PATH }, model, launcher: async () => undefined, learnAfterMs: 1e9, approver: async (r) => o.approve?.(r.action.type, r.action.description, r.canRemember) ?? true });
  open.push(j);
  return { j, home };
};
/** An agent of one's own: a real program that speaks the protocol. */
const program = (dir: string, ...flags: string[]) => {
  const p = join(dir, 'myagent');
  writeFileSync(p, `#!/bin/sh\nexec "${process.execPath}" "${fake}" ${flags.join(' ')} "$@"\n`);
  chmodSync(p, 0o755);
  return p;
};

describe('any agent that speaks the protocol', () => {
  it('can be added by name and command, does its work, and is watched and stopped like the others', async () => {
    const asked: [string, boolean | undefined][] = [];
    const { j, home } = make({ approve: (type, text, can) => (asked.push([`${type} ${text}`, can]), true) });
    const c = j.addCoder('My Agent', `"${program(home, '--no-modes')}" --fast`);
    expect(c.args).toEqual(['--fast']);
    expect(j.coders.list().find((x) => x.id === c.id)).toMatchObject({ name: 'My Agent', installed: true, own: true });
    const run = await j.giveWork(`code:${c.id}`, 'something slow', home);
    expect(j.board().working).toMatchObject([{ id: run.id, name: 'My Agent', task: 'something slow', folder: home, byHand: true }]);
    // Nobody checked whether it asks, so the person is told, every time.
    expect(asked[0]![0]).toMatch(/can't tell whether it asks/);
    expect(asked[0]![1]).toBe(false);
    expect(j.stopRun(run.id)).toBe(true);
    await expect.poll(() => j.board().working.length, { timeout: 6000 }).toBe(0);
    expect(j.board().recent[0]).toMatchObject({ id: run.id, status: 'stopped' });
    expect(j.removeCoder(c.id)).toBe(true);
    expect(j.coders.find('My Agent')).toBeUndefined();
  });

  it('is found by the name people use, and a wrong command is not kept', async () => {
    const { j } = make();
    expect(j.coders.find('Gemini')).toBe('gemini');
    expect(j.coders.find('github copilot')).toBe('copilot');
    expect(j.coders.find('claude code')).toBe('claude');
    expect(() => j.addCoder('Ghost', 'no-such-program-here acp')).toThrow(/no program/);
    expect(j.coders.list().some((c) => c.own)).toBe(false);
    expect(commandLine('"C:\\My tools\\x.exe" acp --name "two words"')).toEqual({ command: 'C:\\My tools\\x.exe', args: ['acp', '--name', 'two words'] });
  });

  it('a no before it starts, or no folder, is said at once', async () => {
    const { j, home } = make({ approve: () => false });
    const c = j.addCoder('My Agent', program(home));
    await expect(j.giveWork(`code:${c.id}`, 'run the tests', home)).rejects.toThrow(/was not started/);
    await expect(j.giveWork(`code:${c.id}`, 'run the tests')).rejects.toThrow(/which folder/);
    expect(j.board().working).toEqual([]);
  });
});

describe("the user's own agents", () => {
  it('take work from the page and can be stopped alone', async () => {
    let go!: (s: string) => void;
    const { j } = make({ answer: () => new Promise((r) => (go = r)) });
    const e = j.workforce.create({ name: 'Scout', role: 'finds news' });
    const a = await j.giveWork(e.id, 'three headlines');
    expect(j.board().working).toMatchObject([{ name: 'Scout', byHand: true }]);
    await expect.poll(() => !!go).toBe(true);
    go('Three headlines.');
    await expect.poll(() => j.runs.get(a.id)!.status).toBe('done');
    const b = await j.giveWork(e.id, 'three more');
    expect(j.stopRun(b.id)).toBe(true);
    await expect.poll(() => j.runs.get(b.id)!.status).toBe('stopped');
    await expect(j.giveWork('nobody', 'x')).rejects.toThrow(/gone/);
  });
});

describe('work started outside Jini', () => {
  const now = Date.now();
  const line = (o: object) => `${JSON.stringify(o)}\n`;
  const put = (dir: string, name: string, text: string, age = 1000) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), text);
    utimesSync(join(dir, name), new Date(now - age), new Date(now - age));
  };
  const cc = (over: object, message: object) => line({ cwd: '/code/shop', entrypoint: 'cli', isSidechain: false, ...over, message });
  const said = cc({ type: 'user' }, { role: 'user', content: 'fix the login bug' });
  const edits = cc({ type: 'assistant' }, { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'C:\\code\\shop\\login.ts' } }] });
  const ended = cc({ type: 'assistant' }, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fixed.' }] });

  it('reads Claude Code: the task, the step, and whether it goes on, waits or is done', () => {
    const home = tmp();
    const dir = join(home, '.claude', 'projects', '-code-shop');
    put(dir, 'a.jsonl', `half a li${said}${said}${edits}`);
    put(dir, 'b.jsonl', said + edits, 5 * 60000);
    put(dir, 'c.jsonl', said + edits + ended, 60000);
    put(dir, 'old.jsonl', said, 3 * 3600000);
    put(dir, 'byjini.jsonl', cc({ type: 'user', entrypoint: 'sdk-ts' }, { content: 'x' }));
    expect(outside(home, {}, now).map((o) => [o.id, o.task, o.status, o.now, o.folder])).toEqual([
      ['out:claude:a', 'fix the login bug', 'working', 'Changing a file: login.ts', '/code/shop'],
      ['out:claude:c', 'fix the login bug', 'done', undefined, '/code/shop'],
      ['out:claude:b', 'fix the login bug', 'waiting', 'Changing a file: login.ts', '/code/shop']
    ]);
  });

  it('reads Codex, and survives what it does not know', () => {
    const home = tmp();
    const dir = join(home, '.codex', 'sessions', '2026', '12', '24');
    const e = (payload: object, type = 'event_msg') => line({ timestamp: 't', type, payload });
    put(dir, 'rollout-1.jsonl', e({ id: '1', cwd: 'D:\\shop', originator: 'codex_cli_rs' }, 'session_meta') + e({ type: 'user_message', message: 'add tests' }) + e({ type: 'function_call', name: 'exec_command', arguments: '{}' }, 'response_item'));
    put(dir, 'rollout-2.jsonl', 'not json at all\n{"type":"something new"}\n');
    expect(outside(home, {}, now)).toMatchObject([{ name: 'Codex', task: 'add tests', status: 'working', now: 'Running a command', folder: 'D:\\shop' }]);
    expect(outside(tmp(), {}, now)).toEqual([]);
  });

  it('can be switched off', () => {
    const { j, home } = make();
    put(join(home, '.claude', 'projects', 'p'), 'a.jsonl', said + edits);
    expect(j.board().outside).toHaveLength(1);
    j.store.setSetting('agents.outside', false);
    expect(j.board().outside).toEqual([]);
  });
});

describe('the look', () => {
  it('takes what fits, keeps the rest, and every ready-made style is whole', () => {
    expect(mix({}, {})).toEqual(PLAIN);
    expect(mix({ accent: '#112233' }, { accent: 'red', size: 9, round: 0, junk: 1, ground: [] })).toMatchObject({ accent: '#112233', size: 1, round: 0, ground: PLAIN.ground });
    for (const [name, s] of Object.entries(STYLES)) for (const [k, v] of Object.entries(s)) expect(LOOK.parse({ ...PLAIN, ...s })[k as 'accent'], `${name} ${k}`).toEqual(v);
  });

  it('can be changed by asking, and put back', async () => {
    const { j } = make();
    const r = await j.tools.call('change_look', { style: 'orchid' }, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
    expect(r.status).toBe('ok');
    expect(j.look().accent).toBe(STYLES.orchid!.accent);
    j.putBack();
    expect(j.look().accent).toBe(PLAIN.accent);
  });

  it('how to talk reaches the model as tone, not as a rule about what is allowed', () => {
    expect(mannerText(mix({}, { persona: 'plain' }))).toBe('');
    // The usual manner has an opinion, and knows when wit is out of place.
    expect(mannerText(PLAIN)).toMatch(/quietly witty[\s\S]*When you disagree, say it once[\s\S]*Drop the wit when somebody is upset/);
    expect(mannerText(mix({}, { talk: 'short', manner: 'like a pirate' }))).toMatch(/very short answers[\s\S]*like a pirate[\s\S]*tone only/);
  });
});
