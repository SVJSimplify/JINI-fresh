import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MockLanguageModelV3 } from 'ai/test';
import { checkModel, mendModel, MODEL, Workshop, type Show } from '../src/workshop.js';
import { Sculptor } from '../src/sculpt.js';
import { Store } from '../src/store.js';
import { STARTERS } from '../src/workshop-starters.js';
import { mix, PLAIN } from '../src/look.js';
import { Wake } from '../src/speech/wake.js';
import type { ToolDef } from '../src/tools/types.js';

const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user' as const, sessionId: 's' };
const cup = { name: 'Cup', parts: [{ name: 'body', shape: 'lathe', points: [[0, 0], [1, 0], [1, 2]], material: 'ceramic', color: '#ffffff' }, { name: 'handle', shape: 'torus', r: 0.5, r2: 0.1, at: [1.4, 1, 0], material: 'gold' }] };

function shop(o: { watched?: boolean; eyes?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jini-shop-'));
  const shown: Show[] = [];
  const looked: unknown[] = [];
  const model = new MockLanguageModelV3({ doGenerate: async (c) => (looked.push(c.prompt), { content: [{ type: 'text', text: o.eyes ?? 'It looks right' }], finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, warnings: [] }) as never });
  const w: Workshop = new Workshop(dir, {
    show: (s) => {
      shown.push(s);
      // The window draws it and answers with a picture.
      if (o.watched) setTimeout(() => w.seen(s.id, { picture: new Uint8Array([255, 216, 255, 224, 0, 0]), loose: ['handle'], size: [2, 2, 2] }), 5);
    },
    changed: () => undefined,
    watched: () => !!o.watched,
    models: async () => [model as never]
  });
  const use = (name: string, args: unknown) => {
    const t = w.tools().find((x) => x.name === name) as ToolDef;
    return t.run(t.args.parse(t.mend ? t.mend(args) : args) as never, ctx as never) as Promise<{ status: string; say?: string; reason?: string; data?: { id: string } }>;
  };
  return { w, use, shown, looked, dir };
}

describe('the workshop', () => {
  it('has good models of its own', () => {
    for (const s of STARTERS) {
      expect(MODEL.safeParse(s.model).error, s.id).toBeUndefined();
      expect(checkModel(MODEL.parse(s.model)), s.id).toBeUndefined();
    }
  });
  it('builds a thing, shows it, and hears how it looks', async () => {
    const { w, use, shown, looked } = shop({ watched: true, eyes: 'The handle is too thin' });
    const r = await use('build_3d', cup);
    const text = JSON.stringify(r);
    expect(text).toContain('The handle is too thin');
    expect(text).toContain('hang in the air: handle');
    expect(looked).toHaveLength(1);
    expect(shown[0]!.id).toBe(w.list()[0]!.id);
    expect(w.list()[0]).toMatchObject({ name: 'Cup', parts: 2 });
  });
  it('does not wait for a window that is not there', async () => {
    const t = Date.now();
    expect(JSON.stringify(await shop().use('build_3d', cup))).toContain('Cup');
    expect(Date.now() - t).toBeLessThan(1500);
  });
  it('changes only what was said', async () => {
    const { w, use } = shop();
    await use('build_3d', cup);
    const id = w.list()[0]!.id;
    await use('change_3d', { model: 'cup', change: [{ name: 'handle', color: '#ff0000' }] });
    expect(w.get(id)!.model!.parts[1]).toMatchObject({ at: [1.4, 1, 0], material: 'gold', color: '#ff0000', r: 0.5 });
    await use('change_3d', { undo: true, model: 'cup' });
    expect(w.get(id)!.model!.parts[1]!.color).toBeUndefined();
  });
  it('says which part it does not know, and changes nothing', async () => {
    const { w, use } = shop();
    await use('build_3d', cup);
    const r = JSON.stringify(await use('change_3d', { model: 'cup', change: [{ name: 'body', color: '#000000' }, { name: 'lid', r: 2 }] }));
    expect(r).toContain('lid');
    expect(w.list()[0] && w.get(w.list()[0]!.id)!.model!.parts[0]!.color).toBe('#ffffff');
  });
  it('makes a copy when one that comes with Jini is changed', async () => {
    const { w, use } = shop();
    await use('change_3d', { model: 'DNA', name: 'My DNA', change: [{ name: 'first strand', color: '#00ff00' }] });
    expect(w.get('dna')!.name).toBe('DNA');
    expect(w.list()[0]!.name).toBe('My DNA');
    expect(w.remove('dna')).toBe(false);
  });
  it('turns down what cannot be drawn', () => {
    const one = (p: object) => checkModel(MODEL.parse({ name: 'x', parts: [{ name: 'a', ...p }] }));
    expect(one({ shape: 'box' })).toContain('size');
    expect(one({ shape: 'lathe', points: [[-1, 0], [1, 1]] })).toContain('below zero');
    expect(one({ shape: 'cylinder', r: 1, h: 1, hole: 2 })).toContain('hole');
    expect(one({ shape: 'sphere', r: 1, ring: { count: 120, radius: 2 }, row: { count: 60, step: [1, 0, 0] } })).toContain('3000');
    expect(checkModel(MODEL.parse({ name: 'x', parts: [{ name: 'a', shape: 'sphere', r: 1 }, { name: 'A', shape: 'sphere', r: 1 }] }))).toContain('own name');
  });
  it('takes a ready file, and only a real one', () => {
    const { w } = shop();
    const k = w.bring('car.glb', Buffer.from('glTF----'));
    expect(k).toMatchObject({ name: 'car', kind: 'file' });
    expect(Buffer.from(w.file(k.id)!).toString()).toBe('glTF----');
    expect(() => w.bring('x.glb', Buffer.from('MZ--'))).toThrow('.glb');
    expect(() => w.file('../../secret')).toThrow('no such model');
    expect(w.remove(k.id)).toBe(true);
  });
});

it('shows new screens once in a sidebar that was saved before', () => {
  expect(mix({ side: ['agents', 'memory'] }, {}).side).toEqual(['agents', 'globe', 'workshop', 'terminal', 'memory']);
  expect(mix({ side: ['agents', 'memory'], since: 2 }, {}).side).toEqual(['agents', 'globe', 'memory']);
  expect(mix({ side: ['agents', 'memory'], since: 3 }, {}).side).toEqual(['agents', 'memory']);
  // Taken off again, it stays off.
  expect(mix({ ...PLAIN, side: ['agents'] }, {}).side).toEqual(['agents']);
  expect(mix(mix({ side: ['agents', 'memory'] }, { side: ['memory'] }), {}).side).toEqual(['memory']);
});

describe('Hey Jini', () => {
  const make = (over: Partial<ConstructorParameters<typeof Wake>[0]> = {}) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'jini-wake-'));
    let on = false;
    return { dataDir, isOn: () => on, w: new Wake({ dataDir, isOn: () => on, setOn: (v) => (on = v), onStatus: () => undefined, heard: () => undefined, ...over }) };
  };
  it('is off until somebody switches it on, and does not listen without its model', () => {
    const { w } = make();
    expect(w.status()).toEqual({ on: false, state: 'missing' });
    expect(w.listen()).toBe(false);
  });
  it('does not take a file that was changed on the way', async () => {
    const { w, isOn } = make({ fetch: (async () => new Response('not the model')) as never });
    const s = await w.turn(true);
    expect(s.state).toBe('failed');
    expect(s.error).toContain('one piece');
    expect(isOn()).toBe(false);
  });
  it('tells when it was called', async () => {
    const worker = join(mkdtempSync(join(tmpdir(), 'jini-ww-')), 'w.mjs');
    writeFileSync(worker, "process.on('message', (m) => m.t === 'pcm' && process.send({ t: 'woke' }));");
    let n = 0;
    const { w } = make({ worker, heard: () => void n++ });
    (w as unknown as { installed: () => boolean }).installed = () => true;
    expect(w.listen()).toBe(true);
    w.pcm(new Uint8Array(4));
    // Said once, heard once.
    w.pcm(new Uint8Array(4));
    await new Promise((r) => setTimeout(r, 900));
    expect(n).toBe(1);
    w.rest();
    expect(w.listening()).toBe(false);
  });
});

