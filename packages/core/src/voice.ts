import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Local speech for Jini, all on-device via sherpa-onnx (Apache-2.0):
 * Silero VAD finds where speech starts and stops, NVIDIA Parakeet TDT 0.6B v2 (CC-BY-4.0)
 * turns it into text, Kokoro-82M (Apache-2.0) speaks replies.
 */

const HF = 'https://huggingface.co';
const PARAKEET = `${HF}/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/resolve/84b478d541cdbf0c296a7ab5f1e20a6f8f998114`;
const KOKORO = `${HF}/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/57adb37fc0e8d4bd430cfc1b8f8c2294945b9af2`;

export interface ModelFile {
  dir: string;
  name: string;
  url: string;
  bytes: number;
  sha256: string;
  label: string;
}

/** Every file is fetched on its own (no archives to unpack) from a pinned revision and checked by size and SHA-256. */
export const VOICE_FILES: ModelFile[] = [
  { dir: 'vad', name: 'silero_vad.onnx', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx', bytes: 643854, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6', label: 'voice detector' },
  { dir: 'asr', name: 'tokens.txt', url: `${PARAKEET}/tokens.txt`, bytes: 9384, sha256: 'ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d', label: 'speech recognizer' },
  { dir: 'asr', name: 'decoder.int8.onnx', url: `${PARAKEET}/decoder.int8.onnx`, bytes: 7257753, sha256: '4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41', label: 'speech recognizer' },
  { dir: 'asr', name: 'joiner.int8.onnx', url: `${PARAKEET}/joiner.int8.onnx`, bytes: 1739080, sha256: '77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428', label: 'speech recognizer' },
  { dir: 'asr', name: 'encoder.int8.onnx', url: `${PARAKEET}/encoder.int8.onnx`, bytes: 652282309, sha256: '92a10bd9c23936ea0566c29f963bc57c2a5df4261b6a8921c39abea66557ca8b', label: 'speech recognizer' },
  { dir: 'tts', name: 'tokens.txt', url: `${KOKORO}/tokens.txt`, bytes: 687, sha256: '6ebb6bb288f20f3ae8d004d3c2ca27697da27c037d75e81a60e2a6a663f95425', label: 'voice' },
  { dir: 'tts', name: 'lexicon-us-en.txt', url: `${KOKORO}/lexicon-us-en.txt`, bytes: 5956885, sha256: '7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14', label: 'voice' },
  { dir: 'tts', name: 'voices.bin', url: `${KOKORO}/voices.bin`, bytes: 28200960, sha256: '1c5a5b983d3d50d8586d437a51f3faa2da7919ce76a013c081e65671a3447c29', label: 'voice' },
  { dir: 'tts', name: 'model.int8.onnx', url: `${KOKORO}/model.int8.onnx`, bytes: 114202993, sha256: '75635ea3b85a32d00094dcdd61a258aba87c160f7c264c304a7b3ae9d734195e', label: 'voice' }
];

export const SAMPLE_RATE = 16000;

export type VoiceStatus =
  | { state: 'missing'; downloadBytes: number }
  | { state: 'downloading'; progress: number; item: string }
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'error'; error: string };

export interface VoiceEvents {
  onStatus?(s: VoiceStatus): void;
  onSpeechStart?(client: string): void;
  onTranscript?(client: string, text: string): void;
  onAudio?(chunk: { id: string; seq: number; sampleRate: number; pcm: string; last: boolean }): void;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Sherpa = any;

function loadSherpa(): Sherpa {
  // Native addon: shipped next to the bundled core, never bundled.
  return createRequire(import.meta.url)('sherpa-onnx-node');
}

function int16ToFloat(b64: string): Float32Array {
  const buf = Buffer.from(b64, 'base64');
  const out = new Float32Array(buf.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}

function floatToInt16B64(f: Float32Array): string {
  const buf = Buffer.alloc(f.length * 2);
  for (let i = 0; i < f.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f[i]! * 32767))), i * 2);
  return buf.toString('base64');
}

