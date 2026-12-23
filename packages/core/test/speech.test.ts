import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Speech } from '../src/speech/index.js';
import { Sentences, Talk, type TalkDeps } from '../src/speech/talk.js';
import { Turn, endsOpen, isNod, isNoise, patience, tidy, type Heard } from '../src/speech/turn.js';
import type { ToWorker } from '../src/speech/worker.js';

describe('when someone has finished speaking', () => {
  it('waits longer when more is coming', () => {
    expect(endsOpen('Open the')).toBe(true);
    expect(endsOpen('Search for a repo and')).toBe(true);
    expect(endsOpen('Open the door.')).toBe(false);
    expect(patience('Search for a repo and open it in my browser.', 'talk')).toBeLessThan(patience('Hello', 'talk'));
    expect(patience('and then', 'talk')).toBeGreaterThan(2000);
  });
  it('knows sounds, nods and its own name', () => {
    expect(['Mm-hmm.', 'Uh, um', '...', ''].every(isNoise)).toBe(true);
    expect(isNoise('No')).toBe(false);
    expect(['Yeah, okay.', 'Right.'].every(isNod)).toBe(true);
    expect(isNod('Yeah, but open the other one')).toBe(false);
    expect(tidy('Genie, open Notepad')).toBe('Jini, open Notepad');
    expect(tidy('Hey Ginny, open GinniFresh')).toBe('Hey Jini, open Jini Fresh');
    expect(tidy('Hey Jimmy, what is 12 times 8?')).toBe('Hey Jini, what is 12 times 8?');
    expect(tidy('Call Jimmy')).toBe('Call Jimmy');
    expect(tidy('a genie in a bottle')).toBe('a genie in a bottle');
    expect(tidy('the original engine')).toBe('the original engine');
  });

  const W = 512;
  /** Windows of sound: s = speech, . = quiet. */
  const play = async (says: string[], pattern: string, mode: 'talk' | 'dictate' = 'talk', jini = false) => {
    const got: Heard[] = [];
    let n = 0;
    const t = new Turn({ mode, hear: async () => says[Math.min(n++, says.length - 1)]!, on: (h) => got.push(h), fail: (e) => { throw e; } });
    t.jiniTalks(jini);
    for (const c of pattern) {
      t.push(new Float32Array(W).fill(0.1), c === 's');
      await new Promise((r) => setImmediate(r));
    }
    return got;
  };
  const sec = (c: string, s: number) => c.repeat(Math.round((s * 16000) / W));

  it('one sentence is one turn, and a thinking pause does not end it', async () => {
    const got = await play(['Open the'], `${sec('.', 0.5)}${sec('s', 0.6)}${sec('.', 1.2)}`);
    expect(got.some((h) => h.t === 'final')).toBe(false);
    const all = await play(['Open Notepad for me.'], `${sec('.', 0.5)}${sec('s', 1.2)}${sec('.', 1)}`);
    expect(all[0]).toEqual({ t: 'started' });
    expect(all.filter((h) => h.t === 'final')).toMatchObject([{ text: 'Open Notepad for me.' }]);
  });
  it('a nod while Jini speaks is not an interruption, words are', async () => {
    const nod = await play(['Yeah.'], `${sec('s', 0.6)}${sec('.', 1.5)}`, 'talk', true);
    expect(nod.some((h) => h.t === 'started')).toBe(false);
    expect(nod.at(-1)).toMatchObject({ t: 'final', text: '' });
    expect((await play(['No, the other one.'], `${sec('s', 0.8)}${sec('.', 1)}`, 'talk', true))[0]).toEqual({ t: 'started' });
  });
  it('soft speech is made louder', () => {
    const t = new Turn({ mode: 'talk', hear: async () => '', on: () => undefined, fail: () => undefined });
    let w = new Float32Array(W);
    for (let i = 0; i < 1500; i++) w = t.louder(new Float32Array(W).fill(0.01)) as Float32Array<ArrayBuffer>;
    expect(w[0]!).toBeGreaterThan(0.1);
    expect(Math.max(...t.louder(new Float32Array(W).fill(0.9)))).toBeLessThanOrEqual(1);
  });
});

describe('speaking while it writes', () => {
  const cut = (pieces: string[]) => {
    const s = new Sentences();
    return [...pieces.flatMap((p) => s.add(p)), ...s.rest()];
  };
  it('cuts at sentences, not inside numbers or addresses', () => {
    expect(cut(['It is 3.', '5 metres. Go to exam', 'ple.com now. Ok'])).toEqual(['It is 3.5 metres.', 'Go to example.com now.', 'Ok']);
    expect(cut(['Ask Dr. Rao first. Then go.'])).toEqual(['Ask Dr. Rao first.', 'Then go.']);
  });
  it('never reads code, tables or marks', () => {
    expect(cut(['Run this:\n```sh\nnpm ci\n', '```\n**Then** restart.'])).toEqual(['Run this:', 'Then restart.']);
    expect(cut(['| a | b |\n|---|---|\n| 1 | 2 |\nThat is all.'])).toEqual(['That is all.']);
  });
});

