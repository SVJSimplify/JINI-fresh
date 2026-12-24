import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MockLanguageModelV3 } from 'ai/test';
import { checkModel, MODEL, Workshop, type Show } from '../src/workshop.js';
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
    return t.run(t.args.parse(args) as never, ctx as never) as Promise<{ status: string; say?: string; reason?: string; data?: { id: string } }>;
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
  expect(mix({ side: ['agents', 'memory'] }, {}).side).toEqual(['agents', 'workshop', 'terminal', 'memory']);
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
