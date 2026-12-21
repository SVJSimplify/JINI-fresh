import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { MemoryGraph } from '../src/memory.js';
import { OFFLOAD_THRESHOLD, ToolOutputStore } from '../src/tools/output-store.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const DAY = 86400000;

describe('layered memory graph', () => {
  it('replaces a changed fact and keeps lists additive', () => {
    const m = new MemoryGraph(new DatabaseSync(':memory:'));
    m.remember('user', 'lives in', 'Hyderabad');
    m.remember('user', 'lives in', 'Mumbai');
    m.remember('user', 'friend', 'Ravi', 'episodic', true);
    m.remember('user', 'friend', 'Sara', 'episodic', true);
    const live = m.list().map((f) => `${f.predicate}=${f.object}`);
    expect(live).toContain('lives in=Mumbai');
    expect(live).not.toContain('lives in=Hyderabad');
    expect(live.filter((x) => x.startsWith('friend'))).toHaveLength(2);
    expect(m.list(true).some((f) => f.object === 'Hyderabad' && f.invalidAt)).toBe(true);
  });

  it('sinks often-recalled facts into core and ranks core first', () => {
    const m = new MemoryGraph(new DatabaseSync(':memory:'));
    m.remember('user', 'likes', 'coffee with oat milk');
    for (let i = 0; i < 3; i++) m.recall('coffee');
    expect(m.list().find((f) => f.object.includes('oat'))!.layer).toBe('core');
    m.remember('user', 'drinks', 'coffee at night', 'working');
    expect(m.recall('coffee')[0]!.layer).toBe('core');
  });

  it('expires working facts and fades unused episodic ones', () => {
    let t = 1_000 * DAY;
    const m = new MemoryGraph(new DatabaseSync(':memory:'), () => t);
    m.remember('task', 'needs', 'invoice PDF', 'working');
    m.remember('user', 'watched', 'Dune', 'episodic');
    m.remember('user', 'name', 'Amu', 'core');
    t += 200 * DAY;
    expect(m.maintain()).toEqual({ expired: 1, faded: 1 });
    expect(m.list().map((f) => f.object)).toEqual(['Amu']);
  });

  it('adds 1-hop neighbours and builds prompt context', () => {
    const m = new MemoryGraph(new DatabaseSync(':memory:'));
    m.remember('user', 'sister', 'Priya');
    m.remember('Priya', 'lives in', 'Pune');
    const objs = m.recall('sister').map((f) => f.object);
    expect(objs).toEqual(expect.arrayContaining(['Priya', 'Pune']));
    expect(m.contextFor('sister')).toContain('Priya lives in Pune');
  });
});

describe('tool output store', () => {
  it('keeps small outputs and swaps big ones for a short reference', () => {
    const s = new ToolOutputStore(new DatabaseSync(':memory:'));
    expect(s.offload('x', { a: 1 })).toEqual({ a: 1 });
    const big = 'lorem ipsum '.repeat(2000) + ' the secret price is 42 rupees ' + 'dolor '.repeat(2000);
    const ref = s.offload('read_webpage', big) as { ref: string; chars: number };
    expect(JSON.stringify(ref).length).toBeLessThan(600);
    expect(JSON.stringify(ref).length / big.length).toBeLessThan(0.02);
    expect(ref.chars).toBe(big.length);
    expect(s.search(ref.ref, 'secret price')[0]!.text).toContain('42 rupees');
    expect(s.slice(ref.ref, 0, 11)!.text).toBe('lorem ipsum');
    expect(OFFLOAD_THRESHOLD).toBeGreaterThan(500);
  });
});

describe('voice helpers', async () => {
  const { sentences } = await import('../src/voice.js');
  it('splits replies into speakable sentences', () => {
    expect(sentences('Opened YouTube. Want me to play lo-fi? Sure!')).toEqual(['Opened YouTube.', 'Want me to play lo-fi?', 'Sure!']);
    expect(sentences('no punctuation here')).toEqual(['no punctuation here']);
  });
});

describe('voice model download', async () => {
  const { downloadVerified } = await import('../src/voice.js');
  const { mkdtempSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const body = Buffer.from('0123456789'.repeat(1000));
  const sha256 = createHash('sha256').update(body).digest('hex');
  const fakeFetch = (log: string[]) =>
    (async (_url: string, init?: { headers?: Record<string, string> }) => {
      const range = init?.headers?.range;
      log.push(range ?? 'full');
      const from = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
      return new Response(body.subarray(from), { status: range ? 206 : 200 });
    }) as unknown as typeof fetch;

  it('resumes a partial file and verifies it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jv-'));
    const dest = join(dir, 'm.bin');
    writeFileSync(`${dest}.part`, body.subarray(0, 4000));
    const log: string[] = [];
    await downloadVerified({ name: 'm.bin', url: 'x', bytes: body.length, sha256 }, dest, () => undefined, fakeFetch(log));
    expect(log).toEqual(['bytes=4000-']);
    expect(readFileSync(dest).equals(body)).toBe(true);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  it('rejects a file whose checksum does not match', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jv-'));
    await expect(downloadVerified({ name: 'm.bin', url: 'x', bytes: body.length, sha256: 'f'.repeat(64) }, join(dir, 'm.bin'), () => undefined, fakeFetch([]))).rejects.toThrow(/checksum mismatch/);
  }, 60000);
});

describe('cloud voice', async () => {
  const { encodeWav, decodeWav, VoiceEngine } = await import('../src/voice.js');
  const { createServer } = await import('node:http');
  it('round-trips WAV and talks to an OpenAI-compatible speech API', async () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1]), 16000);
    const d = decodeWav(wav);
    expect(d.sampleRate).toBe(16000);
    expect(d.pcm.readInt16LE(2)).toBe(16384);
    const seen: string[] = [];
    const srv = createServer((req, res) => {
      seen.push(`${req.url} ${req.headers.authorization}`);
      req.resume();
      req.on('end', () => {
        if (req.url === '/v1/audio/speech') res.end(encodeWav(new Float32Array(2400), 24000));
        else res.end(JSON.stringify({ text: 'hello there' }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    const chunks: { sampleRate: number }[] = [];
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'jvc-'));
    const v = new VoiceEngine(dir, { onAudio: (c) => chunks.push(c) });
    await expect(v.configure({ stt: 'cloud', tts: 'cloud' })).rejects.toThrow(/base URL and an API key/);
    const cfg = { stt: 'cloud' as const, tts: 'cloud' as const, cloud: { baseUrl: `http://127.0.0.1:${port}/v1/`, apiKey: 'sk-cloud', sttModel: 'whisper-1', ttsModel: 'tts-1', ttsVoice: 'alloy' } };
    expect((await v.configure(cfg)).state).toBe('missing'); // only the small voice detector is needed
    mkdirSync(join(dir, 'vad'));
    writeFileSync(join(dir, 'vad', 'silero_vad.onnx'), Buffer.alloc(643854));
    expect(await v.transcribe(new Float32Array(1600))).toBe('hello there');
    srv.close();
    expect(seen).toContain('/v1/audio/transcriptions Bearer sk-cloud');
  });
});
