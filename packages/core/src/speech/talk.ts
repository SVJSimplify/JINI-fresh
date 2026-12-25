import { spoken } from '../voice.js';
import { isNod } from './turn.js';
import type { Speech } from './index.js';
import type { FromWorker } from './worker.js';

/**
 * A spoken conversation. What the person says goes to the chat like a typed message. The answer is spoken
 * sentence by sentence while it is still being written, and stops at once when the person speaks.
 */
export interface TalkDeps {
  speech: Pick<Speech, 'wake' | 'post' | 'use'>;
  handle(text: string, sessionId: string, note: string): Promise<{ reply: string; /** Work was begun for it. */ job?: number }>;
  cancel(sessionId: string): void;
  /** The person has begun or ended speaking. News from the background waits for a pause. */
  busy?(on: boolean): void;
  /** A yes or no to an open question. Undefined when there is none. */
  answer(text: string): 'yes' | 'no' | 'on screen' | 'which' | undefined;
  emit(e: { type: 'voice.state'; state: TalkState; mode?: Mode } | { type: 'voice.heard'; text: string; final: boolean } | { type: 'voice.level'; v: number } | { type: 'voice.hush' } | { type: 'voice.duck'; on: boolean } | { type: 'voice.error'; message: string } | { type: 'voice.woke'; ready: boolean } | { type: 'voice.saying'; id: number; text: string }): void;
  play(id: number, pcm: Uint8Array, rate: number): void;
  voice(): { sid: number; speed: number };
  fillerMs?: number;
  /** Remembers how long this person thinks between two parts of a sentence. */
  pace?: { get(): number; set(k: number): void };
  /** Someone who goes on this soon after an answer was begun had not finished. */
  /** The user said stop, and nothing else. */
  stopped?(): void;
  goesOnMs?: number;
  holdMs?: number;
  /** Called by its name, it goes back to waiting after this long without a word. */
  quietMs?: number;
}
export type Mode = 'dictate' | 'talk';
export type TalkState = 'off' | 'waking' | 'listening' | 'hearing' | 'thinking' | 'speaking';

export const SPOKEN_NOTE =
  '\n\n(Not from the user. This was spoken, and your answer is read aloud while you write it. Talk the way a person talks: one to three short sentences, the answer first. No lists, headings, tables, links, code or emoji. If there is more, offer it in a few words. Before a step that takes a moment, say in one short sentence what you are doing. The words come from speech recognition, so a name can be spelled wrong: take the likely one. If it matters and you are not sure, ask one short question.)';

const STOP = /^(?:(?:jini|hey|ok|okay|no|please)[, ]*)*(?:stop|stop it|stop talking|be quiet|quiet|shut up|cancel|cancel that|never ?mind|enough|wait|hold on)[.! ]*$/i;
/** Said in the middle of work, this changes the work instead of adding to it. */
const TURNS_ROUND = /^(?:no\b|not\b|wait\b|stop\b|actually\b|instead\b|sorry\b|i meant\b|i mean\b|forget\b)/i;
const NAME_ONLY = /^(?:(?:hey|hi|hello|ok|okay|yo)[, ]+)?jini[.!?, ]*$/i;
/** Longer answers stay in the chat. */
const MOST = 900;
const FILLERS = ['One moment.', 'Let me have a look.', 'Just a second.'];

/** Cuts text into pieces to speak, as it arrives. */
export class Sentences {
  private text = '';
  private code = false;
  private first = true;