describe('a spoken conversation', () => {
  const make = (o: Partial<TalkDeps> = {}) => {
    const post: ToWorker[] = [];
    const events: Record<string, unknown>[] = [];
    const asked: string[] = [];
    const cancelled: string[] = [];
    const t: Talk = new Talk({
      speech: { wake: async () => undefined, use: () => undefined, post: (m) => void post.push(m) },
      handle: async (text) => (asked.push(text), t.begun('s', 'g'), t.delta('g', 'It is open now. Any'), t.delta('g', 'thing else?'), { reply: 'It is open now. Anything else?' }),
      cancel: (id) => void cancelled.push(id),
      answer: () => undefined,
      emit: (e) => void events.push(e as never),
      play: () => undefined,
      voice: () => ({ sid: 0, speed: 1 }),
      ...o
    });
    return { t, post, events, asked, cancelled, said: () => post.flatMap((m) => (m.t === 'say' ? [m.text] : [])) };
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it('asks, and speaks the answer once, sentence by sentence', async () => {
    const x = make();
    await x.t.start('talk', 's');
    x.t.heard({ t: 'final', text: 'Open Notepad', ms: 1 });
    await tick();
    expect(x.asked).toEqual(['Open Notepad']);
    expect(x.said()).toEqual(['It is open now.', 'Anything else?']);
  });
  it('writes down what is dictated without sending it anywhere', async () => {
    const x = make();
    await x.t.start('dictate', 's');
    x.t.heard({ t: 'final', text: 'Dear Sam', ms: 1 });
    await tick();
    expect(x.asked).toEqual([]);
    expect(x.events).toContainEqual({ type: 'voice.heard', text: 'Dear Sam', final: true });
  });
  it('stops speaking when the person speaks, and stops working on "stop"', async () => {
    const x = make({ handle: () => new Promise(() => undefined) });
    await x.t.start('talk', 's');
    x.t.heard({ t: 'final', text: 'Tell me a story', ms: 1 });
    x.t.played(true);
    x.t.heard({ t: 'started' });
    expect(x.events).toContainEqual({ type: 'voice.hush' });
    expect(x.post).toContainEqual({ t: 'hush' });
    x.t.heard({ t: 'final', text: 'Stop.', ms: 1 });
    expect(x.cancelled).toEqual(['s']);
  });
  it('a yes answers the open question and is not a new request', async () => {
    const x = make({ answer: (s) => (/^yes/i.test(s) ? 'yes' : undefined) });
    await x.t.start('talk', 's');
    x.t.heard({ t: 'final', text: 'Yes.', ms: 1 });
    await tick();
    expect(x.asked).toEqual([]);
  });
  it('says something when the answer takes long, and tells news of the background', async () => {
    const x = make({ handle: () => new Promise(() => undefined), fillerMs: 5 });
    await x.t.start('talk', 's');
    x.t.heard({ t: 'final', text: 'Plan my trip', ms: 1 });
    await new Promise((r) => setTimeout(r, 25));
    expect(x.said()).toHaveLength(1);
    x.t.news('other', 'Not for here');
    x.t.news('s', 'The trip is planned.');
    expect(x.said().at(-1)).toBe('The trip is planned.');
  });
  it('keeps what was said while it woke up', async () => {
    let up: () => void = () => undefined;
    const post: ToWorker[] = [];
    const x = make({ speech: { wake: () => new Promise((r) => (up = r)), use: () => undefined, post: (m) => void post.push(m) } });
    const on = x.t.start('talk', 's');
    x.t.pcm(new Uint8Array([1, 2]));
    expect(post).toEqual([]);
    up();
    await on;
    expect(post).toEqual([{ t: 'listen', mode: 'talk' }, { t: 'pcm', pcm: new Uint8Array([1, 2]) }]);
  });
  it('is off when it is off', async () => {
    const x = make();
    x.t.delta('g', 'Hello there. ');
    x.t.news('s', 'News.');
    x.t.question('Shall I?');
    x.t.pcm(new Uint8Array(4));
    expect(x.post).toEqual([]);
  });
});

it('says that the voice is missing instead of failing later', async () => {
  const s = new Speech({ dataDir: mkdtempSync(join(tmpdir(), 'jini-voice-')), onStatus: vi.fn(), on: vi.fn() });
  expect(s.status()).toMatchObject({ state: 'missing', loaded: false });
  await expect(s.wake()).rejects.toThrow('not set up yet');
  expect(existsSync(s.dir)).toBe(false);
  s.close();
});