describe('what small models write', () => {
  it('is read as it was meant', () => {
    const { model, left } = mendModel({
      name: 'Robot',
      parts: JSON.stringify([
        { name: 'body', type: 'cube', dimensions: { x: 2, y: '3', z: 1 }, position: { x: 0, y: 1.5, z: 0 }, material: 'brushed steel', colour: 'dark red', smoothness: 0.4 },
        { name: 'leg', shape: 'Cylinder', radius: '0.2', height: 1, at: [0.5, 0, 0], color: '#abc', material: 'unobtainium' },
        { name: 'leg', shape: 'cylinder', radius: 0.2, height: 1, at: [-0.5, 0, 0], color: 'rgb(255, 0, 16)' },
        { shape: 'cone', r: 0.4, h: 0.5, at: [0, 3.2, 0], scale: 2, note: null }
      ])
    });
    expect(left).toEqual([]);
    const p = MODEL.parse(model).parts;
    expect(p[0]).toMatchObject({ shape: 'box', size: [2, 3, 1], at: [0, 1.5, 0], material: 'brushed', color: '#c8352b' });
    expect(p[1]).toMatchObject({ name: 'leg', shape: 'cylinder', r: 0.2, h: 1, color: '#aabbcc', material: 'plastic' });
    expect(p[2]).toMatchObject({ name: 'leg 2', color: '#ff0010' });
    expect(p[3]).toMatchObject({ name: 'cone 4', shape: 'cylinder', r2: 0, scale: [2, 2, 2] });
    expect(checkModel(MODEL.parse(model))).toBeUndefined();
  });
  it('one part without sense does not cost the others, and is named', async () => {
    const { use, w } = shop();
    const parts = [1, 2, 3, 4].map((i) => ({ name: `ball ${i}`, shape: 'sphere', r: 1, at: [i, 0, 0] }));
    const r = JSON.stringify(await use('build_3d', { name: 'Balls', parts: [...parts, { name: 'thing', shape: 'hypercube' }, { name: 'no size', shape: 'box' }] }));
    expect(r).toContain('4 parts');
    expect(r).toContain('thing (');
    expect(r).toContain('no size (it needs size)');
    expect(w.list()[0]!.parts).toBe(4);
  });
  it('mostly nonsense is sent back instead of drawn', () => {
    expect(MODEL.safeParse(mendModel({ name: 'x', parts: [{ name: 'a', shape: 'what' }, { name: 'b', shape: 'sphere', r: 1 }] }).model).success).toBe(false);
  });
  it('leaves good models exactly as they are', () => {
    for (const s of STARTERS) expect(MODEL.parse(mendModel(s.model).model), s.id).toEqual(MODEL.parse(s.model));
  });
});

