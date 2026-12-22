import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { ruleIntent } from '../src/intent.js';
import { McpManager } from '../src/mcp.js';
import { MemoryGraph } from '../src/memory.js';
import { Jini } from '../src/orchestrator.js';
import { PermissionBroker } from '../src/permissions.js';
import { AutomationScheduler, describeSchedule, nextRun, parseNatural } from '../src/scheduler.js';
import { originOk, PHONE_METHODS, startServer, type RunningServer } from '../src/server.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';
import { isPrivateUrl } from '../src/tools/builtin.js';
import { TaskQueue, Workforce } from '../src/workforce.js';

const open: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
  vi.useRealTimers();
});

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } as never;
type Step = { text?: string; call?: { name: string; args: object }; hang?: boolean; fail?: string };

/** A model that plays the given steps in order, then repeats the last one. */
function scripted(steps: Step[]): MockLanguageModelV4 {
  let i = 0;
  const next = () => steps[Math.min(i++, steps.length - 1)]!;
  return new MockLanguageModelV4({
    doGenerate: (async (o: { abortSignal?: AbortSignal }) => {
      const s = next();
      if (s.fail) throw new Error(s.fail);
      if (s.hang) await new Promise((_, rej) => o.abortSignal?.addEventListener('abort', () => rej(o.abortSignal!.reason)));
      return {
        content: s.call ? [{ type: 'tool-call', toolCallId: `c${i}`, toolName: s.call.name, input: JSON.stringify(s.call.args) }] : [{ type: 'text', text: s.text ?? '' }],
        finishReason: { unified: s.call ? 'tool-calls' : 'stop', raw: '' },
        usage,
        warnings: []
      };
    }) as never,
    doStream: (async () => ({ stream: simulateReadableStream({ chunks: [] }) })) as never
  });
}

function jini(opts: ConstructorParameters<typeof Jini>[0] = {}): Jini {
  const j = new Jini({ dbPath: ':memory:', env: {}, dataDir: mkdtempSync(join(tmpdir(), 'jini-reg-')), approver: async () => true, ...opts });
  open.push(() => j.close());
  return j;
}

async function serve(j: Jini): Promise<RunningServer> {
  const s = await startServer(j, { port: 0, tunnel: false });
  open.push(() => s.close());
  return s;
}

const connect = (s: RunningServer, o: { origin?: string; token?: boolean } = {}) =>
  new Promise<WebSocket>((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/${o.token === false ? '' : `?token=${s.token}`}`, o.origin ? { origin: o.origin } : {});
    ws.once('open', () => res(ws));
    ws.once('error', rej);
  });

const ask = (ws: WebSocket, method: string, params: object = {}): Promise<{ result?: any; error?: { message: string } }> =>
  new Promise((res) => {
    const id = Math.random();
    const on = (d: Buffer) => {
      const m = JSON.parse(d.toString());
      if (m.id !== id) return;
      ws.off('message', on);
      res(m);
    };
    ws.on('message', on);
    ws.send(JSON.stringify({ id, method, params }));
  });

const event = (ws: WebSocket, type: string): Promise<any> =>
  new Promise((res) => {
    const on = (d: Buffer) => {
      const m = JSON.parse(d.toString());
      if (m.event?.type !== type) return;
      ws.off('message', on);
      res(m.event);
    };
    ws.on('message', on);
  });

describe('server', () => {
  it('survives junk frames from anyone and keeps answering', async () => {
    const s = await serve(jini());
    const bad = await connect(s, { token: false });
    for (const junk of ['null', '5', '"x"', '[]', '{', '{"method":{"a":1}}']) if (bad.readyState === bad.OPEN) bad.send(junk);
    await new Promise((r) => setTimeout(r, 50));
    const ws = await connect(s);
    ws.send('null');
    expect((await ask(ws, 'goals.list')).result).toEqual([]);
    expect((await ask(ws, 'constructor')).error?.message).toMatch(/unknown method/);
    expect((await ask(ws, 'handle', { text: { a: 1 } })).error?.message).toMatch(/text is required/);
  });

  it('refuses web pages from other sites', async () => {
    const s = await serve(jini());
    await expect(connect(s, { origin: 'https://evil.example' })).rejects.toThrow(/401/);
    await expect(connect(s, { origin: 'http://tauri.localhost' })).resolves.toBeDefined();
    expect(originOk('http://127.0.0.1.evil.example')).toBe(false);
    expect(originOk('chrome-extension://abcdef')).toBe(true);
  });

  it('asks a pending question again after a reload, and forgets it once answered', async () => {
    const j = jini();
    const s = await serve(j);
    const a = await connect(s);
    const asked = event(a, 'permission.requested');
    const decision = j.broker.request({ type: 'thing.delete', description: 'delete a thing', params: {} });
    const { request } = await asked;
    a.close();
    const again = new WebSocket(`ws://127.0.0.1:${s.port}/?token=${s.token}`);
    expect((await event(again, 'permission.requested')).request.id).toBe(request.id);
    expect((await ask(again, 'permission.respond', { requestId: request.id, approved: true })).result).toBe(true);
    expect((await decision).approved).toBe(true);
    expect((await ask(again, 'permission.respond', { requestId: request.id, approved: true })).result).toBe(false);
  });

  it('keeps anything that changes what runs on the PC away from phones', () => {
    for (const m of ['mcp.add', 'plugins.install', 'permissions.setRule', 'capabilities.install', 'desktop.act', 'freefall.set', 'browser.run', 'extensions.generate', 'pairing.start', 'agent.engine.set']) expect(PHONE_METHODS.has(m), m).toBe(false);
    for (const m of ['handle', 'goals.list', 'employees.list', 'automations.list', 'audit.list', 'mindmap', 'provider.get', 'provider.set']) expect(PHONE_METHODS.has(m), m).toBe(true);
  });
});

