import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardClaims, repeatGuard } from '../src/agent.js';
import { appTools, FreefallBridge, stepWords, tidyStep, weighty, type FreefallOptions, type ScreenMode } from '../src/freefall.js';
import { Jini } from '../src/orchestrator.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';
import type { PermissionRule } from '../src/permissions.js';
import type { ToolReturn } from '../src/tools/types.js';

const script = fileURLToPath(new URL('./fixtures/freefall-fake.mjs', import.meta.url));
const fake = (extra: FreefallOptions = {}): FreefallOptions => ({ platform: 'win32', exe: process.execPath, args: [script], restartDelayMs: 20, ...extra });
const open: FreefallBridge[] = [];
const bridge = (extra?: FreefallOptions) => {
  const b = new FreefallBridge(fake(extra));
  open.push(b);
  return b;
};
afterEach(() => open.splice(0).forEach((b) => b.stop()));

function setup(opts: { answer?: boolean; mode?: ScreenMode; rules?: PermissionRule[] } = {}) {
  const asked: { type: string; description?: string }[] = [];
  const b = bridge();
  const tools = appTools(b, { rules: () => opts.rules ?? [], request: async (a) => (asked.push(a), { approved: opts.answer ?? true, risk: 'controlled', reason: 'test' }) }, () => opts.mode ?? 'drive');
  const run = (name: string, args: unknown, signal = new AbortController().signal): Promise<ToolReturn> => {
    const t = tools.find((x) => x.name === name)!;
    return t.run(t.args.parse(args) as never, { signal, actor: 'jini', origin: 'user', sessionId: 's1' });
  };
  return { asked, b, run };
}

describe('app control helper', () => {
  it('is unavailable off Windows or when it is not installed', async () => {
    expect((await bridge({ platform: 'linux' }).start()).state).toBe('unavailable');
    expect((await bridge({ exe: '/nope/x.exe' }).start()).state).toBe('unavailable');
  });

  it('starts without a model provider and hides Jini from itself', async () => {
    const { b, run } = setup();
    expect((await b.start()).state).toBe('ready');
    const r = await run('look_at_app', { app: 'Spotify' });
    expect(r.status).toBe('ok');
    expect(JSON.stringify(r)).toContain('[1] button \\"Play\\"');
    expect(JSON.stringify(r)).toContain('hidden: 2');
  });

  it('says in plain words when an app is not open', async () => {
    expect(await setup().run('look_at_app', { app: 'Word' })).toEqual({ status: 'not_possible', reason: 'Word has no open window. Open now: Spotify' });
  });

  it('comes back after a crash', async () => {
    const { b, run } = setup();
    await expect(run('use_app', { app: 'Spotify', steps: [{ do: 'type', on: 2, text: 'crash' }] })).rejects.toThrow('stopped working');
    await expect.poll(() => b.getStatus().state).toBe('ready');
    expect((await run('look_at_app', { app: 'Spotify' })).status).toBe('ok');
  });

  it('lets go when the turn is cancelled, and ends a helper that does not listen', async () => {
    const { b, run } = setup();
    await b.start();
    const ac = new AbortController();
    const p = run('use_app', { app: 'Spotify', steps: [{ do: 'click', on: 4 }] }, ac.signal);
    setTimeout(() => ac.abort(), 150);
    expect(await p).toMatchObject({ status: 'not_possible', reason: expect.stringContaining('stopped') });

    const deaf = bridge({ args: [script, '--deaf'] });
    await deaf.start();
    const ac2 = new AbortController();
    const q = deaf.call('act', { pid: 77, steps: [{ do: 'click', on: 4 }] }, ac2.signal);
    ac2.abort();
    await expect(q).rejects.toThrow('cancelled');
    expect(deaf.getStatus().state).toBe('stopped');
  }, 15000);
});