  add(piece: string): string[] {
    this.text += piece;
    const out: string[] = [];
    for (;;) {
      const fence = this.text.indexOf('```');
      if (this.code) {
        if (fence < 0) return out;
        this.text = this.text.slice(fence + 3);
        this.code = false;
        continue;
      }
      // A full stop only ends a sentence when something follows it: "3.5" and "example.com" go on.
      const m = /[.!?।]+["')\]]*(?=\s)|\n+/.exec(this.text);
      const end = m ? m.index + m[0].length : -1;
      if (fence >= 0 && (end < 0 || fence < end)) {
        this.push(out, this.text.slice(0, fence));
        this.text = this.text.slice(fence + 3);
        this.code = true;
        continue;
      }
      if (end < 0) break;
      if (/\b(?:e\.g|i\.e|mr|mrs|ms|dr|vs|etc|approx|no)\.$/i.test(this.text.slice(0, end).trim()) && !m![0].includes('\n')) {
        const next = /[.!?।]+(?=\s)|\n+/.exec(this.text.slice(end));
        if (!next) break;
        this.push(out, this.text.slice(0, end + next.index + next[0].length));
        this.text = this.text.slice(end + next.index + next[0].length);
        continue;
      }
      this.push(out, this.text.slice(0, end));
      this.text = this.text.slice(end);
    }
    // The first words count most. A long first sentence starts at its comma.
    if (this.first && !out.length) {
      const comma = /^.{24,}?[,;:](?=\s)/s.exec(this.text);
      if (comma) {
        this.push(out, comma[0]);
        this.text = this.text.slice(comma[0].length);
      }
    }
    return out;
  }

  rest(): string[] {
    const out: string[] = [];
    if (!this.code) this.push(out, this.text);
    this.text = '';
    this.code = false;
    this.first = true;
    return out;
  }

  private push(out: string[], s: string): void {
    const say = spoken(s, 100000);
    if (!/[\p{L}\p{N}]/u.test(say)) return;
    this.first = false;
    out.push(say);
  }
}

export class Talk {
  state: TalkState = 'off';
  private mode: Mode = 'dictate';
  private session = '';
  private next = 1;
  private readonly made = new Set<number>();
  private playing = false;
  private cut = new Sentences();
  private saidNow = 0;
  private more = false;
  private turn = 0;
  private open = 0;
  private filler?: NodeJS.Timeout;
  private nth = 0;
  private ducked = false;
  private asked = false;
  private goal = '';
  private early: Uint8Array[] = [];
  private called = false;
  private quiet?: NodeJS.Timeout;
  /** What was said last, while nothing has come of it yet: no sound, and no step taken. */
  private fresh?: { text: string; at: number };
  /** The person speaks on after a pause that was taken for the end. The answer waits, and is given up once there are words. */
  private goesOn?: string;
  private holding?: NodeJS.Timeout;
  private byHand = false;
  private held: string[] = [];
  private readonly dropped = new Set<number>();

  constructor(private readonly d: TalkDeps) {}

  on(): boolean {
    return this.state !== 'off';
  }
  talking(): boolean {
    return this.on() && this.mode === 'talk';
  }
  sessionId(): string {
    return this.session;
  }

  /** `called`: by its name. `before` is what was said right after it, while it was still waking up. */
  async start(mode: Mode, sessionId = '', called?: { before: Uint8Array[] }): Promise<void> {
    this.mode = mode;
    this.session = sessionId;
    this.called = !!called;
    this.early = [...(called?.before ?? [])];
    this.set('waking');
    try {
      await this.d.speech.wake();
    } catch (e) {
      this.stop();
      throw e;
    }
    if ((this.state as TalkState) === 'off') return;
    this.d.speech.use(true);
    this.d.speech.post({ t: 'pace', k: this.d.pace?.get() ?? 1 });
    this.d.speech.post({ t: 'listen', mode });
    // What was said while it woke up is not lost.
    for (const b of this.early.splice(0)) this.d.speech.post({ t: 'pcm', pcm: b });
    this.set('listening');
  }

  stop(): void {
    this.hush();
    clearTimeout(this.filler);
    clearTimeout(this.quiet);
    clearTimeout(this.holding);
    this.byHand = false;
    this.d.speech.post({ t: 'deaf' });
    this.d.speech.use(false);
    this.playing = false;
    this.set('off');
  }

  pcm(b: Uint8Array): void {
    if (this.state === 'waking') {
      this.early.push(b);
      // Twenty seconds, in pieces of 40 ms.
      if (this.early.length > 500) this.early.shift();
    } else if (this.on()) this.d.speech.post({ t: 'pcm', pcm: b });
  }
  /** The person pressed the check mark: that was all, whatever else can be heard. */
  commit(): void {
    if (this.mode === 'talk' && this.state === 'hearing') {
      this.byHand = true;
      this.set('thinking');
    }
    this.d.speech.post({ t: 'commit' });
  }

  /** The window has begun or ended playing. Only it knows when the last sound is out. */
  played(on: boolean): void {
    this.playing = on;
    if (on) this.fresh = undefined;
    this.d.speech.post({ t: 'talking', on, asks: this.asked });
    if (!this.talking()) return;
    if (on) this.set('speaking');
    else if (!this.made.size && this.state === 'speaking') this.set(this.open ? 'thinking' : 'listening');
  }