describe('turns', () => {
  it('can be stopped, and says so in the chat', async () => {
    const j = jini({ model: scripted([{ hang: true }]) });
    const s = j.currentSession();
    const run = j.handle('do something slow');
    await vi.waitFor(() => expect(j.activeTurns()).toHaveLength(1));
    expect(j.cancelTurn(s.id)).toBe(true);
    expect((await run).reply).toBe('Stopped.');
    expect(j.activeTurns()).toEqual([]);
    expect(j.sessions.messages(s.id)).toHaveLength(2);
  });

  it('answers messages in one chat in order', async () => {
    const j = jini({ model: scripted([{ text: 'first' }, { text: 'second' }]) });
    const s = j.currentSession();
    await Promise.all([j.handle('one'), j.handle('two')]);
    expect(j.sessions.messages(s.id).map((m) => (m.parts.at(-1) as { text: string }).text)).toEqual(['one', 'first', 'two', 'second']);
  });

  it('files the to-do list under the chat that wrote it, not the one on screen', async () => {
    const j = jini({ model: scripted([{ call: { name: 'todo_write', args: { todos: [{ text: 'pack', status: 'pending' }] } } }, { text: 'ok' }]) });
    const a = j.currentSession();
    const run = j.handle('plan my trip', { sessionId: a.id });
    const b = j.newSession();
    await run;
    expect(j.todos(a.id)).toHaveLength(1);
    expect(j.todos(b.id)).toEqual([]);
  });

  it('still tells you what it did when the model fails afterwards', async () => {
    const j = jini({ model: scripted([{ call: { name: 'create_agent', args: { name: 'Scout', role: 'Find things' } } }, { fail: 'bad request' }]) });
    const r = await j.handle('make an agent called Scout');
    expect(j.workforce.list()).toHaveLength(1);
    expect(r.reply).toMatch(/Created agent Scout/);
    expect(r.reply).toMatch(/did happen/);
  });

  it('does not call an empty reply a success', async () => {
    const r = await jini({ model: scripted([{ text: '' }]) }).handle('hello');
    expect(r.reply).toMatch(/empty reply/);
    expect(r.goal.status).toBe('failed');
  });

  it('does not list small talk as a task, with or without a model', async () => {
    const a = jini({ model: scripted([{ text: 'Hi.' }]) });
    await a.handle('hello');
    expect(a.listGoals()).toEqual([]);
    const b = jini();
    await b.handle('hello');
    expect(b.listGoals()).toEqual([]);
  });

  it('survives its chat being deleted mid-reply', async () => {
    const j = jini({ model: scripted([{ hang: true }]) });
    const s = j.currentSession();
    const run = j.handle('slow');
    await vi.waitFor(() => expect(j.activeTurns()).toHaveLength(1));
    expect(j.deleteSession(s.id)).toBe(true);
    await expect(run).resolves.toMatchObject({ sessionId: s.id });
  });

  it('closes work that a crash cut off', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jini-crash-'));
    const store = new Store(join(dir, 'j.db'));
    const chats = new SessionStore(store.db);
    const s = chats.create();
    chats.append(s.id, 'user', [{ type: 'text', text: 'book it' }]);
    store.saveGoal({ id: 'g', objective: 'x', requirements: [], entities: [], decisions: [], assumptions: [], plan: [{ id: 's', title: 't', action: { type: 't', description: '', params: {} }, risk: 'automatic', status: 'running', dependsOn: [] }], activeWorkers: ['t'], completed: [], openQuestions: [], progress: 0, status: 'active', createdAt: 1, updatedAt: 1 });
    store.close();
    const j = jini({ dbPath: join(dir, 'j.db') });
    expect(j.getGoal('g')).toMatchObject({ status: 'cancelled', plan: [{ status: 'cancelled' }] });
    expect(j.sessions.messages(s.id).at(-1)!.role).toBe('assistant');
  });

  it('keeps the rest of the chat when one message is enormous', () => {
    const chats = new SessionStore(new Store(':memory:').db);
    const s = chats.create();
    chats.append(s.id, 'user', [{ type: 'text', text: 'my name is Asha' }]);
    chats.append(s.id, 'user', [{ type: 'text', text: 'x'.repeat(90000) }]);
    const h = chats.history(s.id);
    expect(h[0]!.content).toBe('my name is Asha');
    expect(h[1]!.content).toMatch(/characters left out/);
  });
});

