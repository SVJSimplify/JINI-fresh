import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Turn, level, rms, tidy, type Heard } from './turn.js';

/**
 * Listens and speaks, in a process of its own: recognising speech keeps a processor busy, and the rest of Jini
 * must not wait for it. Everything happens on this PC, no sound leaves it.
 */
export type ToWorker =
  | { t: 'load'; ears?: string; vad?: string; mouth?: string; threads: number }
  /** Only wait for the name. */
  | { t: 'spot'; dir: string }
  | { t: 'listen'; mode: 'dictate' | 'talk' }
  | { t: 'pcm'; pcm: Uint8Array }
  | { t: 'commit' }
  /** How long this person thinks between two parts of a sentence. 1 is usual. */
  | { t: 'pace'; k: number }
  | { t: 'deaf' }
  | { t: 'talking'; on: boolean; asks?: boolean }
  /** `quick`: nothing is being heard yet, so being early counts more than the last bit of polish. */
  | { t: 'say'; id: number; quick?: boolean; text: string; voice: number; speed: number; lang: string }
  | { t: 'hush' };

export type FromWorker =
  | { t: 'ready'; ears: boolean; mouth: boolean; rate: number }
  | { t: 'level'; v: number; speech: boolean }
  | { t: 'started' }
  | { t: 'woke' }
  | { t: 'partial'; text: string }
  | { t: 'final'; text: string; ms: number }
  | { t: 'audio'; id: number; pcm: Uint8Array; rate: number }
  | { t: 'said'; id: number; failed?: boolean }
  | { t: 'error'; message: string };

interface Sherpa {
  Vad: new (c: unknown, seconds: number) => { acceptWaveform(s: Float32Array): void; isDetected(): boolean; reset(): void; isEmpty(): boolean; pop(): void };
  OfflineRecognizer: { createAsync(c: unknown): Promise<Recognizer> };
  OfflineTts: { createAsync(c: unknown): Promise<Tts> };
  GenerationConfig: new (o: unknown) => unknown;
  KeywordSpotter: new (o: unknown) => Spotter;
}
interface SpotStream {
  acceptWaveform(o: { samples: Float32Array; sampleRate: number }): void;
}
interface Spotter {
  createStream(): SpotStream;
  isReady(s: SpotStream): boolean;
  decode(s: SpotStream): void;
  getResult(s: SpotStream): { keyword: string };
  reset(s: SpotStream): void;
}
interface Recognizer {
  createStream(): { acceptWaveform(o: { samples: Float32Array; sampleRate: number }): void };
  decodeAsync(s: unknown): Promise<{ text: string }>;
}
interface Tts {
  sampleRate: number;
  generateAsync(o: unknown): Promise<{ samples: Float32Array; sampleRate: number }>;
}

const send = (m: FromWorker) => process.send?.(m);
const RATE = 16000;
const WINDOW = 512;

let sherpa: Sherpa;
let ears: Recognizer | undefined;
let mouth: Tts | undefined;
let vad: InstanceType<Sherpa['Vad']> | undefined;
let turn: Turn | undefined;
let rest = new Float32Array(0);
let sentLevel = 0;
let pace = 1;

async function load(m: Extract<ToWorker, { t: 'load' }>): Promise<void> {
  sherpa ??= createRequire(import.meta.url)('sherpa-onnx-node') as Sherpa;
  if (m.ears && m.vad && !ears) {
    ears = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: join(m.ears, 'encoder.int8.onnx'), decoder: join(m.ears, 'decoder.int8.onnx'), joiner: join(m.ears, 'joiner.int8.onnx') },
        tokens: join(m.ears, 'tokens.txt'),
        numThreads: m.threads,
        provider: 'cpu',
        modelType: 'nemo_transducer'
      }
    });
    // Soft voices stay under the usual 0.5.
    vad = new sherpa.Vad({ sileroVad: { model: m.vad, threshold: 0.32, minSpeechDuration: 0.12, minSilenceDuration: 0.28, windowSize: WINDOW, maxSpeechDuration: 600 }, sampleRate: RATE, numThreads: 1, provider: 'cpu' }, 60);
    // The first question should not pay for warming up.
    await hear(new Float32Array(RATE));
  }
  if (m.mouth && !mouth) {
    const f = (n: string) => join(m.mouth!, n);
    mouth = await sherpa.OfflineTts.createAsync({
      model: {
        supertonic: { durationPredictor: f('duration_predictor.int8.onnx'), textEncoder: f('text_encoder.int8.onnx'), vectorEstimator: f('vector_estimator.int8.onnx'), vocoder: f('vocoder.int8.onnx'), ttsJson: f('tts.json'), unicodeIndexer: f('unicode_indexer.bin'), voiceStyle: f('voice.bin') },
        numThreads: m.threads,
        provider: 'cpu'
      },
      maxNumSentences: 1
    });
  }
  send({ t: 'ready', ears: !!ears, mouth: !!mouth, rate: mouth?.sampleRate ?? 0 });
}

async function hear(samples: Float32Array): Promise<string> {
  const s = ears!.createStream();
  s.acceptWaveform({ samples, sampleRate: RATE });
  return tidy((await ears!.decodeAsync(s)).text);
}