describe('asking before using an app', () => {
  const play = { app: 'Spotify', steps: [{ do: 'click', on: 1 }] };

  it('asks once per app, then tells what changed', async () => {
    const { asked, run } = setup();
    const r = await run('use_app', play);
    expect(r).toMatchObject({ status: 'ok' });
    expect(JSON.stringify(r)).toContain('mouse: true');
    await run('use_app', play);
    expect(asked.map((a) => a.type)).toEqual(['using Spotify']);
    expect(asked[0]!.description).toContain('Click “Play”');
  });

  it('asks again, every time, for steps that may not be undone', async () => {
    const { asked, run } = setup();
    await run('use_app', play);
    for (let i = 0; i < 2; i++) await run('use_app', { app: 'Spotify', steps: [{ do: 'click', on: 1 }, { do: 'click', on: 3 }] });
    await run('use_app', { app: 'Spotify', steps: [{ do: 'click', on: 5 }] });
    expect(asked.map((a) => a.type)).toEqual(['using Spotify', 'app.careful', 'app.careful', 'app.careful']);
  });

  it('a no means nothing happens', async () => {
    expect(await setup({ answer: false }).run('use_app', play)).toMatchObject({ status: 'denied' });
  });

  it('follows rules, but no rule skips the careful question', async () => {
    expect(await setup({ rules: [{ id: '1', tool: 'use_app', effect: 'deny' }] }).run('use_app', play)).toMatchObject({ status: 'denied' });
    const { asked, run } = setup({ rules: [{ id: '1', tool: 'use_app', effect: 'allow' }] });
    await run('use_app', play);
    expect(asked).toHaveLength(0);
    await run('use_app', { app: 'Spotify', steps: [{ do: 'click', on: 3 }] });
    expect(asked.map((a) => a.type)).toEqual(['app.careful']);
  });

  it('only looks when the user chose that, and leaves the mouse alone in the background', async () => {
    const look = setup({ mode: 'look' });
    expect(await look.run('use_app', play)).toMatchObject({ status: 'not_possible' });
    expect(look.asked).toHaveLength(0);
    expect(JSON.stringify(await setup({ mode: 'background' }).run('use_app', play))).toContain('mouse: false');
  });

  it('knows which steps carry weight', () => {
    const at = { exe: 'spotify', title: 'Home' };
    const s = (o: object) => ({ do: 'click', name: '', role: 'button', text: '', keys: '', ...o });
    for (const name of ['Send', 'Delete', 'Pay now', "Don't Save", 'Sign out', 'Réserver → Buy']) expect(weighty(s({ name }), at), name).toBeTruthy();
    for (const name of ['Play', 'Next', 'Cancel', 'Búsqueda', 'Sender settings', 'Bookmark']) expect(weighty(s({ name }), at), name).toBeUndefined();
    expect(weighty(s({ do: 'keys', keys: 'Enter' }), at)).toBeUndefined();
    expect(weighty(s({ do: 'keys', keys: 'ctrl+enter' }), { exe: 'chrome', title: 'Inbox - Gmail' })).toBeTruthy();
    expect(weighty(s({ do: 'keys', keys: 'enter' }), { exe: 'whatsapp', title: 'WhatsApp' })).toBeTruthy();
    expect(weighty(s({ do: 'type', text: 'hi\nthere' }), { exe: 'slack', title: 'Slack' })).toBeTruthy();
    expect(weighty(s({ do: 'type', text: 'dir' }), { exe: 'powershell', title: 'x' })).toBeTruthy();
    expect(weighty(s({ do: 'keys', keys: 'win+r' }), at)).toBeTruthy();
    expect(weighty(s({ do: 'double_click', role: 'item', name: 'setup.exe' }), { exe: 'explorer', title: 'Downloads' })).toBeTruthy();
  });

  it('understands how small models fill in steps', () => {
    expect(tidyStep({ do: 'type', on: 0, text: 'milk', keys: 'enter' })).toEqual([{ do: 'type', text: 'milk' }, { do: 'keys', keys: 'enter' }]);
    expect(tidyStep({ do: 'click', on: 3 })).toEqual([{ do: 'click', on: 3 }]);
  });

  it('may look again after acting, but not over and over for nothing', async () => {
    const g = repeatGuard();
    const look = () => g('look_at_app', { app: 'Notepad' });
    expect([await look(), await look()]).toEqual([undefined, undefined]);
    expect(await look()).toMatchObject({ status: 'not_possible' });
    await g('use_app', { app: 'Notepad', steps: [] });
    expect(await look()).toBeUndefined();
  });

  it('shows typed text in full, also when it has braces', () => {
    expect(stepWords({ do: 'type', name: 'Notes', role: 'field', text: 'rm {all}\nnow', keys: '' })).toBe('Type “rm ｛all｝ ⏎ now” in “Notes”');
  });
});

