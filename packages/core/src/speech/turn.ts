/**
 * Decides when a person has started, is still thinking, and has finished speaking. Kept apart from the
 * sound engine so that it can be tested without one.
 */
export type Heard = { t: 'started' } | { t: 'partial'; text: string } | { t: 'final'; text: string; ms: number };

export interface TurnDeps {
  mode: 'dictate' | 'talk';
  hear(samples: Float32Array): Promise<string>;
  on(h: Heard): void;
  fail(e: Error): void;
  rate?: number;
  /** The least time between two looks at one sentence while it is still being spoken. */
  lookMs?: number;
  /** How long this person thinks between two parts of a sentence. 1 is usual. */
  pace?(): number;
}

/** A pause this long ends a sentence that sounds complete. Shorter ones cut off people who stop to think. */
const DONE_MS = 900;
const ASKED_MS = 700;
/** Nothing says that it is complete, and nothing that it is not. */
const MAYBE_MS = 1250;
/** "Open the" or "and then": more is coming. */
const OPEN_MS = 2200;
/** Long talk is written down piece by piece, or every look at it would take longer than the last. */
const PIECE_S = 14;
const BEFORE_S = 0.45;
const AFTER_S = 0.35;
const LONGEST_S = 28;

const OPEN_END = /(?:^|\s)(?:and|or|but|so|because|the|a|an|my|your|his|her|their|to|of|with|from|into|if|uh|um|uhm|er|hmm|i'm|let's)[,.… ]*$/i;
/** These also end a whole sentence ("turn it on."), so a full stop is believed. */
const MAYBE_END = /(?:^|\s)(?:then|also|like|this|that's|for|in|on|at|by|about|is|are|was|when|which|who|i|we|you|it's|can|could|would|please|open|search|find|click|type|play|send)[,… ]*$/i;
/** Sounds, not words. */
const NOISE = /^(?:(?:uh+|um+|uhm+|erm*|h+m+|mm+|mhm+|mm-?hmm+|ah+|oh+|huh|eh)[\s,.!?…-]*)+$/i;
/** Said while listening. They do not mean "stop talking". */
const NODS = /^(?:(?:uh-?huh|mm-?hmm|mhm|yeah|yep|yes|ok|okay|right|sure|i see|got it|cool|nice|great|wow)[\s,.!?]*){1,2}$/i;

export const endsOpen = (text: string): boolean => /[,…-]$/.test(text.trim()) || (!/[?!]$/.test(text.trim()) && OPEN_END.test(text.trim())) || MAYBE_END.test(text.trim());
export const isNoise = (text: string): boolean => !/[\p{L}\p{N}]/u.test(text) || NOISE.test(text.trim());
export const isNod = (text: string): boolean => NODS.test(text.trim());

/** How long to wait after the last word before answering. */
export function patience(text: string, mode: 'dictate' | 'talk'): number {
  if (endsOpen(text)) return OPEN_MS;
  const long = text.trim().split(/\s+/).length > 2;
  // A question that is out is out.
  const ms = long && /\?$/.test(text.trim()) ? ASKED_MS : long && /[.!।]$/.test(text.trim()) ? DONE_MS : MAYBE_MS;
  // Someone who dictates stops to think more often.
  return mode === 'dictate' ? ms + 250 : ms;
}

/** Jini's name is not in any dictionary. "A genie in a bottle" is left alone. */
export function tidy(text: string): string {
  return text
    .replace(/\b(?:[Gg]in+[iy]e?|[Jj]in+[iy]e?|[Jj]ean+ie)(?=[A-Z][a-z])/g, 'Jini ')
    .replace(/\b(?:ginn?[iy]e?|jinn?[iy]e?|jean+ie|j\.? ?n\.? ?i\b\.?|j-n-i)(?![\w])/gi, 'Jini')
    .replace(/\bgenie(?!\s+(?:in|out)\b|s\b|\w)/gi, (g, at: number, all: string) => (/\b(?:a|the|magic)\s+$/i.test(all.slice(0, at)) ? g : 'Jini'))
    // Said to Jini, a name that sounds like it is Jini.
    .replace(/^((?:hey|hi|hello|ok|okay|thanks|thank you)[, ]+)(?:jimmy|jimi|jenny|gemini|gina|johnny|journey|jiminy|jini)\b/i, '$1Jini')
    .replace(/\s+/g, ' ')
    .trim();
}

export function level(s: Float32Array): number {
  let sum = 0;
  for (const x of s) sum += x * x;
  return Math.min(1, Math.sqrt(sum / Math.max(1, s.length)) * 5);
}

export class Turn {
  private readonly rate: number;
  private chunks: Float32Array[] = [];
  private samples = 0;
  private speaking = false;
  private quiet = 0;
  private spoken = 0;
  /** Written down already, of a long turn. */
  private done = '';
  private latest = '';
  private busy = false;
  private asked = 0;
  private nextLook = 0;
  private endAt?: number;
  private gen = 0;
  private covered = 0;
  private over = false;
  private peak = 0.02;
  private jini = false;
  private told = false;
  /** To know whether to stop speaking, the words are needed soon, whatever that costs. */
  private every(): number {
    return this.jini ? 350 : (this.d.lookMs ?? 350);
  }

  constructor(private readonly d: TurnDeps) {
    this.rate = d.rate ?? 16000;
  }

