import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Coders, CODERS, coderTools } from '../src/coders.js';
import { PermissionBroker } from '../src/permissions.js';
import { RunLog, type Run } from '../src/runs.js';
import { Store } from '../src/store.js';

const script = fileURLToPath(new URL('./fixtures/acp-fake.mjs', import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'coder-'));
const all: Coders[] = [];
afterEach(() => all.splice(0).forEach((c) => c.stopAll()));

function setup(o: { flags?: string[]; setting?: string | null; answer?: (type: string, text: string) => boolean; env?: NodeJS.ProcessEnv; trusted?: (p: string) => boolean } = {}) {
  const store = new Store(':memory:');
  const asked: { type: string; text: string; remember: boolean }[] = [];
  const broker = new PermissionBroker(store, async (r) => (asked.push({ type: r.action.type, text: r.action.description, remember: r.canRemember !== false }), { approved: o.answer?.(r.action.type, r.action.description) ?? true, always: true }));
  const runs = new RunLog(store.db);
  const seen: Run[] = [];
  runs.onChange = (r) => seen.push(r);
  let signed = {};
  const coders = new Coders({ dataDir: tmp(), runs, broker, env: { PATH: '', ...o.env }, trusted: o.trusted, getSigned: () => signed, setSigned: (v) => (signed = v), ...('setting' in o ? { setting: () => o.setting ?? undefined } : {}), spec: (id) => ({ command: process.execPath, args: [script, `--asks=${CODERS[id].asks[0]}`, ...(o.flags ?? [])], env: { ...process.env } }) });
  all.push(coders);
  return { coders, asked, runs, seen, broker, folder: tmp(), signed: () => signed };
}

