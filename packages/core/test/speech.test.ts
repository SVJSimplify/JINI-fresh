import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { even, voiceDetector } from '../src/speech/detect.js';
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
  describe('a pause in the middle of a sentence', () => {
    /** An answer that takes as long as the test wants. */
    const slow = (o: Partial<TalkDeps> = {}) => {
      const ends: ((r: { reply: string; job?: number }) => void)[] = [];
      const x = make({ handle: (text) => (x.asked.push(text), x.t.begun('s', `g${x.asked.length}`), new Promise((r) => ends.push(r))), ...o });
      const say = async (text: string) => (x.t.heard({ t: 'started' }), x.t.heard({ t: 'final', text, ms: 1 }), await tick());
      return { ...x, ends, say };
    };
    it('what comes after it belongs to what came before, and only the whole is answered', async () => {
      let k = 1;
      const x = slow({ pace: { get: () => k, set: (n) => void (k = n) } });
      await x.t.start('talk', 's');
      await x.say('Can you open the.');
      await x.say('file from yesterday?');
      expect(x.asked).toEqual(['Can you open the.', 'Can you open the file from yesterday?']);
      expect(x.cancelled).toEqual(['s']);
      x.ends[0]!({ reply: 'Stopped.' });
      x.ends[1]!({ reply: 'It is open.' });
      await tick();
      expect(x.said()).toEqual(['It is open.']);
      // From now on it waits a little longer.
      expect(k).toBeGreaterThan(1.1);
      expect(x.post.filter((m) => m.t === 'pace').at(-1)).toEqual({ t: 'pace', k });
    });
    it('a noise in between changes nothing, and the answer is not lost', async () => {
      const x = slow();
      await x.t.start('talk', 's');
      await x.say('What time is it?');
      x.t.heard({ t: 'started' });
      x.ends[0]!({ reply: 'It is nine.' });
      await tick();
      expect(x.said()).toEqual([]);
      x.t.heard({ t: 'final', text: '', ms: 1 });
      expect(x.said()).toEqual(['It is nine.']);
      expect(x.asked).toHaveLength(1);
    });
    it('once something was done, what is said next is something new', async () => {
      const x = slow();
      await x.t.start('talk', 's');
      await x.say('Open Notepad.');
      x.t.step('g1');
      await x.say('Write a shopping list.');
      expect(x.asked).toEqual(['Open Notepad.', 'Write a shopping list.']);
      expect(x.cancelled).toEqual([]);
      const y = slow();
      await y.t.start('talk', 's');
      await y.say('Build me a site.');
      y.ends[0]!({ reply: 'Claude Code starts on that now.', job: 3 });
      await tick();
      await y.say('What time is it?');
      expect(y.asked[1]).toBe('What time is it?');
    });
    it('noise without words does not hold the answer back for good', async () => {
      const x = slow({ holdMs: 20 });
      await x.t.start('talk', 's');
      await x.say('What time is it?');
      x.t.heard({ t: 'started' });
      x.ends[0]!({ reply: 'It is nine.' });
      await new Promise((r) => setTimeout(r, 40));
      expect(x.said()).toEqual(['It is nine.']);
    });
    it('the check mark says it is thinking at once, ends it there, and says so when there were no words', async () => {
      const x = slow();
      await x.t.start('talk', 's');
      x.t.heard({ t: 'started' });
      x.t.commit();
      expect(x.t.state).toBe('thinking');
      x.t.heard({ t: 'final', text: 'Open Notepad.', ms: 1 });
      await tick();
      // Something behind the person right after it is not the rest of the sentence.
      await x.say('and in other news');
      expect(x.asked).toEqual(['Open Notepad.', 'and in other news']);
      const y = slow();
      await y.t.start('talk', 's');
      y.t.heard({ t: 'started' });
      y.t.commit();
      y.t.heard({ t: 'final', text: '', ms: 1 });
      expect(y.t.state).toBe('listening');
      expect(y.events.some((e) => e.type === 'voice.error' && /did not catch/.test(String(e.message)))).toBe(true);
    });
    it('stop still means stop', async () => {
      const x = slow();
      await x.t.start('talk', 's');
      await x.say('Tell me about Goa.');
      await x.say('Stop.');
      expect(x.asked).toHaveLength(1);
      expect(x.cancelled).toEqual(['s']);
    });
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
    expect(post).toEqual([{ t: 'pace', k: 1 }, { t: 'listen', mode: 'talk' }, { t: 'pcm', pcm: new Uint8Array([1, 2]) }]);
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

describe('when something else can still be heard', () => {
  /** A turn fed with loudness only. What is "heard" depends on how much came in. */
  const room = (o: { words?: (n: number) => string; late?: number; fail?: boolean } = {}) => {
    const out: Heard[] = [];
    let n = 0;
    const waits: (() => void)[] = [];
    const hear = (s: Float32Array): Promise<string> => {
      const nth = n++;
      if (o.fail && nth > 0) return Promise.reject(new Error('gone'));
      const said = o.words?.(s.length / 16000) ?? '';
      return o.late && nth > 1 ? new Promise((r) => waits.push(() => r(said))) : Promise.resolve(said);
    };
    const t = new Turn({ mode: 'talk', lookMs: 1000, hear, on: (h) => out.push(h), fail: () => undefined });
    const play = async (seconds: number, level: number, speech = true) => {
      for (let i = 0; i < seconds * 31.25; i++) {
        t.push(new Float32Array(512).fill(level), speech);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      }
    };
    return { t, out, play, waits, finals: () => out.flatMap((h) => (h.t === 'final' ? [h.text] : [])) };
  };
  it('someone talking on in the background does not keep the turn open', async () => {
    const r = room({ words: () => 'What time is it now?' });
    await r.play(2, 0.3);
    await r.play(1.6, 0.02);
    expect(r.finals()).toEqual(['What time is it now?']);
    // And does not begin the next one either.
    const n = r.out.length;
    await r.play(3, 0.02);
    expect(r.out).toHaveLength(n);
    await r.play(1.6, 0.3);
    expect(r.out.at(-1)).toMatchObject({ t: 'partial' });
  });
  it('what was said behind the person before they began is left out', async () => {
    const lengths: number[] = [];
    const r = room({ words: (s) => (lengths.push(s), 'Open the notes please.') });
    await r.play(3, 0.02);
    await r.play(1.5, 0.3);
    await r.play(1.5, 0, false);
    expect(r.finals()).toEqual(['Open the notes please.']);
    expect(lengths.at(-1)).toBeLessThan(3.2);
  });
  it('as loud as the person, but no new words: it is over', async () => {
    const r = room({ words: () => 'Play some music.' });
    await r.play(7, 0.3);
    expect(r.finals()[0]).toBe('Play some music.');
  });
  it('someone who goes on saying new things is not cut off', async () => {
    const r = room({ words: (s) => Array.from({ length: Math.floor(s * 2) }, (_, i) => `word${i}`).join(' ') });
    await r.play(12, 0.3);
    expect(r.finals()).toEqual([]);
  });
  it('the check mark sends what can be read, also when nothing more comes back', async () => {
    const gone = room({ words: () => 'Send this to my brother.', fail: true });
    await gone.play(1.5, 0.3);
    gone.t.commit();
    await new Promise((r) => setTimeout(r, 5));
    expect(gone.finals()).toEqual(['Send this to my brother.']);
    const slow = room({ words: () => 'Send this to my brother.', late: 1 });
    await slow.play(1.8, 0.3);
    slow.t.commit();
    await new Promise((r) => setTimeout(r, 2700));
    expect(slow.finals()).toEqual(['Send this to my brother.']);
  }, 10000);
});

describe('telling a voice from other sounds', () => {
  it('a hum, a hiss and a knock are not speech', () => {
    const d = voiceDetector();
    // Not on every machine that runs the tests is the engine there. Jini then goes by loudness.
    if (!d) return;
    let heard = 0;
    for (let i = 0; i < 200; i++) if (d.speech(new Float32Array(512).map((_, k) => Math.sin((i * 512 + k) / 20) * 0.1 + (Math.random() - 0.5) * 0.05 + (i % 40 === 0 && k < 200 ? (Math.random() - 0.5) * 0.8 : 0)))) heard++;
    expect(heard).toBeLessThan(4);
  });
  it('makes soft words louder without bending them, and leaves loud ones alone', () => {
    const wave = (v: number) => new Float32Array(16000).map((_, i) => Math.sin(i / 9) * v);
    const soft = even(wave(0.05));
    const top = Math.max(...soft);
    expect(top).toBeGreaterThan(0.4);
    // Everywhere the same factor.
    expect(soft[500]! / wave(0.05)[500]!).toBeCloseTo(soft[15000]! / wave(0.05)[15000]!, 3);
    expect(even(wave(0.6))[100]).toBe(wave(0.6)[100]);
    expect(even(new Float32Array(0))).toHaveLength(0);
  });
  it('waits longer for someone who thinks in between', () => {
    expect(patience('What time is it now?', 'talk')).toBeLessThan(patience('I went to the shop.', 'talk'));
    expect(patience('Open the', 'talk')).toBeGreaterThan(2000);
  });
});