describe('plugins and MCP', () => {
  const plugin = (manifest: object, files: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'jini-plug-'));
    mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
    writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest));
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(join(dir, f, '..'), { recursive: true });
      writeFileSync(join(dir, f), body);
    }
    return dir;
  };

  it('cannot be tricked into deleting the data folder', async () => {
    const j = jini();
    writeFileSync(join(j.dataDir, 'keep.txt'), 'mine');
    for (const name of ['..', '.', '../..', '']) await j.plugins.install(plugin({ name })).catch(() => undefined);
    expect(existsSync(join(j.dataDir, 'keep.txt'))).toBe(true);
    expect(existsSync(join(j.dataDir, 'plugins'))).toBe(true);
  });

  it('starts even when a plugin is malformed', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'jini-bad-'));
    mkdirSync(join(dataDir, 'plugins', 'bad', 'hooks'), { recursive: true });
    mkdirSync(join(dataDir, 'plugins', 'bad', 'commands'), { recursive: true });
    writeFileSync(join(dataDir, 'plugins', 'bad', 'hooks', 'hooks.json'), '{"hooks":{"PreToolUse":[{"matcher":"*"},null]}}');
    expect(jini({ dataDir }).plugins.list().map((p) => p.name)).toEqual(['bad']);
  });

  it.skipIf(process.platform === 'win32')('stops a hook that hangs, and copes with one that ignores its input', async () => {
    const j = jini();
    const hook = (command: string, timeout?: number) => JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command, timeout }] }] } });
    await j.plugins.install(plugin({ name: 'slow' }, { 'hooks/hooks.json': hook('sleep 20; true', 0.3) }));
    const t = Date.now();
    await j.plugins.runHooks('UserPromptSubmit', { prompt: 'x' });
    expect(Date.now() - t).toBeLessThan(3000);
    await j.plugins.install(plugin({ name: 'slow' }, { 'hooks/hooks.json': hook('exit 0') }));
    await expect(j.plugins.runHooks('UserPromptSubmit', { prompt: 'x'.repeat(3_000_000) })).resolves.toMatchObject({ blocked: false });
  });

  it('starts one process however many callers want the server', async () => {
    const m = new McpManager();
    const fixture = join(import.meta.dirname, 'fixtures', 'mcp-server.mjs');
    m.add({ id: 'x', transport: 'stdio', command: process.execPath, args: [fixture], authorized: ['jini'] });
    const [a, b] = [m.connect('x'), m.connect('x')];
    expect(a).toBe(b);
    await a;
    await m.disconnectAll();
    expect(m.list()[0]!.connected).toBe(false);
  });

  it('leaves a saved server alone when the name is taken', () => {
    const j = jini();
    j.addMcpServer({ id: 'x', transport: 'stdio', command: 'good' });
    expect(() => j.addMcpServer({ id: 'x', transport: 'stdio', command: 'other' })).toThrow(/already exists/);
    expect(j.store.getSetting<{ command: string }[]>('mcp.user')).toMatchObject([{ command: 'good' }]);
  });
});

