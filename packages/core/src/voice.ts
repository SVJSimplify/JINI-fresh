import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Local speech for Jini, all on-device via sherpa-onnx (Apache-2.0):
 * Silero VAD finds where speech starts and stops, NVIDIA Parakeet TDT 0.6B v2 (CC-BY-4.0)
 * turns it into text, Kokoro-82M (Apache-2.0) speaks replies.
 */

const REL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
export const VOICE_MODELS = {
  vad: { url: `${REL}/asr-models/silero_vad.onnx`, file: 'silero_vad.onnx', bytes: 643854 },
  asr: { url: `${REL}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2`, dir: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', bytes: 482440461 },
  tts: { url: `${REL}/tts-models/kokoro-int8-multi-lang-v1_0.tar.bz2`, dir: 'kokoro-int8-multi-lang-v1_0', bytes: 132353410 }
} as const;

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

  private haveModels(): boolean {
    return existsSync(join(this.dir, VOICE_MODELS.vad.file)) && existsSync(join(this.dir, VOICE_MODELS.asr.dir)) && existsSync(join(this.dir, VOICE_MODELS.tts.dir));
  }

  private missingBytes(): number {
    let n = 0;
    if (!existsSync(join(this.dir, VOICE_MODELS.vad.file))) n += VOICE_MODELS.vad.bytes;
    if (!existsSync(join(this.dir, VOICE_MODELS.asr.dir))) n += VOICE_MODELS.asr.bytes;
    if (!existsSync(join(this.dir, VOICE_MODELS.tts.dir))) n += VOICE_MODELS.tts.bytes;
    return n;
  }

  /** Download any missing models (one time, about 615 MB), then load them. */
  async prepare(): Promise<VoiceStatus> {
    if (this.status.state === 'ready' || this.status.state === 'downloading') return this.status;
    try {
      mkdirSync(this.dir, { recursive: true });
      const total = this.missingBytes();
      let done = 0;
      const fetchTo = async (url: string, dest: string, item: string) => {
        const res = await fetch(url);
        if (!res.ok || !res.body) throw new Error(`download of ${item} failed: HTTP ${res.status}`);
        const tmp = `${dest}.part`;
        const counter = Readable.fromWeb(res.body as never);
        counter.on('data', (c: Buffer) => {
          done += c.length;
          this.set({ state: 'downloading', item, progress: total ? Math.min(1, done / total) : 1 });
        });
        await pipeline(counter, createWriteStream(tmp));
        renameSync(tmp, dest);
      };
      if (!existsSync(join(this.dir, VOICE_MODELS.vad.file))) await fetchTo(VOICE_MODELS.vad.url, join(this.dir, VOICE_MODELS.vad.file), 'voice detector');
      for (const [item, m] of [['speech recognizer', VOICE_MODELS.asr], ['voice', VOICE_MODELS.tts]] as const) {
        if (existsSync(join(this.dir, m.dir))) continue;
        const archive = join(this.dir, `${m.dir}.tar.bz2`);
        await fetchTo(m.url, archive, item);
        await extract(archive, this.dir);
        rmSync(archive, { force: true });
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
      const asr = join(this.dir, VOICE_MODELS.asr.dir);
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
      const tts = join(this.dir, VOICE_MODELS.tts.dir);
      this.tts = new this.sherpa.OfflineTts({
        model: { kokoro: { model: join(tts, 'model.int8.onnx'), voices: join(tts, 'voices.bin'), tokens: join(tts, 'tokens.txt'), lexicon: join(tts, 'lexicon-us-en.txt'), dataDir: join(tts, 'espeak-ng-data'), lang: 'en-us' }, numThreads: this.threads, provider: 'cpu' },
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
        { sileroVad: { model: join(this.dir, VOICE_MODELS.vad.file), threshold: 0.5, minSilenceDuration: 0.6, minSpeechDuration: 0.25, maxSpeechDuration: 30, windowSize: 512 }, sampleRate: SAMPLE_RATE, numThreads: 1 },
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

function extract(archive: string, dest: string): Promise<void> {
  // Windows 10+ ships bsdtar as tar.exe, which reads .tar.bz2.
  return new Promise((resolve, reject) => {
    const p = spawn('tar', ['-xjf', archive, '-C', dest], { stdio: 'ignore' });
    p.once('error', reject);
    p.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`could not unpack ${archive} (tar exit ${code})`))));
  });
}