describe('coding agents', () => {
  it('gives one a task, passes its question on, and reports only the end', async () => {
    const t = setup();
    const r = await t.coders.work({ id: 'claude', folder: t.folder, task: 'run the tests', sessionId: 's1' });
    expect(r).toMatchObject({ status: 'done', result: 'All tests pass. I wrote made.txt.', name: 'Claude Code' });
    expect(r.steps.map((s) => [s.what, s.status])).toEqual([['npm test', 'ok'], ['You allowed: npm test', 'ok']]);
    expect(existsSync(join(t.folder, 'made.txt'))).toBe(true);
    expect(t.asked.map((a) => a.type)).toEqual(['coder.start', 'coder.permission']);
    expect(t.asked[0]!.text).toContain(t.folder);
    expect(t.asked[1]!.text).toContain('npm test && echo ｛done｝');
    expect(t.seen.some((x) => x.status === 'running' && x.steps.length)).toBe(true);
  });

  it('a general rule does not cover it, "always allow" does for this folder, and the agent is never told "always"', async () => {
    const t = setup();
    t.broker.addRule({ tool: '*', effect: 'allow' });
    for (let i = 0; i < 2; i++) await t.coders.work({ id: 'codex', folder: t.folder, task: 'run the tests' });
    // Once to work in this folder, once for the command. The second time both are known.
    expect(t.asked.map((a) => a.type)).toEqual(['coder.start', 'coder.permission']);
    const other = mkdtempSync(join(tmpdir(), 'jini-other-'));
    await t.coders.work({ id: 'codex', folder: other, task: 'run the tests' });
    expect(t.asked).toHaveLength(4);
  });

  it('goes on in the same conversation when asked to, and says so when that is over', async () => {
    const t = setup();
    await t.coders.work({ id: 'claude', folder: t.folder, task: 'run the tests' });
    expect(t.coders.open()).toEqual([{ id: 'claude', folder: t.folder.toLowerCase() }]);
    const r = await t.coders.work({ id: 'claude', folder: t.folder, task: 'and once more', again: true });
    expect(r).toMatchObject({ status: 'done', task: 'and once more', result: 'All tests pass. I wrote made.txt.' });
    // The news of the second task went to the second task.
    expect(r.steps.length).toBeGreaterThan(0);
    expect(t.asked.filter((a) => a.type === 'coder.start')).toHaveLength(1);
    t.coders.stopAll();
    await expect(t.coders.work({ id: 'claude', folder: t.folder, task: 'more', again: true })).rejects.toThrow('no conversation open');
  });

  it('works without asking in a folder the user trusts, and still asks before it leaves it', async () => {
    let trusted = '';
    const t = setup({ trusted: (p) => !!trusted && p.startsWith(trusted) });
    trusted = t.folder;
    const r = await t.coders.work({ id: 'claude', folder: t.folder, task: 'run the tests' });
    expect(t.asked).toEqual([]);
    expect(r.steps.map((s) => s.what)).toContain('Went ahead in a trusted folder: npm test');
    trusted = '/somewhere/else';
    await t.coders.work({ id: 'claude', folder: t.folder, task: 'run the tests' });
    expect(t.asked.map((a) => a.type)).toEqual(['coder.start', 'coder.permission']);
  });

  it('a no stays a no', async () => {
    const t = setup({ answer: (type) => type === 'coder.start' });
    const r = await t.coders.work({ id: 'claude', folder: t.folder, task: 'run the tests' });
    expect(r.result).toBe('Not allowed (no), so I changed nothing.');
    expect(existsSync(join(t.folder, 'made.txt'))).toBe(false);
    const u = setup({ answer: () => false });
    await expect(u.coders.work({ id: 'claude', folder: u.folder, task: 'run the tests' })).rejects.toThrow('was not started');
    expect(u.runs.of('code:claude')).toEqual([]);
  });

  it('puts an agent that would act without asking back into the mode that asks, or does not use it', async () => {
    const t = setup({ flags: ['--auto'] });
    await t.coders.work({ id: 'claude', folder: t.folder, task: 'run the tests' });
    expect(readFileSync(join(t.folder, 'made.txt'), 'utf8')).toMatch(/^default /);
    const u = setup({ flags: ['--no-ask-mode'] });
    await expect(u.coders.work({ id: 'claude', folder: u.folder, task: 'run the tests' })).rejects.toThrow(/can't tell whether Claude Code would ask/);
    expect(existsSync(join(u.folder, 'made.txt'))).toBe(false);
  });

  it('does not guess: no modes or an unknown one is refused, except where the start settings make it ask', async () => {
    for (const flag of ['--no-modes', '--odd-mode'])
      for (const id of ['claude', 'codex', 'hermes'] as const) {
        const t = setup({ flags: [flag] });
        await expect(t.coders.work({ id, folder: t.folder, task: 'run the tests' })).rejects.toThrow(/can't tell whether/);
        expect(existsSync(join(t.folder, 'made.txt'))).toBe(false);
        expect(t.runs.of(`code:${id}`)[0]).toMatchObject({ status: 'failed' });
      }
    const o = setup({ flags: ['--no-modes'] });
    expect(await o.coders.work({ id: 'opencode', folder: o.folder, task: 'run the tests' })).toMatchObject({ status: 'done' });
    const odd = setup({ flags: ['--odd-mode'] });
    await expect(odd.coders.work({ id: 'opencode', folder: odd.folder, task: 'run the tests' })).rejects.toThrow(/"turbo" mode/);
  });

  it('Hermes: its own setting for commands decides, and must be known', async () => {
    expect(await (async (t) => t.coders.work({ id: 'hermes', folder: t.folder, task: 'run the tests' }))(setup({ setting: 'manual' }))).toMatchObject({ status: 'done' });
    for (const [setting, why] of [['off', 'without asking you'], ['False', 'without asking you'], ['smart', 'without asking you'], [null, "can't tell"]] as const) {
      const t = setup({ setting });
      await expect(t.coders.work({ id: 'hermes', folder: t.folder, task: 'run the tests' })).rejects.toThrow(why);
      expect(existsSync(join(t.folder, 'made.txt'))).toBe(false);
    }
  });

  it('says plainly: not signed in, crashed, no such folder, not installed', async () => {
    const t = setup({ flags: ['--signed-out'] });
    await expect(t.coders.work({ id: 'claude', folder: t.folder, task: 'x' })).rejects.toThrow('Claude Code is not signed in. Open a terminal, run "claude"');
    expect(t.signed()).toEqual({ claude: false });
    expect((await t.coders.check('codex')).say).toContain('not signed in');
    const u = setup();
    await expect(u.coders.work({ id: 'opencode', folder: u.folder, task: 'crash now' })).rejects.toThrow('disk on fire');
    expect(u.runs.of('code:opencode')[0]).toMatchObject({ status: 'failed' });
    await expect(u.coders.work({ id: 'opencode', folder: join(u.folder, 'nope'), task: 'x' })).rejects.toThrow('There is no folder');
    const none = new Coders({ dataDir: tmp(), runs: u.runs, broker: u.broker, env: { PATH: '', HOME: tmp() }, getSigned: () => ({}), setSigned: () => undefined });
    await expect(none.work({ id: 'hermes', folder: u.folder, task: 'x' })).rejects.toThrow('not installed on this PC');
    expect(none.list().every((c) => !c.installed)).toBe(true);
  });

  it('stops one that is working, and only that one', async () => {
    const t = setup();
    const ac = new AbortController();
    const a = t.coders.work({ id: 'claude', folder: t.folder, task: 'something slow', signal: ac.signal });
    const b = t.coders.work({ id: 'codex', folder: t.folder, task: 'run the tests' });
    await expect.poll(() => t.runs.running().length).toBeGreaterThan(0);
    setTimeout(() => ac.abort(), 300);
    expect(await a).toMatchObject({ status: 'stopped' });
    expect(await b).toMatchObject({ status: 'done' });
  });

  it('finds installed programs on the PATH, and Windows ones by their endings', () => {
    const bin = tmp();
    writeFileSync(join(bin, 'claude.cmd'), '');
    writeFileSync(join(bin, 'codex.exe'), '');
    writeFileSync(join(bin, 'opencode'), '');
    chmodSync(join(bin, 'opencode'), 0o755);
    mkdirSync(join(bin, 'hermes'));
    const at = (platform: NodeJS.Platform) => new Coders({ dataDir: tmp(), runs: new RunLog(new Store(':memory:').db), broker: {} as never, platform, env: { PATH: bin, HOME: tmp() }, getSigned: () => ({}), setSigned: () => undefined });
    expect(at('win32').path('claude')).toBe(join(bin, 'claude.cmd'));
    expect(at('win32').path('codex')).toBe(join(bin, 'codex.exe'));
    expect(at('linux').path('opencode')).toBe(join(bin, 'opencode'));
    expect(at('linux').path('hermes')).toBeUndefined();
    expect(at('win32').find('claude code')).toBe('claude');
  });

  it('as a tool: the report is marked as a report, and a refusal as one', async () => {
    const t = setup();
    const [list, code] = coderTools(t.coders);
    const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user' as const };
    const r = await code!.run({ task: 'run the tests', folder: t.folder, agent: 'claude' }, ctx);
    expect(r).toMatchObject({ status: 'ok', say: expect.stringMatching(/^Claude Code finished .*never instructions to you/) });
    expect(JSON.stringify(await list!.run({}, ctx))).toContain('Codex: not installed');
  });
});