describe('in Jini', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('offers one way to use apps, and none when switched off', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jini-ff-'));
    dirs.push(dir);
    const jini = new Jini({ dbPath: ':memory:', dataDir: dir, freefall: fake() });
    try {
      await expect.poll(() => jini.freefall.getStatus().state).toBe('ready');
      expect(jini.tools.names()).toEqual(expect.arrayContaining(['look_at_app', 'use_app']));
      expect(jini.tools.names()).not.toContain('click_control');
      await jini.setScreenControl(false);
      expect(jini.tools.names().filter((n) => /app|window|control|send_keys/.test(n) && n !== 'jini_window')).toEqual(['open_app']);
      await jini.setScreenControl(true, 'background');
      expect(jini.screenMode()).toBe('background');
      expect(jini.tools.names()).toContain('use_app');
    } finally {
      jini.close();
    }
  });
});

describe('claim guard', () => {
  it('never passes on a tool call that was only written down', () => {
    expect(guardClaims('[used open_app {"app":"Calculator"} -> ok: Opened Calculator.]', [])).toMatch(/haven't actually done anything/);
    expect(guardClaims('[used look_at_app {"app":"X"} -> ok: Looked.]\nThe count is 3.', [{ tool: 'look_at_app', status: 'ok', message: '' }])).toBe('The count is 3.');
  });

  it('shows the model past actions under the request, never as its own words', () => {
    const s = new SessionStore(new Store(':memory:').db);
    const c = s.create('x');
    s.append(c.id, 'user', [{ type: 'text', text: 'open calc' }]);
    s.append(c.id, 'assistant', [{ type: 'tool', callId: '1', tool: 'open_app', args: { app: 'Calc' }, status: 'ok', message: 'Opened Calc.' }, { type: 'text', text: 'It is open.' }]);
    const h = s.history(c.id);
    expect(h.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(h[0]!.content).toContain('- open_app {"app":"Calc"}: ok, Opened Calc.');
    expect(h[1]!.content).toBe('It is open.');
  });

  it('replaces a claimed action when no tool succeeded', () => {
    expect(guardClaims('I opened Spotify and played your playlist.', [])).toMatch(/haven't actually done anything/);
    expect(guardClaims('Done, I clicked play.', [{ tool: 'use_app', status: 'failed', message: 'no window' }])).toMatch(/didn't happen/);
    expect(guardClaims('I clicked play.', [{ tool: 'use_app', status: 'ok', message: 'done' }])).toBe('I clicked play.');
    expect(guardClaims('The capital of France is Paris.', [])).toBe('The capital of France is Paris.');
    const past = 'You asked for Billie Jean. I opened it on YouTube and it was not played because of a sign-in.';
    expect(guardClaims(past, [], 'What did I ask you to play earlier, in my other chat?')).toBe(past);
    for (const q of ['Play Billie Jean', 'Can you play what I asked for before?', 'Play that song from yesterday']) expect(guardClaims('Done, I played it.', [], q)).toMatch(/haven't actually done anything/);
  });
});