  /** From the listening process. */
  heard(m: FromWorker): void {
    if (m.t === 'audio') {
      if (this.made.has(m.id)) this.d.play(m.id, m.pcm, m.rate);
      return;
    }
    if (m.t === 'said') {
      this.made.delete(m.id);
      if (m.failed && !this.made.size && !this.playing && (this.state === 'speaking' || this.state === 'thinking')) this.set(this.open ? 'thinking' : 'listening');
      return;
    }
    if (m.t === 'error') {
      this.d.emit({ type: 'voice.error', message: m.message });
      if (/stopped by itself/.test(m.message)) this.stop();
      // What was said got lost on the way, so there is nothing to answer.
      else if (this.state === 'hearing' || (this.byHand && !this.open)) this.set(this.open ? 'thinking' : 'listening');
      return;
    }
    if (!this.on()) return;
    if (m.t === 'level') {
      this.d.emit({ type: 'voice.level', v: m.v });
      // Jini gets quieter the moment someone speaks, and only stops once there are words.
      if (this.playing && m.speech !== this.ducked) this.d.emit({ type: 'voice.duck', on: (this.ducked = m.speech) });
      return;
    }
    if (m.t === 'started') {
      if (this.playing) this.hush();
      else if (this.mode === 'talk' && this.fresh && this.open <= 1 && Date.now() - this.fresh.at < (this.d.goesOnMs ?? 4000)) {
        this.goesOn = this.fresh.text;
        clearTimeout(this.holding);
        // Something is heard, but no words come of it. An answer does not wait for that.
        this.holding = setTimeout(() => this.letGo(), this.d.holdMs ?? 3500);
      }
      this.set('hearing');
    } else if (m.t === 'partial') {
      clearTimeout(this.holding);
      // The answer began while the person was still speaking.
      if (this.mode === 'talk' && this.playing) this.hush();
      this.d.emit({ type: 'voice.heard', text: m.text, final: false });
    }
    else if (m.t === 'final') this.final(m.text);
  }

  private final(text: string): void {
    this.d.emit({ type: 'voice.heard', text, final: true });
    if (this.ducked) this.d.emit({ type: 'voice.duck', on: (this.ducked = false) });
    if (this.mode === 'dictate') return this.set('listening');
    clearTimeout(this.holding);
    const byHand = this.byHand;
    this.byHand = false;
    const before = this.goesOn;
    this.goesOn = undefined;
    if (byHand && !text) this.d.emit({ type: 'voice.error', message: 'I did not catch any words. Come a little closer to the microphone, or say it again.' });
    if (!text) {
      // It was only a noise, so the answer that waited is given.
      for (const s of this.held.splice(0)) this.say(s);
      return this.set(this.playing ? 'speaking' : this.open ? 'thinking' : 'listening');
    }
    const held = this.held.splice(0);
    const go = () => held.splice(0).forEach((s) => this.say(s));
    // Only its name: it is listening.
    if (NAME_ONLY.test(text)) {
      go();
      this.say('Yes?');
      return this.set(this.open ? 'thinking' : 'listening');
    }
    const yes = this.d.answer(text);
    if (yes) {
      go();
      this.asked = false;
      if (yes === 'on screen') this.say('For this one, please press the button on the screen.');
      else if (yes === 'which') this.say('There is more than one question open. Please choose on the screen.');
      return this.set(this.open ? 'thinking' : 'listening');
    }
    if (STOP.test(text)) {
      this.hush();
      if (this.open) this.d.cancel(this.session);
      this.d.stopped?.();
      return this.set('listening');
    }
    if (before) {
      this.learn(0.18);
      if (this.open) this.dropped.add(this.turn);
      this.hush();
      if (this.open) this.d.cancel(this.session);
      return void this.ask(`${before.replace(/[.…]+$/, '')} ${text}`);
    }
    go();
    this.learn(-0.02);
    // "Okay" on its own, when nothing was asked, needs no answer.
    if (this.open && isNod(text)) return this.set('thinking');
    if (this.open && TURNS_ROUND.test(text)) this.d.cancel(this.session);
    void this.ask(text);
    // Sent by hand, so it was finished.
    if (byHand) this.fresh = undefined;
  }

  private letGo(): void {
    if (!this.goesOn) return;
    this.goesOn = undefined;
    for (const s of this.held.splice(0)) this.say(s);
  }

  /** Cut off too early, it waits longer from now on. As long as that does not happen, it gets quicker again. */
  private learn(by: number): void {
    if (!this.d.pace) return;
    const k = Math.round(Math.min(1.8, Math.max(0.85, this.d.pace.get() + by)) * 100) / 100;
    if (k === this.d.pace.get()) return;
    this.d.pace.set(k);
    this.d.speech.post({ t: 'pace', k });
  }

