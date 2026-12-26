import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECK_NOW, Checkup, clean, heardOf, resample, type CheckState } from '../src/checkup.js';
import { Jini } from '../src/orchestrator.js';
import type { FromWorker, ToWorker } from '../src/speech/worker.js';

const over = async (c: Checkup) => {
  while (c.state().running) await new Promise((r) => setTimeout(r, 20));
  return c.state();
};

describe('Jini checks itself', () => {
  it.each(['check yourself', 'Jini, test yourself', 'run a self test', 'can you run a full check up?', 'diagnostics', 'test everything', 'hey genie, run diagnostics please'])('"%s" starts it', (s) => expect(CHECK_NOW.test(s)).toBe(true));
  it.each(['check the weather', 'test this code', 'check my mail', 'run the tests in this folder', 'check yourself in for the flight', 'do a check of my essay'])('"%s" does not', (s) => expect(CHECK_NOW.test(s)).toBe(false));

  it('tries the parts for real and leaves nothing behind', async () => {
    const d = mkdtempSync(join(tmpdir(), 'jini-check-'));
    const j = new Jini({ dbPath: join(d, 'j.db'), dataDir: d, env: {} });
    j.scheduler.start();
    const seen: CheckState[] = [];
    j.onEvent((e) => e.type === 'check.changed' && seen.push(e.state));
    const want = ['memory', 'terminal', 'files', 'schedule'];
    j.checkup.start('quick', want);
    const s = await over(j.checkup);
    expect(s.items.filter((x) => want.includes(x.id)).map((x) => [x.id, x.state])).toEqual(want.map((x) => [x, 'ok']));
    expect(s.items.find((x) => x.id === 'model')!.state).toBe('waiting');
    expect(seen.some((x) => x.items.some((i) => i.state === 'running'))).toBe(true);
    expect(j.scheduler.list()).toEqual([]);
    expect(j.memory.list()).toEqual([]);
    expect(existsSync(join(d, 'check'))).toBe(false);
    const text = j.checkup.report({ version: '9.9', mine: [{ name: 'Hey Jini', ok: false, note: 'write to me@home.org' }, { name: 'Quiet' }], window: ['Microphone: on'] });
    expect(text).toMatch(/Jini 9\.9 on/);
    expect(text).toMatch(/- WORKS: Runs a command/);
    expect(text).toMatch(/- BROKEN: Hey Jini\. write to \(address\)/);
    expect(text).not.toMatch(/Quiet/);
    j.close();
  });

  it('speaks, listens to itself, and says which words were lost', async () => {
    const run = async (hears: string) => {
      let tap: ((m: FromWorker) => void) | undefined;
      const posted: string[] = [];
      let got = 0;
      const speech = {
        installed: () => true,
        status: () => ({ service: 'Test voice' }),
        wake: async () => undefined,
        use: () => undefined,
        post: (m: ToWorker) => {
          posted.push(m.t);
          if (m.t === 'say') (tap!({ t: 'audio', id: m.id, pcm: new Uint8Array(24000), rate: 24000 }), tap!({ t: 'said', id: m.id }));
          if (m.t === 'pcm') got += m.pcm.byteLength;
          if (m.t === 'commit') tap!({ t: 'final', text: hears, ms: 420 });
        }
      };
      const j = { speech, talk: { on: () => false }, voiceStyle: () => ({ sid: 0, speed: 1 }), sessions: {}, cancelTurn: () => undefined } as unknown as Jini;
      const c = new Checkup(j, { model: async () => undefined, tap: (f) => (tap = f), changed: () => undefined });
      c.start('quick', ['speak-hear']);
      const s = (await over(c)).items.find((x) => x.id === 'speak-hear')!;
      expect(tap).toBeUndefined();
      expect(posted.at(-1)).toBe('deaf');
      expect(got).toBe(16000 + 16000 + 96000);
      return s;
    };
    expect(await run('Good evening, please show me the flights over the city and open my notes')).toMatchObject({ state: 'ok', say: expect.stringMatching(/^Test voice\..*understood 100% of the words in 0\.4 s$/) });
    expect(await run('Good evening')).toMatchObject({ state: 'bad', say: expect.stringMatching(/understood 14%.*It heard: "Good evening"/) });
  }, 90_000);

  it('stops at once, and one that hangs is ended', async () => {
    const j = { sessions: {}, cancelTurn: () => undefined } as unknown as Jini;
    let tidy = 0;
    const slow = { id: 'slow', group: 'G', name: 'Slow', ms: 60, run: async (c: { after(f: () => unknown): void }) => (c.after(() => tidy++), new Promise<string>(() => undefined)) };
    const d = { model: async () => undefined, tap: () => undefined, changed: () => undefined };
    const a = new Checkup(j, d, [slow] as never);
    a.start('quick');
    expect((await over(a)).items[0]).toMatchObject({ state: 'bad', say: 'No end after 0 s' });
    const b = new Checkup(j, d, [{ ...slow, ms: 60_000 }, { ...slow, id: 'next' }] as never);
    b.start('quick');
    b.stop();
    expect((await over(b)).items.map((x) => x.state)).toEqual(['left', 'left']);
    expect(tidy).toBe(2);
  });

  it('keeps names, addresses and keys out of the report', () => {
    expect(clean('C:\\Users\\Vik\\Documents\\a.txt failed for vik@x.com with sk-abcdefghijklmnop1234', 'Vik', 'C:\\Nowhere')).toBe('C:\\Users\\me\\Documents\\a.txt failed for (address) with (key)');
    expect(clean('IGO162 went wrong after 4.2 s', 'Vik', '/none')).toBe('IGO162 went wrong after 4.2 s');
  });
  it('measures sound and words', () => {
    expect(resample(new Uint8Array(48000), 24000, 16000).length).toBe(32000);
    expect(heardOf('one two two', 'two one')).toBeCloseTo(2 / 3);
  });
});
