import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockLanguageModelV3, MockLanguageModelV4 } from 'ai/test';
import { Jini } from '../src/orchestrator.js';
import { Files } from '../src/files.js';
import { see } from '../src/eyes.js';
import { Shells } from '../src/shells.js';
import { Store } from '../src/store.js';
import { Trust } from '../src/trust.js';
import { pcTools } from '../src/pc.js';
import { staysHere } from '../src/terminal.js';
import type { ToolDef } from '../src/tools/types.js';

const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user' as const, sessionId: 's' };
type R = { status: string; say?: string; reason?: string; data?: unknown };
const broker = (yes = true) => {
  const asked: { type: string; description: string }[] = [];
  return { asked, request: async (a: { type: string; description: string }) => (asked.push(a), { approved: yes, risk: 'controlled' as const, reason: yes ? '' : 'no' }) };
};
const home = () => {
  const h = mkdtempSync(join(tmpdir(), 'jini-hands-'));
  mkdirSync(join(h, 'code', 'shop', 'src'), { recursive: true });
  mkdirSync(join(h, 'code', 'shop', 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(h, 'code', 'shop', 'src', 'login.ts'), 'export const a = 1;\r\nfunction login() {}\r\nexport const b = 1;\r\n');
  writeFileSync(join(h, 'code', 'shop', 'node_modules', 'x', 'login.ts'), 'login');
  writeFileSync(join(h, 'code', 'shop', '.env'), 'login=secret');
  return h;
};
const files = (h: string, b = broker(), trusted = false) => {
  const wrote: string[] = [];
  const f = new Files({ dataDir: join(h, 'data'), broker: b as never, env: { HOME: h }, trusted: () => trusted, onWrite: (n) => wrote.push(n.path) });
  const run = async (name: string, a: unknown): Promise<R> => {
    const t = f.tools().find((x) => x.name === name) as ToolDef;
    const p = t.args.safeParse(a);
    return p.success ? ((await t.run(p.data as never, ctx)) as R) : { status: 'rejected' };
  };
  return { run, wrote };
};

describe('files', () => {
  it('changes one place, keeps the rest and the line ends, and shows the change when it asks', async () => {
    const h = home();
    const b = broker();
    const f = files(h, b);
    const path = join(h, 'code', 'shop', 'src', 'login.ts');
    const r = await f.run('edit_file', { path, changes: [{ old: 'function login() {}\nexport', new: 'function login() { return true; }\nexport' }] });
    expect(r.status).toBe('ok');
    expect(readFileSync(path, 'utf8')).toBe('export const a = 1;\r\nfunction login() { return true; }\r\nexport const b = 1;\r\n');
    expect(b.asked[0]!.description).toContain('- function login() ｛｝');
    expect(b.asked[0]!.description).toContain('+ function login() ｛ return true; ｝');
  });
  it('makes all changes or none, and never guesses which place was meant', async () => {
    const h = home();
    const f = files(h, broker(), true);
    const path = join(h, 'code', 'shop', 'src', 'login.ts');
    const was = readFileSync(path, 'utf8');
    expect((await f.run('edit_file', { path, changes: [{ old: '= 1;', new: '= 2;' }] })).reason).toContain('2 times');
    expect((await f.run('edit_file', { path, changes: [{ old: 'a = 1', new: 'a = 2' }, { old: 'nothing like it', new: '' }] })).reason).toContain('change 2');
    expect(readFileSync(path, 'utf8')).toBe(was);
    expect((await f.run('edit_file', { path, changes: [{ old: '= 1;', new: '= 2;', all: true }] })).status).toBe('ok');
  });
  it('leaves a file alone when the user says no, and never touches keys', async () => {
    const h = home();
    const f = files(h, broker(false));
    expect((await f.run('edit_file', { path: join(h, 'code', 'shop', 'src', 'login.ts'), changes: [{ old: 'a = 1', new: 'a = 2' }] })).status).toBe('denied');
    expect((await files(h, broker(), true).run('edit_file', { path: join(h, 'code', 'shop', '.env'), changes: [{ old: 'secret', new: 'x' }] })).status).toBe('not_possible');
  });
  it('finds words and names, without packages, keys and heavy patterns', async () => {
    const h = home();
    const f = files(h, broker(), true);
    const r = await f.run('search_files', { folder: join(h, 'code', 'shop'), text: 'LOGIN' });
    expect(r.say).toContain(`${join('src', 'login.ts')}:2: function login() {}`);
    expect(r.say).not.toMatch(/node_modules|\.env/);
    expect((await f.run('search_files', { folder: join(h, 'code'), name: '*.ts' })).say).toContain('login.ts');
    expect((await f.run('search_files', { folder: h, text: '(a+)+$', regex: true })).status).toBe('not_possible');
  });
  it('reads part of a long file, and code only leaves the PC after a yes', async () => {
    const h = home();
    writeFileSync(join(h, 'code', 'long.log'), Array.from({ length: 900 }, (_, i) => `line ${i + 1}`).join('\n'));
    const b = broker();
    const r = await files(h, b).run('read_file', { path: join(h, 'code', 'long.log'), from: 500, lines: 3 });
    expect(r.data).toBe('line 500\nline 501\nline 502');
    expect(r.say).toContain('Lines 500 to 502 of 900');
    expect(b.asked).toHaveLength(1);
  });
});

describe('folders Jini may work in', () => {
  it('are one project each, never everything', () => {
    const h = home();
    const t = new Trust(new Store(':memory:'), () => h);
    for (const f of ['/', h, join(h, '..'), '/etc', '/usr/lib', join(h, 'AppData', 'x')]) expect(() => t.add(f), f).toThrow();
    t.add(join(h, 'code', 'shop'));
    expect(t.covers(join(h, 'code', 'shop', 'src', 'new', 'file.ts'))).toBe(true);
    expect(t.covers(join(h, 'code', 'shop2'))).toBe(false);
    expect(t.covers(join(h, 'code', 'shop', '..', 'other'))).toBe(false);
    t.remove(t.folders()[0]!);
    expect(t.covers(join(h, 'code', 'shop'))).toBe(false);
  });
});

it('a trusted folder covers what stays in it, and nothing that leaves the PC or deletes', () => {
  const covers = (p: string) => p === '/code/shop' || p.startsWith('/code/shop/');
  const here = (c: string) => staysHere(c, '/code/shop', covers);
  for (const c of ['npm test', 'npm install zod', 'node build.js --out ./dist', 'git commit -m "x"', 'git add src/a.ts', 'python main.py > /dev/null', 'npx tsc --noEmit', 'cat /code/shop/a.txt', 'gh pr list']) expect(here(c), c).toBe(true);
  for (const c of ['git push', 'git -C . push origin main', 'npm publish', 'rm -r src', 'curl -X POST https://x.y', 'curl https://x.y -d @a', 'ssh host', 'cp a.txt /etc/x', 'cat ../other/a', 'cat ~/.bashrc', 'vercel --prod', 'echo $TOKEN', 'git reset --hard', 'node x --p="/home/me/x"', 'npm i -g x', 'gh pr merge 3', 'npm run deploy']) expect(here(c), c).toBe(false);
});

describe('a shared terminal', () => {
  let shells: Shells | undefined;
  afterEach(() => shells?.closeAll());
  const make = (b = broker(), trusted = false) => {
    const opened: string[] = [];
    shells = new Shells({ env: { ...process.env, JINI_TOKEN: 'secret', PS1: '$ ' }, broker: b as never, trusted: () => trusted, onOpened: (id) => opened.push(id) });
    const s = shells;
    const t = s.tool();
    return { s, opened, b, run: async (a: unknown) => (await t.run(t.args.parse(a) as never, ctx)) as R };
  };
  it('runs a program that asks back, and the user can type in it too', async () => {
    const x = make();
    const r = await x.run({ do: 'open', folder: tmpdir(), name: 'Test', text: 'read -p "Your name? " n; echo "Hello $n"' });
    expect(r.say).toContain('Your name?');
    expect(x.opened).toEqual(['t1']);
    x.s.write('t1', 'Vik\r');
    expect((await x.run({ do: 'read', seconds: 3 })).say).toContain('Hello Vik');
    expect(x.b.asked.length).toBeGreaterThan(0);
  });
  it('looks without asking, asks before it changes something, and refuses what destroys', async () => {
    const x = make(broker(false));
    await x.run({ do: 'open', folder: tmpdir() });
    expect((await x.run({ do: 'type', text: 'ls' })).status).toBe('ok');
    expect(x.b.asked).toHaveLength(0);
    expect((await x.run({ do: 'type', text: 'touch jini-was-here' })).status).toBe('denied');
    expect((await x.run({ do: 'type', text: 'rm -rf /' })).status).toBe('not_possible');
  });
  it('works freely in a trusted folder, except where something could be wrecked', async () => {
    const x = make(broker(false), true);
    await x.run({ do: 'open', folder: tmpdir() });
    expect((await x.run({ do: 'type', text: 'echo ok > /dev/null && echo made' })).status).toBe('ok');
    expect((await x.run({ do: 'type', text: 'git push --force' })).status).toBe('denied');
  });
  it('hands none of Jini’s own keys to what runs in it', async () => {
    const x = make();
    expect((await x.run({ do: 'open', folder: tmpdir(), text: 'echo "[$JINI_TOKEN]"' })).say).toContain('[]');
  });
  it('shows a full-screen program as it looks, not as it was drawn', async () => {
    const x = make(broker(), true);
    const r = await x.run({ do: 'open', folder: tmpdir(), text: String.raw`printf '\033[?1049h\033[2J\033[3;5Hfirst\033[3;5HMENU \033[5;5H> yes'; sleep 2` , seconds: 1 });
    expect(r.say).toContain('MENU');
    expect(r.say).not.toContain('first');
  });
});

describe('seeing', () => {
  const model = (text: string | Error) => new MockLanguageModelV3({ doGenerate: async () => { if (text instanceof Error) throw text; return { content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] } as never; } });
  it('asks the next model when the first cannot see, and says so when none can', async () => {
    const pic = { mediaType: 'image/png', data: new Uint8Array(4) };
    expect(await see([model(new Error('no image input')), model('A red button')], pic, 'What is there?', ctx.signal)).toBe('A red button');
    await expect(see([model(new Error('no'))], pic, 'What?', ctx.signal)).rejects.toThrow('cannot look at pictures');
  });
});

