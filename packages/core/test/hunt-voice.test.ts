import { describe, expect, it } from 'vitest';
import { Talk, type TalkDeps } from '../src/speech/talk.js';
import { Turn, patience, type Heard } from '../src/speech/turn.js';

const W = 512;
const sec = (s: number) => Math.round((s * 16000) / W);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const make = (o: Partial<TalkDeps> = {}) => {
  const post: Record<string, unknown>[] = [];
  const t: Talk = new Talk({ speech: { wake: async () => undefined, use: () => undefined, post: (m) => void post.push(m) }, handle: async () => ({ reply: '' }), cancel: () => undefined, answer: () => undefined, emit: () => undefined, play: () => undefined, voice: () => ({ sid: 0, speed: 1 }), fillerMs: 1e6, ...o });
  return { t, post, said: () => post.filter((m) => m.t === 'say').map((m) => m.text) };
};
const turn = (hear: (s: Float32Array) => Promise<string>) => {
  const got: Heard[] = [];
  const t = new Turn({ mode: 'talk', hear, on: (h) => got.push(h), fail: () => undefined });
  const push = async (n: number, speech: boolean) => {
    for (let i = 0; i < n; i++) {
      t.push(new Float32Array(W).fill(0.1), speech);
      await tick();
    }
  };
  return { t, got, push };
};

describe('hearing', () => {
  it('a soft voice is boosted again soon after one loud click', () => {
    const t = new Turn({ mode: 'talk', hear: async () => '', on: () => undefined, fail: () => undefined });
    const gain = () => t.louder(new Float32Array(W).fill(0.01))[0]! / 0.01;
    t.louder(new Float32Array(W).fill(0.8));
    for (let i = 0; i < sec(5); i++) gain();
    expect(gain()).toBeGreaterThan(8);
  });

  it('a finished sentence is not taken for half of one, and half of one still waits', () => {
    for (const s of ['Turn the lights on.', 'Delete this.', 'Thank you.', 'Stop the music please.']) expect(patience(s, 'talk'), s).toBeLessThan(1300);
    for (const s of ['Open the', 'Remind me to', 'I was thinking,', 'Search for']) expect(patience(s, 'talk'), s).toBeGreaterThan(2000);
  });

  it('"yes" counts as an answer while Jini is still asking, and only then', async () => {
    for (const asks of [true, false]) {
      const x = turn(async () => 'Yes.');
      x.t.jiniTalks(true, asks);
      await x.push(sec(0.5), true);
      await x.push(sec(3), false);
      expect((x.got.at(-1) as { text: string }).text).toBe(asks ? 'Yes.' : '');
    }
  });
});

describe('talking', () => {
  it('goes quiet about the old answer once something new is asked', async () => {
    const x = make({ handle: () => new Promise(() => undefined) });
    await x.t.start('talk', 's');
    x.t.heard({ t: 'final', text: 'Tell me about Rome', ms: 1 });
    x.t.begun('s', 'g1');
    x.t.delta('g1', 'Rome is old. ');
    x.t.heard({ t: 'final', text: 'What is the time', ms: 1 });
    const n = x.said().length;
    x.t.delta('g1', 'It has seven hills. ');
    expect(x.said().slice(n)).toEqual([]);
    x.t.stop();
  });

  it('is not left "thinking" after a yes to a background job, or when a sentence could not be spoken', async () => {
    const a = make({ answer: () => 'yes' });
    await a.t.start('talk', 's');
    a.t.question('I need your OK. Shall I?');
    a.t.heard({ t: 'said', id: 1 });
    a.t.heard({ t: 'final', text: 'Yes.', ms: 1 });
    expect(a.t.state).toBe('listening');
    a.t.stop();
    const b = make({ handle: async () => ({ reply: 'Here you go.' }) });
    await b.t.start('talk', 's');
    b.t.heard({ t: 'final', text: 'hi there friend', ms: 1 });
    await tick(5);
    b.t.heard({ t: 'said', id: 1, failed: true });
    await tick(5);
    expect(b.t.state).toBe('listening');
    b.t.stop();
  });
});