describe('Tripo', () => {
  type Call = { url: string; auth?: string; body?: Record<string, unknown> };
  const make = (o: { states?: object[]; yes?: boolean; balance?: () => Response } = {}) => {
    const calls: Call[] = [];
    const states = [...(o.states ?? [{ status: 'queued' }, { status: 'running', progress: 40 }, { status: 'success', output: { model_url: 'https://files.example/m.glb' } }])];
    const dir = mkdtempSync(join(tmpdir(), 'jini-tripo-'));
    const { w } = shop();
    const good = (data: object) => Response.json({ code: 0, status: 'success', data });
    const s = new Sculptor({
      store: new Store(join(dir, 'x.db')),
      workshop: w,
      broker: { request: async () => ({ approved: o.yes ?? true, risk: 'controlled', reason: 'no' }) as never },
      onChange: () => undefined,
      every: 1,
      fetch: (async (url: string, i?: RequestInit) => {
        calls.push({ url, auth: (i?.headers as Record<string, string>)?.authorization, body: i?.body ? JSON.parse(String(i.body)) : undefined });
        if (url.endsWith('/account/balance')) return o.balance?.() ?? good({ balance: 300, frozen: 0 });
        if (url.endsWith('/text-to-model')) return good({ task_id: 't1', status: 'queued' });
        if (url.includes('/tasks/')) return good({ task_id: 't1', ...(states.length > 1 ? states.shift() : states[0]) });
        return new Response('glTF-the-dragon');
      }) as never
    });
    const t = s.tool();
    const run = () => t.run({ name: 'Dragon', prompt: 'a small green dragon' } as never, ctx as never).then((r) => JSON.stringify(r));
    return { s, w, calls, run };
  };
  it('keeps a key only when it works, and never shows it', async () => {
    const bad = make({ balance: () => Response.json({ code: 2, message: 'no' }, { status: 401 }) });
    await expect(bad.s.connect('tsk_wrong-key-123')).rejects.toThrow('did not accept that key');
    expect(bad.s.status().on).toBe(false);
    const { s } = make();
    const st = await s.connect('tsk_secret-key-12345');
    expect(st).toMatchObject({ on: true, credits: 300 });
    expect(JSON.stringify(st)).not.toContain('secret-key');
    expect(s.forget().on).toBe(false);
  });
  it('makes one, orders it once, and does not hand the key to the file server', async () => {
    const { s, w, calls, run } = make();
    expect(await run()).toContain('not connected');
    await s.connect('tsk_secret-key-12345');
    expect(await run()).toContain('Tripo made');
    expect(w.list()[0]).toMatchObject({ name: 'Dragon', kind: 'file' });
    expect(calls.filter((c) => c.url.endsWith('/text-to-model'))).toHaveLength(1);
    expect(calls.at(-1)).toMatchObject({ url: 'https://files.example/m.glb', auth: undefined });
  });
  it('asks before it spends, and says plainly what went wrong', async () => {
    const no = make({ yes: false });
    await no.s.connect('tsk_secret-key-12345');
    expect(await no.run()).toContain('denied');
    expect(no.calls.some((c) => c.url.endsWith('/text-to-model'))).toBe(false);
    const f = make({ states: [{ status: 'failed', error_message: 'too vague' }] });
    await f.s.connect('tsk_secret-key-12345');
    expect(await f.run()).toContain('too vague');
  });
});