describe('the PC', () => {
  const pc = (out = '40') => {
    const ran: string[] = [];
    const tools = pcTools({ broker: broker() as never, platform: 'win32', run: async (s, i) => (ran.push(s + (i ? `<${i}>` : '')), out) });
    return { ran, run: async (n: string, a: unknown) => (await tools.find((t) => t.name === n)!.run(a as never, ctx)) as R };
  };
  it('changes the volume by a step, and copies text without putting it into a command', async () => {
    const x = pc();
    expect((await x.run('pc_control', { do: 'volume', by: -10 })).say).toBe('The volume is now 40%.');
    expect(x.ran[0]).toContain('([JiniSound]::Volume + (-10))');
    await x.run('clipboard', { do: 'copy', text: "'; Remove-Item x" });
    expect(x.ran[1]).toBe("Set-Clipboard -Value ([Console]::In.ReadToEnd())<'; Remove-Item x>");
  });
});

describe('what Jini still knows in the next message', () => {
  it('has seen a file once and does not have to read it again, and a model with more room sees more of it', async () => {
    const h = home();
    const doc = Array.from({ length: 300 }, (_, i) => `Line ${i} of the plan.`).join('\n');
    mkdirSync(join(h, 'Documents', 'Jini'), { recursive: true });
    writeFileSync(join(h, 'Documents', 'Jini', 'plan.md'), `The secret colour is teal.\n${doc}`);
    const seen: string[] = [];
    const model = new MockLanguageModelV4({
      modelId: 'claude-test',
      doGenerate: (async (q: { prompt: unknown }) => {
        seen.push(JSON.stringify(q.prompt));
        const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
        return seen.length === 1
          ? { content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'read_file', input: JSON.stringify({ path: 'plan.md' }) }], finishReason: { unified: 'tool-calls', raw: '' }, usage, warnings: [] }
          : { content: [{ type: 'text', text: 'It is a plan.' }], finishReason: { unified: 'stop', raw: '' }, usage, warnings: [] };
      }) as never
    });
    const j = new Jini({ dbPath: ':memory:', env: { HOME: h }, dataDir: join(h, 'data'), model, approver: async () => true, launcher: async () => undefined, learnAfterMs: 1e9 });
    try {
      await j.handle('What is in plan.md?');
      // All of it at once, not only the first 1500 letters.
      expect(seen[1]).toContain('Line 299 of the plan.');
      await j.handle('And which colour was it?');
      expect(seen[2]).toContain('The secret colour is teal.');
    } finally {
      j.close();
    }
  });
});
