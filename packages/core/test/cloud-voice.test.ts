import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Store } from '../src/store.js';
import { VoiceBox } from '../src/speech/box.js';
import { CLOUD, CloudSpeech, Gate, inParts, pieces, wav } from '../src/speech/cloud.js';
import type { FromWorker } from '../src/speech/worker.js';

type Call = { url: string; init: RequestInit };
const KEY = 'secret-key-123';
const sound = (seconds: number, rate = 16000) => new Uint8Array(Math.round(seconds * rate) * 2).fill(20);
/** Both services, as their documentation describes them. */
function service(o: { heard?: string; status?: (url: string) => number | undefined; body?: string; audio?: Uint8Array } = {}) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const bad = o.status?.(url);
    if (bad) return new Response(o.body ?? '{}', { status: bad });
    if (url.includes('/v1/listen')) return Response.json({ results: { channels: [{ alternatives: [{ transcript: o.heard ?? 'Hello, I am ready.' }] }] } });
    if (url.includes('/speech-to-text')) return Response.json({ text: o.heard ?? 'Hello, I am ready.' });
    if (url.includes('/v2/voices')) return Response.json({ voices: [{ voice_id: 'v1', name: 'George - Warm Storyteller', labels: { accent: 'british', gender: 'male' } }] });
    return new Response((o.audio ?? sound(1)) as never);
  };
  return { calls, fetch };
}
const box = (fetch: ReturnType<typeof service>['fetch']) => {
  const dir = mkdtempSync(join(tmpdir(), 'jini-cloud-'));
  const heard: FromWorker[] = [];
  const onSwitch = vi.fn();
  const store = new Store(':memory:');
  return { heard, onSwitch, store, v: new VoiceBox({ dataDir: dir, store, fetch, detector: () => new Gate(), onStatus: vi.fn(), on: (m) => heard.push(m), onSwitch }) };
};
/** 40 ms pieces, as the microphone sends them. */
function talk(v: { post(m: { t: 'pcm'; pcm: Uint8Array }): void }, seconds: number, loud: number) {
  for (let i = 0; i < seconds * 25; i++) {
    const s = new Int16Array(640);
    for (let k = 0; k < 640; k++) s[k] = Math.sin(k / 3) * loud * 32767;
    v.post({ t: 'pcm', pcm: new Uint8Array(s.buffer) });
  }
}
const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f()).toBe(true);
};

describe('a key for the voice', () => {
  it('is tried in both directions, kept, and never shown', async () => {
    const s = service();
    const b = box(s.fetch);
    expect(b.v.status().state).toBe('missing');
    const state = await b.v.connect('deepgram', ` ${KEY} `);
    expect(s.calls.map((c) => new URL(c.url).pathname)).toEqual(['/v2/speak', '/v1/listen']);
    expect(state).toMatchObject({ now: 'deepgram', voice: 'flux-warren-en', lang: 'en' });
    expect(b.v.status()).toMatchObject({ state: 'ready', where: 'cloud', service: 'Deepgram' });
    expect(JSON.stringify([state, b.v.status(), b.v.state()])).not.toContain(KEY);
    expect(b.v.installed()).toBe(true);
    await b.v.wake();
  });
  it('is not kept when it does not work, and says why', async () => {
    const no = async (status: number, body = '{}', id = 'deepgram') => box(service({ status: () => status, body }).fetch).v.connect(id, KEY);
    await expect(no(401)).rejects.toThrow('did not accept the key');
    await expect(no(402)).rejects.toThrow('no credit left');
    await expect(no(401, '{"detail":{"status":"quota_exceeded"}}', 'elevenlabs')).rejects.toThrow('no credit left');
    await expect(no(403, '{"detail":{"status":"missing_permissions"}}', 'elevenlabs')).rejects.toThrow('may not do this');
    const b = box(service({ status: () => 401 }).fetch);
    await b.v.connect('deepgram', KEY).catch(() => undefined);
    expect(b.v.status().state).toBe('missing');
    await expect(b.v.connect('deepgram', 'two words')).rejects.toThrow('does not look like');
    await expect(b.v.connect('constructor', KEY)).rejects.toThrow('do not know');
  });
  it('stays when the person goes back to this PC, and goes when it is forgotten', async () => {
    const b = box(service().fetch);
    await b.v.connect('elevenlabs', KEY);
    expect(b.v.useHere()).toMatchObject({ now: undefined });
    expect(b.v.state().services.find((s) => s.id === 'elevenlabs')!.key).toBeTruthy();
    await b.v.connect('elevenlabs', '');
    expect(b.v.status().service).toBe('ElevenLabs');
    b.v.forget('elevenlabs');
    expect(b.v.status().where).toBe('here');
    expect(JSON.stringify(b.store.getSetting('voice.cloud'))).not.toContain(KEY);
    expect(b.onSwitch).toHaveBeenCalled();
  });
  it('voices of the account can be chosen, others are left alone', async () => {
    const b = box(service().fetch);
    await b.v.connect('elevenlabs', KEY);
    expect(await b.v.voices()).toEqual([{ id: 'v1', name: 'George', about: 'british, male' }]);
    expect(b.v.choose({ voice: 'v1', lang: 'te' })).toMatchObject({ voice: 'v1', lang: 'te' });
    expect(b.v.choose({ voice: '../../x', lang: 'xx' })).toMatchObject({ voice: 'v1', lang: 'te' });
  });
});

