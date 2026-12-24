import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lookOf, ShopTalk } from '../src/shoptalk.js';
import { MODEL, Workshop, type Show } from '../src/workshop.js';
import { Jini } from '../src/orchestrator.js';

const cat = MODEL.parse({ name: 'Toy car', parts: [{ name: 'body', shape: 'box', size: [4, 1, 2], material: 'paint', color: '#3366cc', note: 'Holds everything together' }, { name: 'front wheels', shape: 'cylinder', r: 0.5, h: 0.3, at: [1, 0, 1], material: 'rubber' }, { name: 'rear wheels', shape: 'cylinder', r: 0.5, h: 0.3, at: [-1, 0, 1], material: 'rubber' }, { name: 'antenna', shape: 'cylinder', r: 0.02, h: 1, at: [0, 1, 0], material: 'metal' }] });

function make() {
  const shown: Show[] = [];
  let now = 1000;
  const w = new Workshop(mkdtempSync(join(tmpdir(), 'jini-point-')), { show: (s) => void shown.push(s), changed: () => undefined, watched: () => false, models: async () => [] });
  const k = w.save(cat);
  const t = new ShopTalk(w, () => now);
  const part = (n: string) => w.get(t.screen.id!)!.model!.parts.find((p) => p.name === n);
  return { w, k, t, shown, part, wait: (ms: number) => void (now += ms) };
}

describe('pointing and talking', () => {
  it.each(['make this red', 'Make that red.', 'can you paint it red please', 'Jini, turn this red', 'make this part red', 'colour it red'])('%s', (said) => {
    const { t, k, part, shown } = make();
    t.see(k.id, 'body');
    expect(t.quick(said)).toContain('red');
    expect(part('body')).toMatchObject({ color: '#c8352b', material: 'paint', at: [0, 0, 0] });
    expect(shown.at(-1)).toEqual({ id: k.id, flash: ['body'] });
  });
  it('knows shades and materials, and lets gold be golden', () => {
    expect(lookOf('dark blue')).toEqual({ color: '#1a3d72' });
    expect(lookOf('blue glass')).toEqual({ color: '#2f6fd0', material: 'glass' });
    expect(lookOf('shiny gold')).toEqual({ material: 'gold', fresh: true });
    expect(lookOf('silver')).toEqual({ color: '#c3c8ce' });
    expect(lookOf('like a sports car')).toBeUndefined();
    expect(lookOf('dark')).toBeUndefined();
    const { t, k, part } = make();
    t.see(k.id, 'body');
    t.quick('make this gold');
    expect(part('body')).toMatchObject({ material: 'gold' });
    expect(part('body')!.color).toBeUndefined();
  });
  it('tells what somebody points at', () => {
    const { t, k } = make();
    t.see(k.id, 'body');
    expect(t.quick("what's this?")).toBe('Body. Holds everything together.');
    expect(t.quick('what does this do')).toBe('Holds everything together.');
    t.see(k.id, 'antenna');
    expect(t.quick('What is that')).toBe('That is the antenna.');
    // Nothing is known about it, so a language model has to tell.
    expect(t.quick('what does this do?')).toBeUndefined();
  });
  it('names work too, when it is clear which one is meant', () => {
    const { t, k, part } = make();
    t.see(k.id);
    expect(t.quick('make the antenna black')).toContain('Antenna');
    expect(part('antenna')!.color).toBe('#1b1c1e');
    expect(t.quick('make the front wheel white')).toContain('Front wheels');
    // Which wheels?
    expect(t.quick('make the wheels white')).toBeUndefined();
  });
  it('a finger that has just moved on still counts, one from a while ago does not', () => {
    const { t, k, wait } = make();
    t.see(k.id, 'body');
    t.see(k.id);
    wait(3000);
    expect(t.part()?.name).toBe('body');
    wait(2000);
    expect(t.quick('make this red')).toBeUndefined();
  });
  it('sizes, takes away, and takes back', () => {
    const { t, k, part, wait } = make();
    t.see(k.id, 'antenna');
    t.quick('make it a bit taller');
    expect(part('antenna')!.scale).toEqual([1, 1.12, 1]);
    t.quick('make this much bigger');
    expect(part('antenna')!.scale).toEqual([1.7, 1.904, 1.7]);
    expect(t.quick('remove this')).toContain('gone');
    expect(part('antenna')).toBeUndefined();
    expect(t.quick('undo')).toBe('The way it was.');
    expect(part('antenna')).toBeDefined();
    wait(6 * 60000);
    // "Undo" long after is about something else.
    expect(t.quick('undo that')).toBeUndefined();
  });
  it('takes it apart and shows it in another way', () => {
    const { t, k, shown } = make();
    t.see(k.id);
    for (const [said, want] of [['take it apart', { explode: 1 }], ['put it back together', { explode: 0 }], ['show it as a hologram', { look: 'holo' }], ['make it look real', { look: 'real' }], ['stop spinning', { spin: false }], ['spin it', { spin: true }]] as const) {
      expect(t.quick(said), said).toBeDefined();
      expect(shown.at(-1)).toMatchObject(want);
    }
  });
  it('one that comes with Jini turns into a copy, and pointing goes on with that', () => {
    const { t, w, part } = make();
    t.see('jet-engine', 'fan');
    t.quick('make this red');
    expect(t.screen.id).not.toBe('jet-engine');
    expect(part('fan')!.color).toBe('#c8352b');
    expect(w.get('jet-engine')!.model!.parts.find((p) => p.name === 'fan')!.color).not.toBe('#c8352b');
    expect(t.quick('make it blue')).toContain('blue');
  });
  it.each(['make this work', 'what is the weather', 'what is that song called', 'remind me to paint the fence red', 'make this a truck', 'make me a red car', 'remove the last email', 'delete that file', 'what about this?', 'turn it up', 'turn this off', 'explain this error', 'undo'])('leaves "%s" to the language model', (said) => {
    const { t, k } = make();
    t.see(k.id, 'body');
    expect(t.quick(said)).toBeUndefined();
  });
  it('does nothing when the workshop is not on the screen', () => {
    const { t, k } = make();
    t.see(k.id, 'body');
    t.see();
    expect(t.quick('make this red')).toBeUndefined();
    expect(t.note()).toBe('');
  });
  it('tells the language model what "this" is', () => {
    const { t, k } = make();
    t.see(k.id, 'body');
    expect(t.note()).toContain('They point at its part "body", which is: Holds everything together.');
  });
  it('answers in the chat without a language model', async () => {
    const j = new Jini({ dataDir: mkdtempSync(join(tmpdir(), 'jini-point2-')), env: {} } as never);
    try {
      j.shopTalk.see('jet-engine', 'turbine');
      const r = await j.handle('what is this?');
      expect(r.reply).toBe('Turbine. The hot gas turns it, and it turns everything in front.');
    } finally {
      await j.close?.();
    }
  });
});
