import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Tells a voice from everything else. Loudness alone takes a fan, a keyboard or a door for speech, and a soft
 * end of a sentence for silence. A small model (Silero, 0.6 MB, comes with Jini) knows the difference.
 */
export interface Detector {
  /** One window of 512 samples at 16 kHz. */
  speech(w: Float32Array): boolean;
}
interface Vad {
  acceptWaveform(s: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  pop(): void;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = 'silero_vad.onnx';
export const detectorFile = (): string | undefined => [join(HERE, FILE), join(HERE, '..', '..', 'assets', FILE), join(HERE, '..', 'assets', FILE)].find((p) => existsSync(p));

/** Quiet voices are lifted for the model, slowly, so that the lift itself is not heard as a sound. */
export class Lift {
  private peak = 0.05;
  constructor(private readonly most = 8) {}
  apply(w: Float32Array): Float32Array {
    let top = 0;
    for (const x of w) top = Math.max(top, Math.abs(x));
    this.peak = top > this.peak ? top : Math.max(0.35 / this.most, this.peak * 0.995);
    const gain = Math.max(1, 0.35 / this.peak);
    return gain === 1 ? w : w.map((x) => Math.max(-1, Math.min(1, x * gain)));
  }
}

/** Undefined when it cannot run here. Loudness has to do then. */
export function voiceDetector(): Detector | undefined {
  const model = detectorFile();
  if (!model) return undefined;
  try {
    const { Vad } = createRequire(import.meta.url)('sherpa-onnx-node') as { Vad: new (c: unknown, seconds: number) => Vad };
    const vad = new Vad({ sileroVad: { model, threshold: 0.4, minSpeechDuration: 0.1, minSilenceDuration: 0.3, windowSize: 512, maxSpeechDuration: 600 }, sampleRate: 16000, numThreads: 1, provider: 'cpu' }, 30);
    const lift = new Lift();
    return {
      speech(w) {
        vad.acceptWaveform(lift.apply(w));
        while (!vad.isEmpty()) vad.pop();
        return vad.isDetected();
      }
    };
  } catch {
    return undefined;
  }
}

/** Everything that was said, made evenly loud in one go. Doing it piece by piece would bend the sound that has to be understood. */
export function even(s: Float32Array): Float32Array {
  // The loudest hundredth is left out: one knock on the table is not the voice.
  const all: number[] = [];
  for (let i = 0; i + 160 <= s.length; i += 160) {
    let top = 0;
    for (let k = i; k < i + 160; k++) top = Math.max(top, Math.abs(s[k]!));
    all.push(top);
  }
  if (!all.length) return s;
  const loud = all.sort((a, b) => a - b)[Math.floor((all.length - 1) * 0.98)]!;
  const gain = Math.min(12, 0.5 / Math.max(0.0001, loud));
  return gain <= 1.05 ? s : s.map((x) => Math.max(-1, Math.min(1, x * gain)));
}