describe('permissions', () => {
  it('never remembers "always allow" for installs', async () => {
    let asked = 0;
    const b = new PermissionBroker(new Store(':memory:'), async () => (asked++, { approved: true, always: true }));
    await b.request({ type: 'plugin.install', description: 'a', params: {} }, 'user', 'controlled');
    await b.request({ type: 'plugin.install', description: 'b', params: {} }, 'user', 'controlled');
    expect(asked).toBe(2);
    expect(b.rules()).toEqual([]);
  });

  it('does not treat looking up a password question as critical', async () => {
    const j = jini({ launcher: async () => undefined });
    const o = await j.tools.call('open_search', { query: 'how to reset my password' }, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
    expect(o.status).toBe('ok');
    expect(j.store.listAudit().some((a) => a.risk === 'critical')).toBe(false);
  });

  it('sees through disguised private addresses', () => {
    for (const u of ['http://a@127.0.0.1:7801/', 'http://0x7f000001/', 'http://[0:0:0:0:0:0:0:1]/', 'localhost:3000', 'http://192.168.1.1', 'http://printer.local', 'http://[fe80::1]/']) expect(isPrivateUrl(u), u).toBe(true);
    for (const u of ['example.com', 'https://10downing.example', 'https://news.site/a?b=127.0.0.1']) expect(isPrivateUrl(u), u).toBe(false);
  });
});

describe('schedules', () => {
  const mon = new Date(2026, 0, 5, 10, 0).getTime();
  it('reads the phrases people use', () => {
    const at = (h: number, m: number, plus = 0) => ({ kind: 'once', at: new Date(2026, 0, 5 + plus, h, m).getTime() });
    const cases: [string, unknown][] = [
      ['remind me every Friday at 5 to send the report', { kind: 'weekly', days: [5], hour: 17, minute: 0 }],
      ['every monday and thursday at 9am', { kind: 'weekly', days: [1, 4], hour: 9, minute: 0 }],
      ['every weekday at 8:30', { kind: 'weekly', days: [1, 2, 3, 4, 5], hour: 8, minute: 30 }],
      ['every day at noon', { kind: 'daily', hour: 12, minute: 0 }],
      ['every day at midnight', { kind: 'daily', hour: 0, minute: 0 }],
      ['every day at 9pm', { kind: 'daily', hour: 21, minute: 0 }],
      ['tomorrow at 9', at(9, 0, 1)],
      ['remind me at 4pm to call', at(16, 0)],
      ['tonight at 8', at(20, 0)],
      ['in 10 minutes', { kind: 'once', at: mon + 600000 }],
      ['in an hour', { kind: 'once', at: mon + 3600000 }],
      ['every 2 days at 9', null],
      ['daily at 25:00', null],
      ['every blue moon', null]
    ];
    for (const [t, want] of cases) expect(parseNatural(t, mon), t).toEqual(want);
  });

  it('finds the next weekly run and describes it', () => {
    const s = { kind: 'weekly', days: [5], hour: 17, minute: 0 } as const;
    expect(new Date(nextRun({ schedule: { ...s, days: [5] } }, mon)).toString()).toBe(new Date(2026, 0, 9, 17, 0).toString());
    expect(describeSchedule({ ...s, days: [5] })).toBe('every Friday at 17:00');
    expect(describeSchedule({ kind: 'interval', ms: 5400000 })).toBe('every 90 minutes');
  });

  it('rejects a bad shape instead of firing non-stop', () => {
    const s = new AutomationScheduler(new Store(':memory:'), async () => undefined);
    for (const schedule of [{ kind: 'every', minutes: 5 }, { kind: 'daily', hour: 30, minute: 0 }, { kind: 'interval', ms: Number.NaN }, { kind: 'weekly', days: [], hour: 1, minute: 1 }]) expect(() => s.create({ name: 'x', action: { type: 'notify', message: 'x' }, schedule: schedule as never })).toThrow();
  });

  it('fires intervals longer than a timer can hold, and one-off reminders once', async () => {
    vi.useFakeTimers();
    let fired: string[] = [];
    const s = new AutomationScheduler(new Store(':memory:'), async (a) => void fired.push(a.name));
    s.start();
    s.create({ name: 'month', schedule: { kind: 'interval', ms: 30 * 86400000 }, action: { type: 'notify', message: '' } });
    const once = s.create({ name: 'once', schedule: { kind: 'once', at: Date.now() + 60000 }, action: { type: 'notify', message: '' } });
    await vi.advanceTimersByTimeAsync(3600000);
    expect(fired).toEqual(['once']);
    expect(s.get(once.id)!.enabled).toBe(false);
    await vi.advanceTimersByTimeAsync(30 * 86400000);
    expect(fired).toEqual(['once', 'month']);
    s.stop();
  });
});

describe('understanding without a model', () => {
  it('leaves ordinary sentences alone', () => {
    for (const t of [
      'Connect to the server and check the logs',
      'I need to go to the store later',
      'Go to sleep, it is late',
      'Run the tests before I push',
      'Make the employee list sorted by name',
      'Daily standup notes: fixed the login bug'
    ]) expect(ruleIntent(t).intent, t).toBe('chat');
    expect(ruleIntent("What's on my schedule tomorrow?").intent).not.toBe('automation');
    expect(ruleIntent('Summarize my schedule for today').intent).toBe('research');
  });

  it('still acts on real requests', () => {
    expect(ruleIntent('can you open spotify please').intent).toBe('open_app');
    expect(ruleIntent('open github.com')).toMatchObject({ intent: 'browse', entities: { url: 'github.com' } });
    expect(ruleIntent('go to news.ycombinator.com').intent).toBe('browse');
    const r = ruleIntent('Remind me every Friday at 5 to send the report');
    expect(r).toMatchObject({ intent: 'automation', entities: { task: 'send the report' } });
    expect(ruleIntent('remind me tomorrow at 9 to call mum').entities.task).toBe('call mum');
  });
});

describe('memory and agents', () => {
  it('forgets what was meant and nothing else', () => {
    const m = new MemoryGraph(new Store(':memory:').db);
    m.remember('user', 'likes', 'black coffee', 'core');
    m.remember('user', 'lives in', 'Pune', 'core');
    expect(m.forget('user')).toBe(0);
    expect(m.forget('that I like coffee')).toBe(1);
    expect(m.list().map((f) => f.object)).toEqual(['Pune']);
  });

  it('keeps an agent busy until its last job ends, and frees it after a restart', async () => {
    const store = new Store(':memory:');
    const w = new Workforce(store, new TaskQueue({ concurrency: 2 }));
    const e = w.create({ name: 'A', role: 'r' });
    let end!: () => void;
    const slow = w.assign(e.id, { title: 'slow', run: () => new Promise<void>((r) => (end = r)) });
    await w.assign(e.id, { title: 'fast', run: async () => undefined }).promise;
    expect(w.get(e.id)!.status).toBe('busy');
    end();
    await slow.promise;
    expect(w.get(e.id)).toMatchObject({ status: 'idle', stats: { done: 2 } });
    w.update(e.id, { status: 'busy' });
    new Workforce(store);
    expect(store.getEmployee(e.id)!.status).toBe('idle');
  });
});
