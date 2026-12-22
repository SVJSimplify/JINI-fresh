import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopController, type SpawnFn } from '../src/desktop.js';
import { PermissionBroker, type Approver } from '../src/permissions.js';
import { Store } from '../src/store.js';

type Reply = Record<string, unknown> | 'hang' | { raw: string };

interface Harness {
  spawn: ReturnType<typeof vi.fn>;
  payloads: Record<string, unknown>[];
  kills: number;
  fn: SpawnFn;
}

const WINDOWS = [
  { handle: 100, title: 'Untitled - Notepad', process: 'notepad', pid: 11 },
  { handle: 200, title: 'Calculator', process: 'calc', pid: 22 }
];

function harness(handler: (p: Record<string, unknown>) => Reply): Harness {
  const h: Harness = { spawn: vi.fn(), payloads: [], kills: 0, fn: undefined as unknown as SpawnFn };
  h.fn = ((command: string, args: string[]) => {
    h.spawn(command, args);
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; stdin: { on: () => void; end: (s: string) => void }; kill: () => void };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {
      h.kills++;
    };
    child.stdin = {
      on: () => undefined,
      end: (s: string) => {
        const payload = JSON.parse(s) as Record<string, unknown>;
        h.payloads.push(payload);
        const reply = handler(payload);
        if (reply === 'hang') return;
        queueMicrotask(() => {
          child.stdout.emit('data', Buffer.from('raw' in reply ? String(reply.raw) : JSON.stringify(reply)));
          child.emit('close', 0);
        });
      }
    };
    return child as unknown as ChildProcess;
  }) as SpawnFn;
  return h;
}

const ok = (result: unknown) => ({ ok: true, result });

function defaultHandler(p: Record<string, unknown>): Reply {
  switch (p.cmd) {
    case 'windows':
      return ok({ windows: WINDOWS });
    case 'apps':
      return ok({ apps: [{ name: 'Notepad', path: 'C:\\Windows\\notepad.exe' }] });
    case 'launch':
      return ok({ pid: 33, handle: 300, title: 'New', process: 'new' });
    case 'tree':
      return ok({ tree: { controlType: 'Window', name: 'x', automationId: '', bounds: null, isEnabled: true, children: [] } });
    default:
      return ok({ method: 'invoke' });
  }
}