/** Split a reply so the first sentence can start playing while the rest is generated. */
export function sentences(text: string): string[] {
  return (text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

export class VoiceEngine {
  private status: VoiceStatus;
  private sherpa?: Sherpa;
  private recognizer?: any;
  private tts?: any;
  private readonly vads = new Map<string, { vad: any; speaking: boolean }>();
  private speakGen = 0;

  constructor(
    private readonly dir: string,
    private readonly events: VoiceEvents = {},
    private readonly threads = 2
  ) {
    this.status = this.haveModels() ? { state: 'loading' } : { state: 'missing', downloadBytes: this.missingBytes() };
  }

  getStatus(): VoiceStatus {
    return this.status;
  }

  private set(s: VoiceStatus): void {
    this.status = s;
    this.events.onStatus?.(s);
  }

  private path(f: ModelFile): string {
    return join(this.dir, f.dir, f.name);
  }

  private present(f: ModelFile): boolean {
    try {
      return statSync(this.path(f)).size === f.bytes;
    } catch {
      return false;
    }
  }

  private haveModels(): boolean {
    return VOICE_FILES.every((f) => this.present(f));
  }

  private missingBytes(): number {
    return VOICE_FILES.filter((f) => !this.present(f)).reduce((n, f) => n + f.bytes, 0);
  }

  /** Download any missing model files (one time, about 810 MB), then load them. Resumable and verified. */
  async prepare(): Promise<VoiceStatus> {
    if (this.status.state === 'ready' || this.status.state === 'downloading') return this.status;
    const todo = VOICE_FILES.filter((f) => !this.present(f));
    const total = todo.reduce((n, f) => n + f.bytes, 0);
    let done = 0;
    try {
      for (const f of todo) {
        mkdirSync(join(this.dir, f.dir), { recursive: true });
        this.set({ state: 'downloading', item: f.label, progress: total ? done / total : 1 });
        await downloadVerified(f, this.path(f), (n) => this.set({ state: 'downloading', item: f.label, progress: total ? Math.min(1, (done + n) / total) : 1 }));
        done += f.bytes;
      }
      await this.load();
    } catch (e) {
      this.set({ state: 'error', error: (e as Error).message });
    }
    return this.status;
  }

  /** Load models if they are on disk. Safe to call at start-up. */
  async load(): Promise<void> {
    if (!this.haveModels()) return;
    this.set({ state: 'loading' });
    try {
      this.sherpa ??= loadSherpa();
      const asr = join(this.dir, 'asr');
      this.recognizer = await this.sherpa.OfflineRecognizer.createAsync({
        featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
        modelConfig: {
          transducer: { encoder: join(asr, 'encoder.int8.onnx'), decoder: join(asr, 'decoder.int8.onnx'), joiner: join(asr, 'joiner.int8.onnx') },
          tokens: join(asr, 'tokens.txt'),
          modelType: 'nemo_transducer',
          numThreads: this.threads,
          provider: 'cpu'
        }
      });
      const tts = join(this.dir, 'tts');
      this.tts = new this.sherpa.OfflineTts({
        model: { kokoro: { model: join(tts, 'model.int8.onnx'), voices: join(tts, 'voices.bin'), tokens: join(tts, 'tokens.txt'), lexicon: join(tts, 'lexicon-us-en.txt'), lang: 'en-us' }, numThreads: this.threads, provider: 'cpu' },
        maxNumSentences: 1
      });
      await this.tts.generateAsync({ text: 'Ready.', sid: 0, speed: 1 }); // warm-up so the first reply is not slow
      this.set({ state: 'ready' });
    } catch (e) {
      this.set({ state: 'error', error: `could not load voice models: ${(e as Error).message}` });
    }
  }

  private vadFor(client: string) {
    let v = this.vads.get(client);
    if (!v) {
      const vad = new this.sherpa.Vad(
        { sileroVad: { model: join(this.dir, 'vad', 'silero_vad.onnx'), threshold: 0.5, minSilenceDuration: 0.6, minSpeechDuration: 0.25, maxSpeechDuration: 30, windowSize: 512 }, sampleRate: SAMPLE_RATE, numThreads: 1 },
        60
      );
      v = { vad, speaking: false };
      this.vads.set(client, v);
    }
    return v;
  }

  /** Feed 16 kHz mono int16 PCM (base64). Emits onSpeechStart, then onTranscript when the user stops talking. */
  async feed(client: string, pcmB64: string): Promise<void> {
    if (this.status.state !== 'ready') throw new Error('voice models are not ready');
    const v = this.vadFor(client);
    const samples = int16ToFloat(pcmB64);
    for (let i = 0; i + 512 <= samples.length; i += 512) v.vad.acceptWaveform(samples.subarray(i, i + 512));
    const detected = v.vad.isDetected();
    if (detected && !v.speaking) this.events.onSpeechStart?.(client);
    v.speaking = detected;
    while (!v.vad.isEmpty()) {
      const seg = v.vad.front(false);
      v.vad.pop();
      const text = await this.transcribe(seg.samples as Float32Array);
      if (text) this.events.onTranscript?.(client, text);
    }
  }

  /** Flush whatever was said so far (push-to-talk release). */
  async flush(client: string): Promise<void> {
    const v = this.vads.get(client);
    if (!v) return;
    v.vad.flush();
    v.speaking = false;
    while (!v.vad.isEmpty()) {
      const seg = v.vad.front(false);
      v.vad.pop();
      const text = await this.transcribe(seg.samples as Float32Array);
      if (text) this.events.onTranscript?.(client, text);
    }
  }

  async transcribe(samples: Float32Array): Promise<string> {
    const stream = this.recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    await this.recognizer.decodeAsync(stream);
    return String(this.recognizer.getResult(stream).text ?? '').trim();
  }

  /** Speak text sentence by sentence; each chunk is emitted as soon as it is ready. Returns the utterance id. */
  speak(text: string, voiceId = 0, speed = 1.05): string {
    if (this.status.state !== 'ready') throw new Error('voice models are not ready');
    const gen = ++this.speakGen;
    const id = `utt-${gen}`;
    void (async () => {
      const parts = sentences(text);
      for (let seq = 0; seq < parts.length; seq++) {
        if (gen !== this.speakGen) return;
        const audio = await this.tts.generateAsync({ text: parts[seq], sid: voiceId, speed });
        if (gen !== this.speakGen) return;
        this.events.onAudio?.({ id, seq, sampleRate: audio.sampleRate, pcm: floatToInt16B64(audio.samples), last: seq === parts.length - 1 });
      }
    })().catch((e) => this.set({ state: 'error', error: `speech failed: ${(e as Error).message}` }));
    return id;
  }

  /** Barge-in: stop generating speech. */
  stopSpeaking(): void {
    this.speakGen++;
  }

  dropClient(client: string): void {
    this.vads.delete(client);
  }
}

export const RETRIES = Number(process.env.JINI_DOWNLOAD_RETRIES ?? 4);

/**
 * Download one file to `dest`, resuming a partial `.part` file with an HTTP Range request,
 * retrying with back-off, then checking size and SHA-256 before it is moved into place.
 */
export async function downloadVerified(f: Pick<ModelFile, 'url' | 'bytes' | 'sha256' | 'name'>, dest: string, onBytes: (n: number) => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  const part = `${dest}.part`;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      let have = existsSync(part) ? statSync(part).size : 0;
      if (have > f.bytes) {
        rmSync(part, { force: true });
        have = 0;
      }
      if (have < f.bytes) {
        const res = await fetchImpl(f.url, { headers: have ? { range: `bytes=${have}-` } : {}, redirect: 'follow' });
        if (res.status === 200 && have) have = 0; // server ignored the range: start over
        else if (!(res.ok || res.status === 206)) throw new Error(`HTTP ${res.status}`);
        if (!res.body) throw new Error('empty response');
        const out = createWriteStream(part, { flags: have ? 'a' : 'w' });
        let got = have;
        const counted = Readable.fromWeb(res.body as never);
        counted.on('data', (c: Buffer) => {
          got += c.length;
          onBytes(got);
        });
        await pipeline(counted, out);
      }
      const size = statSync(part).size;
      if (size !== f.bytes) throw new Error(`size ${size}, expected ${f.bytes}`);
      const hash = createHash('sha256');
      await pipeline(createReadStream(part), hash);
      const digest = hash.digest('hex');
      if (digest !== f.sha256) {
        rmSync(part, { force: true });
        throw new Error('checksum mismatch');
      }
      renameSync(part, dest);
      return;
    } catch (e) {
      lastErr = e;
      if (attempt < RETRIES) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  throw new Error(`Could not download ${f.name}: ${(lastErr as Error)?.message ?? lastErr}. Check your internet connection and try again; finished parts are kept.`);
}