function listen(mode: 'dictate' | 'talk'): void {
  if (!vad || !ears) return void send({ t: 'error', message: 'Listening is not set up yet.' });
  vad.reset();
  rest = new Float32Array(0);
  turn = new Turn({
    mode,
    pace: () => pace,
    hear,
    on: (h: Heard) => {
      if (h.t === 'final') send({ t: 'final', text: h.text, ms: h.ms });
      else if (h.t === 'partial') send({ t: 'partial', text: h.text });
      else send({ t: 'started' });
    },
    fail: (e) => send({ t: 'error', message: e.message })
  });
}

/**
 * The model hears in pieces of a third of a second, and a name that falls across two of them is missed at times.
 * So it listens twice, half a piece apart. Tried with 40 calls at four different moments each, that and the stronger
 * score raised what is heard from 78 to 93 of 100, for about a twentieth of one processor core.
 */
const HALF_PIECE = 2560;
let spotter: { on: Spotter; streams: SpotStream[] } | undefined;
let wokeAt = 0;
function spot(dir: string): void {
  sherpa ??= createRequire(import.meta.url)('sherpa-onnx-node') as Sherpa;
  const part = (n: string) => join(dir, `${n}-epoch-12-avg-2-chunk-16-left-64.int8.onnx`);
  const on = new sherpa.KeywordSpotter({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: { transducer: { encoder: part('encoder'), decoder: part('decoder'), joiner: part('joiner') }, tokens: join(dir, 'tokens.txt'), numThreads: 1, provider: 'cpu' },
    keywordsFile: join(dir, 'jini.txt'),
    maxActivePaths: 4,
    numTrailingBlanks: 1,
    keywordsScore: 2.5,
    keywordsThreshold: 0.2
  });
  spotter = { on, streams: [on.createStream(), on.createStream()] };
  spotter.streams[1]!.acceptWaveform({ samples: new Float32Array(HALF_PIECE), sampleRate: RATE });
}
function waitForName(raw: Uint8Array): void {
  const n = raw.byteLength >> 1;
  const view = new DataView(raw.buffer, raw.byteOffset, n * 2);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  const { on, streams } = spotter!;
  for (const stream of streams) {
    stream.acceptWaveform({ samples, sampleRate: RATE });
    while (on.isReady(stream)) {
      on.decode(stream);
      if (!on.getResult(stream).keyword) continue;
      on.reset(stream);
      // Usually both hear it, one a moment after the other.
      if (Date.now() - wokeAt > 1500) send({ t: 'woke' });
      wokeAt = Date.now();
    }
  }
}

function pcm(raw: Uint8Array): void {
  if (spotter) return waitForName(raw);
  if (!turn || !vad) return;
  const n = raw.byteLength >> 1;
  const view = new DataView(raw.buffer, raw.byteOffset, n * 2);
  const all = new Float32Array(rest.length + n);
  all.set(rest);
  for (let i = 0; i < n; i++) all[rest.length + i] = view.getInt16(i * 2, true) / 32768;
  let at = 0;
  for (; at + WINDOW <= all.length; at += WINDOW) {
    const w = all.slice(at, at + WINDOW);
    const loud = turn.louder(w);
    vad.acceptWaveform(loud);
    while (!vad.isEmpty()) vad.pop();
    turn.push(loud, vad.isDetected(), rms(w));
    if (Date.now() - sentLevel > 60) {
      sentLevel = Date.now();
      send({ t: 'level', v: level(loud), speech: vad.isDetected() });
    }
  }
  rest = all.slice(at);
}

// Sentences are spoken in order. Hushing drops what has not been started, and the one being made is thrown away.
let line: Extract<ToWorker, { t: 'say' }>[] = [];
let making = false;
let age = 0;
async function speak(): Promise<void> {
  if (making || !mouth) return;
  making = true;
  try {
    for (let m = line.shift(); m; m = line.shift()) {
      const mine = age;
      try {
        const cfg = new sherpa.GenerationConfig({ sid: m.voice, speed: m.speed, numSteps: m.quick ? 5 : 8, extra: { lang: m.lang } });
        const a = await mouth.generateAsync({ text: m.text, sid: m.voice, speed: m.speed, enableExternalBuffer: true, generationConfig: cfg });
        if (mine !== age) continue;
        const out = new Int16Array(a.samples.length);
        for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, a.samples[i]!)) * 32767;
        send({ t: 'audio', id: m.id, pcm: new Uint8Array(out.buffer), rate: a.sampleRate });
        send({ t: 'said', id: m.id });
      } catch (e) {
        send({ t: 'error', message: (e as Error).message });
        send({ t: 'said', id: m.id, failed: true });
      }
    }
  } finally {
    making = false;
  }
}

process.on('message', (m: ToWorker) => {
  try {
    if (m.t === 'load') void load(m).catch((e: Error) => send({ t: 'error', message: e.message }));
    else if (m.t === 'spot') spot(m.dir);
    else if (m.t === 'listen') listen(m.mode);
    else if (m.t === 'pcm') pcm(m.pcm);
    else if (m.t === 'commit') turn?.commit();
    else if (m.t === 'pace') pace = m.k;
    else if (m.t === 'deaf') turn = undefined;
    else if (m.t === 'talking') turn?.jiniTalks(m.on, m.asks);
    else if (m.t === 'say') {
      line.push(m);
      void speak();
    } else if (m.t === 'hush') {
      line = [];
      age++;
    }
  } catch (e) {
    send({ t: 'error', message: (e as Error).message });
  }
});
process.on('disconnect', () => process.exit(0));