  private async ask(text: string): Promise<void> {
    const mine = ++this.turn;
    this.open++;
    this.cut = new Sentences();
    this.saidNow = 0;
    this.more = false;
    this.goal = '';
    this.asked = false;
    this.fresh = { text, at: Date.now() };
    this.set('thinking');
    clearTimeout(this.filler);
    this.filler = setTimeout(() => {
      if (mine === this.turn && !this.saidNow && this.state === 'thinking' && !this.asked) this.say(FILLERS[this.nth++ % FILLERS.length]!);
    }, this.d.fillerMs ?? 2600);
    try {
      const r = await this.d.handle(text, this.session, SPOKEN_NOTE);
      // Something else was asked meanwhile. This answer is told when it is there.
      // Only words came of it so far, or something has been done already.
      if (mine === this.turn && (r.job || !this.goal)) this.fresh = undefined;
      if (this.dropped.delete(mine)) return;
      if (mine !== this.turn) return this.news(this.session, r.reply);
      for (const s of this.cut.rest()) this.speakPart(s);
      // Some answers come in one piece, without being written word by word.
      if (!this.saidNow) for (const s of [...new Sentences().add(`${r.reply}\n`)]) this.speakPart(s);
    } catch (e) {
      if (mine === this.turn && !/cancel|abort|stopped/i.test((e as Error).message)) this.say('Sorry, that did not work. Please try again.');
      if (mine === this.turn) this.fresh = undefined;
    } finally {
      this.open--;
      this.dropped.delete(mine);
      if (mine === this.turn) {
        clearTimeout(this.filler);
        if (this.talking() && !this.playing && !this.made.size && this.state === 'thinking') this.set('listening');
      }
    }
  }

  /** The answer, as it is written. */
  delta(goalId: string, piece: string): void {
    if (!this.talking() || goalId !== this.goal || !this.open) return;
    for (const s of this.cut.add(piece)) this.speakPart(s);
  }

  /** A turn has begun in this chat. Only the newest one is spoken as it is written. */
  begun(sessionId: string | undefined, goalId: string): void {
    if (this.talking() && sessionId === this.session) this.goal = goalId;
  }

  /** The model goes on to a step. What it said before it is complete. */
  step(goalId: string): void {
    if (!this.talking() || goalId !== this.goal) return;
    // From here on something has been done for it, and that is not taken back by a word.
    this.fresh = undefined;
    for (const s of this.cut.rest()) this.speakPart(s);
  }

  /** News of work in the background, told when nobody is speaking. */
  news(sessionId: string | undefined, text: string): void {
    if (this.talking() && sessionId === this.session) this.say(spoken(text, 260));
  }

  question(text: string): void {
    if (!this.talking()) return;
    this.asked = true;
    this.say(text);
  }

  private speakPart(s: string): void {
    if (this.saidNow > MOST) {
      if (!this.more) this.say('The rest is in the chat.');
      this.more = true;
      return;
    }
    this.saidNow += s.length;
    this.say(s);
  }

  say(text: string): void {
    const t = text.trim();
    if (!t) return;
    if (this.goesOn) return void this.held.push(t);
    const id = this.next++;
    this.made.add(id);
    const v = this.d.voice();
    this.d.emit({ type: 'voice.saying', id, text: t });
    this.d.speech.post({ t: 'say', id, quick: !this.playing && this.made.size === 1, text: t, voice: v.sid, speed: v.speed, lang: /[\u0900-\u097f]/.test(t) ? 'hi' : 'en' });
  }

  hush(): void {
    this.held = [];
    this.made.clear();
    this.cut.rest();
    // What is still being written of that answer is not spoken any more either.
    this.saidNow = MOST + 1;
    this.more = true;
    this.d.speech.post({ t: 'hush' });
    this.d.emit({ type: 'voice.hush' });
  }

  private set(state: TalkState): void {
    if (state === this.state) return;
    clearTimeout(this.quiet);
    // Nobody pressed a button to begin, so nobody has to press one to end.
    if (this.called && state === 'listening') this.quiet = setTimeout(() => this.state === 'listening' && !this.playing && !this.made.size && this.stop(), this.d.quietMs ?? 9000);
    if (state === 'hearing' || this.state === 'hearing') this.d.busy?.(state === 'hearing');
    this.state = state;
    this.d.emit({ type: 'voice.state', state, mode: this.mode });
  }
}