function setup(handler: (p: Record<string, unknown>) => Reply = defaultHandler, approver?: Approver, platform: NodeJS.Platform = 'win32', timeoutMs = 15000) {
  const store = new Store(':memory:');
  const broker = new PermissionBroker(store, approver);
  const h = harness(handler);
  const d = new DesktopController(broker, { spawn: h.fn, platform, scriptPath: 'C:\\x\\uia.ps1', timeoutMs });
  return { d, h, store, broker };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('desktop', () => {
  it('returns unsupported platform error without spawning', async () => {
    const { d, h } = setup(defaultHandler, undefined, 'linux');
    const r = await d.run({ cmd: 'windows' });
    expect(r).toEqual({ ok: false, error: { code: 'UNSUPPORTED_PLATFORM', message: expect.stringContaining('Windows') } });
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('spawns powershell with JSON on stdin and parses apps/windows automatically', async () => {
    const asked: string[] = [];
    const { d, h } = setup(defaultHandler, async (r) => {
      asked.push(r.action.type);
      return true;
    });
    const apps = await d.run({ cmd: 'apps' });
    expect(apps).toEqual({ ok: true, result: [{ name: 'Notepad', path: 'C:\\Windows\\notepad.exe' }] });
    const wins = await d.windows();
    expect(wins).toHaveLength(2);
    const [bin, args] = h.spawn.mock.calls[0] as [string, string[]];
    expect(bin).toBe('powershell.exe');
    expect(args).toEqual(expect.arrayContaining(['-NoProfile', '-NonInteractive', '-File', 'C:\\x\\uia.ps1']));
    expect(h.payloads[0]).toEqual({ cmd: 'apps' });
    expect(asked).toEqual([]);
  });

  it('clamps tree depth to 4 and runs automatically', async () => {
    const { d, h } = setup();
    const r = await d.run({ cmd: 'tree', handle: 100, depth: 9 });
    expect(r.ok).toBe(true);
    expect(h.payloads[0]).toEqual({ cmd: 'tree', handle: 100, depth: 4 });
  });

  it('screenshot is automatic', async () => {
    const { d, h } = setup((p) => (p.cmd === 'screenshot' ? ok({ mime: 'image/png', base64: 'AAA', width: 1, height: 1 }) : defaultHandler(p)));
    const r = await d.run({ cmd: 'screenshot' });
    expect(r).toEqual({ ok: true, result: { mime: 'image/png', base64: 'AAA', width: 1, height: 1 } });
    expect(h.payloads).toEqual([{ cmd: 'screenshot' }]);
  });

  it('denies controlled actions on foreign windows and does not execute them', async () => {
    const asked: { type: string; risk: string }[] = [];
    const { d, h } = setup(defaultHandler, async (r) => {
      asked.push({ type: r.action.type, risk: r.risk });
      return false;
    });
    const r = await d.run({ cmd: 'invoke', handle: 100, name: 'Save' });
    expect(r).toMatchObject({ ok: false, error: { code: 'DENIED' } });
    expect(asked).toEqual([{ type: 'desktop.invoke', risk: 'controlled' }]);
    expect(h.payloads.map((p) => p.cmd)).toEqual(['windows']);
  });

  it('executes controlled actions once approved', async () => {
    const { d, h } = setup(defaultHandler, async () => true);
    const r = await d.run({ cmd: 'setText', handle: 100, automationId: 'Edit1', text: 'hello' });
    expect(r).toEqual({ ok: true, result: { method: 'invoke' } });
    expect(h.payloads[1]).toEqual({ cmd: 'setText', handle: 100, automationId: 'Edit1', text: 'hello', pid: 11 });
  });

  it('gates keys and focus on foreign windows', async () => {
    const asked: string[] = [];
    const { d } = setup(defaultHandler, async (r) => {
      asked.push(r.action.type);
      return true;
    });
    await d.run({ cmd: 'keys', handle: 200, keys: '^c' });
    await d.run({ cmd: 'focus', handle: 200 });
    expect(asked).toEqual(['desktop.keys', 'desktop.focus']);
  });

  it('skips approval for windows launched by jini but still asks for close', async () => {
    const asked: string[] = [];
    const handler = (p: Record<string, unknown>): Reply => (p.cmd === 'windows' ? ok({ windows: [...WINDOWS, { handle: 300, title: 'New', process: 'new', pid: 33 }] }) : defaultHandler(p));
    const { d, h } = setup(handler, async (r) => {
      asked.push(r.action.type);
      return true;
    });
    const l = await d.run({ cmd: 'launch', name: 'Notepad' });
    expect(l).toMatchObject({ ok: true, result: { pid: 33, handle: 300 } });
    expect(h.payloads[0]).toEqual({ cmd: 'launch', name: 'Notepad' });
    await d.run({ cmd: 'invoke', handle: 300, name: 'OK' });
    await d.run({ cmd: 'keys', handle: 300, keys: 'abc' });
    expect(asked).toEqual([]);
    await d.run({ cmd: 'close', handle: 300 });
    expect(asked).toEqual(['desktop.close']);
  });

  it('treats windows owned by a launched pid as launched', async () => {
    const asked: string[] = [];
    const handler = (p: Record<string, unknown>): Reply =>
      p.cmd === 'windows' ? ok({ windows: [{ handle: 999, title: 'Second', process: 'new', pid: 33 }] }) : p.cmd === 'launch' ? ok({ pid: 33, handle: null }) : defaultHandler(p);
    const { d } = setup(handler, async (r) => {
      asked.push(r.action.type);
      return true;
    });
    await d.run({ cmd: 'launch', path: 'C:\\app.exe' });
    await d.run({ cmd: 'focus', handle: 999 });
    expect(asked).toEqual([]);
  });

  it('close is denied without approver', async () => {
    const { d } = setup();
    const r = await d.run({ cmd: 'close', handle: 100 });
    expect(r).toMatchObject({ ok: false, error: { code: 'DENIED' } });
  });

  it('returns NOT_FOUND for unknown window handles', async () => {
    const { d } = setup(defaultHandler, async () => true);
    expect(await d.run({ cmd: 'focus', handle: 4242 })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('propagates structured script errors', async () => {
    const { d } = setup((p) => (p.cmd === 'tree' ? { ok: false, error: { code: 'NOT_FOUND', message: 'window not found' } } : defaultHandler(p)));
    expect(await d.run({ cmd: 'tree', handle: 5 })).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'window not found' } });
  });

  it('reports invalid helper output', async () => {
    const { d } = setup(() => ({ raw: 'not json at all' }));
    expect(await d.run({ cmd: 'windows' })).toMatchObject({ ok: false, error: { code: 'BAD_OUTPUT' } });
  });

  it('validates input before spawning', async () => {
    const { d, h } = setup();
    expect(await d.run({ cmd: 'launch' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await d.run({ cmd: 'invoke', handle: 0, name: 'x' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await d.run({ cmd: 'keys', handle: 1, keys: '' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.spawn).not.toHaveBeenCalled();
  });

  it('kills the process and returns TIMEOUT after the deadline', async () => {
    vi.useFakeTimers();
    const { d, h } = setup(() => 'hang', undefined, 'win32', 15000);
    const p = d.run({ cmd: 'windows' });
    await vi.advanceTimersByTimeAsync(15001);
    expect(await p).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(h.kills).toBe(1);
  });

  it('returns SPAWN_FAILED when spawn throws', async () => {
    const store = new Store(':memory:');
    const broker = new PermissionBroker(store);
    const d = new DesktopController(broker, {
      spawn: () => {
        throw new Error('ENOENT');
      },
      platform: 'win32',
      scriptPath: 'x.ps1'
    });
    expect(await d.run({ cmd: 'windows' })).toEqual({ ok: false, error: { code: 'SPAWN_FAILED', message: 'ENOENT' } });
  });
});