describe('listening and speaking with a service', () => {
  it('sends a sentence, not the silence around it', async () => {
    const s = service({ heard: 'Hey ginny, open Notepad for me.' });
    const b = box(s.fetch);
    await b.v.connect('deepgram', KEY);
    s.calls.length = 0;
    b.v.post({ t: 'listen', mode: 'talk' });
    talk(b.v, 5, 0.0005);
    await new Promise((r) => setTimeout(r, 20));
    expect(s.calls).toHaveLength(0);
    talk(b.v, 1.5, 0.2);
    talk(b.v, 0.5, 0.0005);
    await until(() => b.heard.some((m) => m.t === 'partial'));
    talk(b.v, 1, 0.0005);
    await until(() => b.heard.some((m) => m.t === 'final'));
    expect(b.heard.find((m) => m.t === 'final')).toMatchObject({ text: 'Hey Jini, open Notepad for me.' });
    expect(s.calls).toHaveLength(1);
    const sent = s.calls[0]!.init.body as Uint8Array;
    expect(sent.length / 32000).toBeLessThan(3);
    expect(Buffer.from(sent).toString('latin1', 0, 4)).toBe('RIFF');
  });
  it('hears soft speech, and not a steady hum', () => {
    const g = new Gate();
    const w = (v: number) => new Float32Array(512).map((_, i) => Math.sin(i / 3) * v);
    let heard = false;
    for (let i = 0; i < 100; i++) heard = g.speech(w(0.003)) || heard;
    expect(heard).toBe(false);
    for (let i = 0; i < 6; i++) heard = g.speech(w(0.025)) || heard;
    expect(heard).toBe(true);
  });
  it('speaks in order, in pieces, and stops at once', async () => {
    const b = box(service({ audio: wav(sound(1, 24000), 24000) }).fetch);
    await b.v.connect('deepgram', KEY);
    const say = (id: number) => b.v.post({ t: 'say', id, text: `Sentence ${id}.`, voice: 0, speed: 1.05, lang: 'en' });
    say(1);
    say(2);
    await until(() => b.heard.filter((m) => m.t === 'said').length === 2);
    const audio = b.heard.flatMap((m) => (m.t === 'audio' ? [m] : []));
    expect(audio.filter((m) => m.id === 1).length).toBeGreaterThan(2);
    // The header of a sound file is not part of the sound.
    expect(audio.filter((m) => m.id === 1).reduce((n, m) => n + m.pcm.length, 0)).toBe(48000);
    b.heard.length = 0;
    say(3);
    say(4);
    b.v.post({ t: 'hush' });
    await new Promise((r) => setTimeout(r, 30));
    expect(b.heard).toEqual([]);
  });
  it('after trouble the conversation is not stuck waiting for a sentence', async () => {
    let bad = false;
    const b = box(service({ status: () => (bad ? 402 : undefined) }).fetch);
    await b.v.connect('deepgram', KEY);
    bad = true;
    for (const id of [1, 2, 3]) b.v.post({ t: 'say', id, text: 'Hello.', voice: 0, speed: 1, lang: 'en' });
    await until(() => b.heard.filter((m) => m.t === 'said').length === 3);
    expect(b.heard.filter((m) => m.t === 'error')).toEqual([{ t: 'error', message: 'Your Deepgram account has no credit left.' }]);
  });
  it('asks each service the way it wants to be asked', async () => {
    const s = service();
    const net = { key: KEY, signal: AbortSignal.timeout(1000), fetch: s.fetch };
    await CLOUD.deepgram.speak(net, { text: 'Hi.', voice: 'flux-warren-en', speed: 1.07, rate: 24000 });
    await CLOUD.deepgram.speak(net, { text: 'नमस्ते', voice: 'flux-warren-en', speed: 1.4, rate: 24000 });
    await CLOUD.elevenlabs.speak(net, { text: 'Hi.', voice: 'v1', speed: 1.4, rate: 24000 });
    await CLOUD.elevenlabs.hear(net, sound(1), 'te');
    const q = (i: number) => new URL(s.calls[i]!.url).searchParams;
    expect(Object.fromEntries(q(0))).toEqual({ model: 'flux-warren-en', encoding: 'linear16', container: 'none', sample_rate: '24000', speed: '1.05' });
    expect([q(1).get('model'), q(1).get('speed')]).toEqual(['flux-arjun-hi', '1.15']);
    expect(q(2).get('output_format')).toBe('pcm_24000');
    expect(JSON.parse(s.calls[2]!.init.body as string).voice_settings).toEqual({ speed: 1.2 });
    const form = s.calls[3]!.init.body as FormData;
    expect([form.get('model_id'), form.get('file_format'), form.get('language_code')]).toEqual(['scribe_v2', 'pcm_s16le_16', 'te']);
    expect((form.get('file') as Blob).size).toBe(32000);
  });
  it('an account without the newest voice model gets the one before', async () => {
    const s = service();
    const fetch = async (u: string, i: RequestInit) => (String(i.body).includes('eleven_v4_turbo') ? new Response('{}', { status: 422 }) : s.fetch(u, i));
    await CloudSpeech.check(CLOUD.elevenlabs, KEY, fetch);
    expect(String(s.calls[0]!.init.body)).toContain('eleven_flash_v2_5');
  });
  it('keeps samples whole when pieces arrive cut in the middle', async () => {
    const from = async function* () {
      for (const n of [3, 5001, 1, 4000, 2]) yield new Uint8Array(n);
    };
    const got: number[] = [];
    for await (const p of pieces(from())) got.push(p.length);
    expect(got.every((n) => n % 2 === 0)).toBe(true);
    expect(got.reduce((a, b) => a + b)).toBe(9006);
  });
});