  /** While Jini speaks, a nod is not an interruption, and more is needed to count as speech. After a question, "yes" is the answer. */
  jiniTalks(on: boolean, asks = false): void {
    this.jini = on && !asks;
  }

  /** Soft speech is made louder before anything looks at it. Noise alone is not: it stays under the limit. */
  louder(w: Float32Array): Float32Array {
    let top = 0;
    for (const x of w) top = Math.max(top, Math.abs(x));
    this.peak = top > this.peak ? top : Math.max(0.004, this.peak * 0.98);
    const gain = Math.min(24, Math.max(1, 0.35 / this.peak));
    return gain === 1 ? w : w.map((x) => Math.max(-1, Math.min(1, x * gain)));
  }

  push(w: Float32Array, speech: boolean): void {
    if (this.over) return;
    this.chunks.push(w);
    this.samples += w.length;
    if (speech) {
      this.quiet = 0;
      this.endAt = undefined;
      this.spoken += w.length;
      if (!this.speaking) {
        this.speaking = true;
        this.nextLook = this.spoken + (this.rate * this.every()) / 1000;
      }
      if (!this.told && !this.jini && this.spoken > this.rate * 0.16) this.tell();
      if (this.spoken >= this.nextLook) this.look();
    } else if (this.speaking || this.spoken) {
      this.speaking = false;
      this.quiet += w.length;
      const ms = (this.quiet / this.rate) * 1000;
      // The words are read as soon as the voice stops, so the answer does not have to wait for that later.
      if (this.quiet === w.length) this.look(true);
      if (this.endAt !== undefined && ms >= this.endAt && !this.busy) return this.close();
      if (ms > 4200 && !this.busy) return this.close();
      if (this.samples / this.rate > PIECE_S && ms > 450 && !this.busy && this.latest) this.cut();
    } else if (this.samples > this.rate * BEFORE_S) {
      // Only what came just before the first word is kept.
      while (this.chunks.length > 1 && this.samples - this.chunks[0]!.length > this.rate * BEFORE_S) this.samples -= this.chunks.shift()!.length;
    }
    if (this.speaking && this.samples / this.rate > LONGEST_S && !this.busy && this.latest) this.cut();
  }

  /** The person pressed the button: take what there is. */
  commit(): void {
    if (this.over) return;
    if (!this.spoken) return this.d.on({ t: 'final', text: this.done, ms: 0 });
    this.close();
  }

  private tell(): void {
    if (this.told) return;
    this.told = true;
    this.d.on({ t: 'started' });
  }

  private audio(): Float32Array {
    const out = new Float32Array(this.samples + Math.round(this.rate * AFTER_S));
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }

  private look(last = false): void {
    if (this.busy) {
      if (last) this.asked = 1;
      return;
    }
    const spokenThen = this.spoken;
    const t0 = Date.now();
    const gen = this.gen;
    const upTo = this.samples;
    this.busy = true;
    void this.d
      .hear(this.audio())
      .then((text) => {
        if (gen !== this.gen) return;
        this.covered = upTo;
        this.latest = text;
        const all = this.all();
        if (!isNoise(all) && (!this.jini || !isNod(all))) {
          this.tell();
          this.d.on({ t: 'partial', text: all });
        }
        this.endAt = isNoise(all) ? 500 : patience(all, this.d.mode) * (this.d.pace?.() ?? 1);
      })
      .catch((e: Error) => {
        this.endAt = 1200;
        this.d.fail(e);
      })
      .finally(() => {
        this.busy = false;
        const took = Date.now() - t0;
        this.nextLook = this.spoken + (this.rate * Math.max(this.every(), took * 1.6)) / 1000;
        // Something was said while it was being read.
        if (this.asked && (gen !== this.gen || this.spoken > spokenThen) && !this.speaking) {
          this.asked = 0;
          this.look(true);
        } else this.asked = 0;
      });
  }

  private all(): string {
    return [this.done, this.latest].filter(Boolean).join(' ');
  }

  private cut(): void {
    this.done = this.all();
    this.latest = '';
    let drop = this.covered;
    while (this.chunks.length && drop >= this.chunks[0]!.length) {
      const c = this.chunks.shift()!;
      drop -= c.length;
      this.samples -= c.length;
    }
    this.covered = 0;
  }

  private close(): void {
    const t0 = Date.now();
    const samples = this.audio();
    const before = this.done;
    const fresh = this.quiet > 0 && !!this.latest && !this.busy;
    const nod = this.jini;
    this.reset();
    const end = (text: string) => {
      const all = [before, text].filter(Boolean).join(' ');
      if (isNoise(all) || (nod && isNod(all))) return this.d.on({ t: 'final', text: '', ms: Date.now() - t0 });
      this.d.on({ t: 'final', text: all, ms: Date.now() - t0 });
    };
    if (fresh) return end(this.lastText);
    void this.d.hear(samples).then(end).catch((e: Error) => this.d.fail(e));
  }

  private lastText = '';
  private reset(): void {
    this.lastText = this.latest;
    this.gen++;
    this.covered = 0;
    this.chunks = [];
    this.samples = this.quiet = this.spoken = this.asked = 0;
    this.speaking = this.told = false;
    this.done = this.latest = '';
    this.endAt = undefined;
  }
}