describe('Sarvam', () => {
  const sarvam = (o: { status?: number; body?: string } = {}) => {
    const calls: Call[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (o.status) return new Response(o.body ?? '{}', { status: o.status });
      return url.endsWith('/speech-to-text') ? Response.json({ request_id: 'r', transcript: 'Hello, I am ready.', language_code: 'en-IN' }) : new Response(sound(1) as never);
    };
    return { calls, fetch, net: { key: KEY, signal: AbortSignal.timeout(2000), fetch } };
  };
  const body = (c: Call) => JSON.parse(c.init.body as string);
  it('is tried both ways and then used, with its own voices', async () => {
    const s = sarvam();
    const b = box(s.fetch);
    expect(await b.v.connect('sarvam', KEY)).toMatchObject({ now: 'sarvam', voice: 'ratan', lang: 'en' });
    expect(s.calls.map((c) => c.url)).toEqual(['https://api.sarvam.ai/text-to-speech/stream', 'https://api.sarvam.ai/speech-to-text']);
    expect(s.calls.every((c) => (c.init.headers as Record<string, string>)['api-subscription-key'] === KEY)).toBe(true);
    const voices = await b.v.voices();
    expect([voices.length, new Set(voices.map((v) => v.id)).size]).toEqual([37, 37]);
    expect(b.v.choose({ voice: 'priya', lang: 'auto' })).toMatchObject({ voice: 'priya', lang: 'auto' });
    b.v.post({ t: 'say', id: 1, text: 'Done.', voice: 0, speed: 1.05, lang: 'en' });
    await until(() => b.heard.some((m) => m.t === 'said'));
    expect(body(s.calls[2]!)).toMatchObject({ speaker: 'priya', model: 'bulbul:v3', language_code: 'en-IN', pace: 1.05, speech_sample_rate: 24000, output_audio_codec: 'linear16' });
  });
  it('reads each language as what it is, English words in it too', async () => {
    const s = sarvam();
    for (const text of ['Hello', 'नमस्ते', 'మీ file ready', 'வணக்கம்', 'ನಮಸ್ಕಾರ']) await CLOUD.sarvam.speak(s.net, { text, voice: 'ratan', speed: 1, rate: 24000 });
    expect(s.calls.map((c) => body(c).language_code)).toEqual(['en-IN', 'hi-IN', 'te-IN', 'ta-IN', 'kn-IN']);
  });
  it('hears in the language that was chosen, or finds out', async () => {
    const s = sarvam();
    for (const l of ['en', 'te', 'auto'] as const) await CLOUD.sarvam.hear(s.net, sound(1), l);
    const f = s.calls.map((c) => c.init.body as FormData);
    expect(f.map((x) => [x.get('model'), x.get('mode'), x.get('language_code'), x.get('keyterms')])).toEqual([['saaras:v4', 'transcribe', 'en-IN', '["Jini"]'], ['saaras:v4', 'codemix', 'te-IN', '["Jini"]'], ['saaras:v4', 'codemix', 'unknown', '["Jini"]']]);
  });
  it('gets long speech in parts under 30 seconds, cut where it is quiet, with nothing lost', async () => {
    const pcm = sound(65);
    pcm.fill(0, 25 * 32000, 25 * 32000 + 9600);
    const parts = inParts(pcm, 28, 16000);
    expect(parts.every((p) => p.length <= 28 * 32000 && p.length % 2 === 0)).toBe(true);
    expect(Buffer.concat(parts).equals(Buffer.from(pcm))).toBe(true);
    expect(parts[0]!.length / 32000).toBeCloseTo(25.1, 0);
    const s = sarvam();
    expect(await CLOUD.sarvam.hear(s.net, pcm, 'en')).toBe('Hello, I am ready. Hello, I am ready. Hello, I am ready.');
    expect(inParts(sound(5), 28, 16000)).toHaveLength(1);
  });
  it('says plainly what is wrong with the key or the account', async () => {
    const no = (status: number, code: string) => box(sarvam({ status, body: JSON.stringify({ error: { code, message: 'x' } }) }).fetch).v.connect('sarvam', KEY);
    await expect(no(403, 'invalid_api_key_error')).rejects.toThrow('Sarvam did not accept the key');
    await expect(no(429, 'insufficient_quota_error')).rejects.toThrow('no credit left');
    await expect(no(429, 'rate_limit_exceeded_error')).rejects.toThrow('too many requests');
  });
});

describe('a service of your own', () => {
  const own = { url: 'https://voice.example.com/v1/audio/speech/', hears: 'whisper-1', speaks: 'kokoro', voice: 'bm_george' };
  const openai = (o: { wav?: boolean } = {}) => {
    const calls: Call[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/audio/transcriptions')) return Response.json({ text: 'Hello, I am ready.' });
      if (o.wav && String(init.body).includes('"pcm"')) return new Response('{}', { status: 400 });
      return new Response((o.wav ? wav(sound(1, 22050), 22050) : sound(1, 24000)) as never);
    };
    return { calls, fetch };
  };
  it('is asked at the address the person gave, with their models and voice', async () => {
    const s = openai();
    const b = box(s.fetch);
    const state = await b.v.connect('custom', KEY, own);
    expect(s.calls.map((c) => c.url)).toEqual(['https://voice.example.com/v1/audio/speech', 'https://voice.example.com/v1/audio/transcriptions']);
    expect(JSON.parse(s.calls[0]!.init.body as string)).toMatchObject({ model: 'kokoro', voice: 'bm_george', response_format: 'pcm' });
    expect((s.calls[1]!.init.body as FormData).get('model')).toBe('whisper-1');
    expect(state).toMatchObject({ now: 'custom', voice: 'bm_george', custom: { url: 'https://voice.example.com/v1' } });
    expect(b.v.status().service).toBe('voice.example.com');
  });
  it('may send wav, at its own rate', async () => {
    const b = box(openai({ wav: true }).fetch);
    await b.v.connect('custom', '', own);
    b.v.post({ t: 'say', id: 1, text: 'Hello.', voice: 0, speed: 1, lang: 'en' });
    await until(() => b.heard.some((m) => m.t === 'said'));
    expect(b.heard.flatMap((m) => (m.t === 'audio' ? [m.rate] : [])).every((r) => r === 22050)).toBe(true);
  });
  it('never sends a key in the open, or to another address than it was given for', async () => {
    const s = openai();
    const b = box(s.fetch);
    await expect(b.v.connect('custom', KEY, { ...own, url: 'http://voice.example.com/v1' })).rejects.toThrow('https://');
    await b.v.connect('custom', KEY, own);
    s.calls.length = 0;
    await b.v.connect('custom', '', { ...own, url: 'http://localhost:8880/v1' });
    expect(JSON.stringify(s.calls.map((c) => c.init.headers))).not.toContain(KEY);
  });
});
