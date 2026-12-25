import type { FromWorker, ToWorker } from './worker.js';
import { even, voiceDetector, type Detector } from './detect.js';
import { Turn, level, tidy } from './turn.js';

/**
 * Ears and a voice from a service on the internet, for people who do not want the models on their PC.
 * Nothing is downloaded. What is said goes to the service, but only from the first word to the end of a
 * sentence: silence is told from speech here, and never sent.
 */
export type CloudId = 'deepgram' | 'elevenlabs' | 'sarvam' | 'custom';
/** Any service or program that speaks the way most do: /audio/transcriptions and /audio/speech. */
export interface Custom {
  url: string;
  hears: string;
  speaks: string;
  voice: string;
}
export type Lang = 'en' | 'hi' | 'te' | 'auto';
export interface CloudVoice {
  id: string;
  name: string;
  about?: string;
}
interface Speak {
  text: string;
  voice: string;
  speed: number;
  rate: number;
}
export interface CloudService {
  id: CloudId;
  name: string;
  about: string;
  keyUrl: string;
  langs: Lang[];
  voice: string;
  hear(net: Net, pcm: Uint8Array, lang: Lang, rate?: number): Promise<string>;
  speak(net: Net, s: Speak): Promise<Response>;
  voices(net: Net): Promise<CloudVoice[]>;
}
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
interface Net {
  key: string;
  signal: AbortSignal;
  fetch: Fetch;
}

/** Indian English has a model of its own at Deepgram, and it hears it much better. */
const HERE_IN_INDIA = /^Asia\/(Kolkata|Calcutta)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone);
const HEAR_RATE = 16000;
const SPEAK_RATE = 24000;
const WINDOW = 512;
const HEAR_MS = 20000;

export const isHindi = (s: string) => /[\u0900-\u097f]/.test(s);
export const isTelugu = (s: string) => /[\u0c00-\u0c7f]/.test(s);
const round = (n: number, low: number, high: number) => Math.round(Math.min(high, Math.max(low, n)) * 20) / 20;

/** Trouble with the service, in words for the person. `fatal`: trying again will not help. */
export class CloudTrouble extends Error {
  constructor(
    message: string,
    readonly fatal: boolean,
    readonly status = 0
  ) {
    super(message);
  }
}

async function ask(name: string, net: Net, url: string, init: RequestInit): Promise<Response> {
  let r: Response;
  try {
    r = await net.fetch(url, { ...init, signal: net.signal });
  } catch (e) {
    if (net.signal.aborted && !/timeout/i.test(String((net.signal.reason as Error)?.name))) throw e;
    throw new CloudTrouble(/timeout/i.test(`${(e as Error).name} ${(net.signal.reason as Error)?.name ?? ''}`) ? `${name} did not answer in time.` : `I could not reach ${name}. Is this PC online?`, false);
  }
  if (r.ok) return r;
  const body = (await r.text().catch(() => '')).slice(0, 2000);
  if (r.status === 402 || /quota|insufficient|credit|payment/i.test(body)) throw new CloudTrouble(`Your ${name} account has no credit left.`, true, r.status);
  if (r.status === 401 || r.status === 403) throw new CloudTrouble(/missing_permissions|permission|scope/i.test(body) ? `That ${name} key may not do this. Make one that allows speech to text and text to speech.` : `${name} did not accept the key. Copy it again, complete and without spaces.`, true, r.status);
  if (r.status === 429) throw new CloudTrouble(`${name} is getting too many requests right now. Try again in a moment.`, false, r.status);
  throw new CloudTrouble(`${name} answered with a problem (${r.status}).`, false, r.status);
}

const deepgram: CloudService = {
  id: 'deepgram',
  name: 'Deepgram',
  about: 'Quick, with British, Indian and American voices',
  keyUrl: 'https://console.deepgram.com/',
  langs: ['en', 'hi', 'te'],
  voice: 'flux-warren-en',
  async hear(net, pcm, lang) {
    const q = new URLSearchParams({ model: 'nova-3', smart_format: 'true', language: lang === 'hi' || lang === 'te' ? lang : HERE_IN_INDIA ? 'en-IN' : 'en', ...(lang === 'en' ? { keyterm: 'Jini' } : {}) });
    const r = await ask(this.name, net, `https://api.deepgram.com/v1/listen?${q}`, { method: 'POST', headers: { authorization: `Token ${net.key}`, 'content-type': 'audio/wav' }, body: wav(pcm, HEAR_RATE) as never });
    const j = (await r.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
    return j.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '';
  },
  speak(net, s) {
    const hindi = isHindi(s.text);
    // An English voice cannot read Hindi.
    const model = hindi && !s.voice.endsWith('-hi') ? 'flux-arjun-hi' : s.voice;
    const q = new URLSearchParams({ model, encoding: 'linear16', container: 'none', sample_rate: String(s.rate), speed: String(model.endsWith('-en') ? round(s.speed, 0.5, 1.5) : round(s.speed, 0.85, 1.15)) });
    return ask(this.name, net, `https://api.deepgram.com/v2/speak?${q}`, { method: 'POST', headers: { authorization: `Token ${net.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: s.text.slice(0, 1900) }) });
  },
  async voices() {
    return DEEPGRAM_VOICES;
  }
};

/** From Deepgram's own list. The ones it puts first, and a few more British and Indian ones. */
const DEEPGRAM_VOICES: CloudVoice[] = (
  [
    ['warren', 'British'], ['colin', 'British'], ['sean', 'British'], ['rufus', 'British'], ['florence', 'British'], ['harriet', 'British'],
    ['rohan', 'Indian'], ['naveen', 'Indian'], ['priya', 'Indian'], ['meena', 'Indian'],
    ['jordan', 'American'], ['cole', 'American'], ['sienna', 'American'], ['hannah', 'American'],
    ['maeve', 'Irish'], ['ross', 'Australian'], ['tegan', 'Australian']
  ] as const
).map(([n, about]) => ({ id: `flux-${n}-en`, name: n[0]!.toUpperCase() + n.slice(1), about }));

/** The newest quick one first. An account that may not use it gets the one before. */
const ELEVEN_MODELS = ['eleven_v4_turbo', 'eleven_flash_v2_5'];
let elevenAt = 0;
const elevenlabs: CloudService = {
  id: 'elevenlabs',
  name: 'ElevenLabs',
  about: 'The most natural voices, also in Hindi and Telugu',
  keyUrl: 'https://elevenlabs.io/app/settings/api-keys',
  langs: ['auto', 'en', 'hi', 'te'],
  voice: 'JBFqnCBsd6RMkjVDRZzb',
  async hear(net, pcm, lang) {
    const f = new FormData();
    f.set('model_id', 'scribe_v2');
    f.set('file_format', 'pcm_s16le_16');
    f.set('tag_audio_events', 'false');
    f.set('timestamps_granularity', 'none');
    if (lang !== 'auto') f.set('language_code', lang);
    f.set('file', new Blob([pcm as never]), 'speech.pcm');
    const r = await ask(this.name, net, 'https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': net.key }, body: f });
    return ((await r.json()) as { text?: string }).text ?? '';
  },
  async speak(net, s) {
    for (;;) {
      const model = ELEVEN_MODELS[elevenAt]!;
      try {
        return await ask(this.name, net, `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(s.voice)}/stream?output_format=pcm_${s.rate}`, {
          method: 'POST',
          headers: { 'xi-api-key': net.key, 'content-type': 'application/json' },
          body: JSON.stringify({ text: s.text, model_id: model, voice_settings: { speed: round(s.speed, 0.7, 1.2) } })
        });
      } catch (e) {
        if (!(e instanceof CloudTrouble) || ![400, 403, 404, 422].includes(e.status) || elevenAt >= ELEVEN_MODELS.length - 1) throw e;
        elevenAt++;
      }
    }
  },
  async voices(net) {
    const r = await ask(this.name, net, 'https://api.elevenlabs.io/v2/voices?page_size=60&include_total_count=false', { method: 'GET', headers: { 'xi-api-key': net.key } });
    const j = (await r.json()) as { voices?: { voice_id?: string; name?: string; labels?: Record<string, string> }[] };
    return (j.voices ?? []).flatMap((v) => (v.voice_id ? [{ id: v.voice_id, name: (v.name ?? 'Voice').split(/\s+[-–]\s+/)[0]!.slice(0, 40), about: [v.labels?.accent, v.labels?.gender].filter(Boolean).join(', ') || undefined }] : []));
  }
};

/** The language a text is written in, told by its letters. Marathi shares its letters with Hindi. */
const SCRIPTS: [RegExp, string][] = [
  [/[\u0c00-\u0c7f]/, 'te-IN'], [/[\u0900-\u097f]/, 'hi-IN'], [/[\u0b80-\u0bff]/, 'ta-IN'], [/[\u0c80-\u0cff]/, 'kn-IN'], [/[\u0d00-\u0d7f]/, 'ml-IN'],
  [/[\u0980-\u09ff]/, 'bn-IN'], [/[\u0a80-\u0aff]/, 'gu-IN'], [/[\u0a00-\u0a7f]/, 'pa-IN'], [/[\u0b00-\u0b7f]/, 'od-IN']
];
const scriptOf = (s: string): string => SCRIPTS.find(([r]) => r.test(s))?.[1] ?? 'en-IN';

/** One request may hold 30 seconds. */
const SARVAM_S = 28;
const sarvam: CloudService = {
  id: 'sarvam',
  name: 'Sarvam',
  about: 'Made for India: Hindi, Telugu and more, mixed with English',
  keyUrl: 'https://dashboard.sarvam.ai/',
  langs: ['auto', 'en', 'hi', 'te'],
  voice: 'ratan',
  async hear(net, pcm, lang) {
    const said: string[] = [];
    for (const part of inParts(pcm, SARVAM_S, HEAR_RATE)) {
      const f = new FormData();
      f.set('model', 'saaras:v4');
      // English words in Hindi or Telugu stay in English letters, so the name of an app is still its name.
      f.set('mode', lang === 'en' ? 'transcribe' : 'codemix');
      f.set('language_code', lang === 'auto' ? 'unknown' : `${lang}-IN`);
      f.set('keyterms', JSON.stringify(['Jini']));
      f.set('file', new Blob([wav(part, HEAR_RATE) as never], { type: 'audio/wav' }), 'speech.wav');
      const r = await ask(this.name, net, 'https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': net.key }, body: f });
      said.push(((await r.json()) as { transcript?: string }).transcript?.trim() ?? '');
    }
    return said.filter(Boolean).join(' ');
  },
  speak(net, s) {
    return ask(this.name, net, 'https://api.sarvam.ai/text-to-speech/stream', {
      method: 'POST',
      headers: { 'api-subscription-key': net.key, 'content-type': 'application/json' },
      body: JSON.stringify({ text: s.text.slice(0, 3400), language_code: scriptOf(s.text), model: 'bulbul:v3', speaker: s.voice, pace: round(s.speed, 0.5, 2), speech_sample_rate: s.rate, output_audio_codec: 'linear16', enable_preprocessing: true })
    });
  },
  async voices() {
    return SARVAM_VOICES;
  }
};

/** Every one of them speaks all the languages. First those Sarvam itself recommends for English, Hindi and Telugu. */
const SARVAM_VOICES: CloudVoice[] = [
  ...Object.entries({ ratan: 'male, best in English and Telugu', ishita: 'female, best in English', shubh: 'male, best in Hindi and Telugu', priya: 'female, best in Hindi and Telugu', neha: 'female, best in Telugu', suhani: 'female, best in Hindi', ashutosh: 'male, best in Hindi' }),
  ...'aditya ritu rahul pooja rohan simran kavya amit dev shreya varun manan sumit roopa kabir aayan advait anand tanya tarun sunny mani gokul vijay shruti mohit kavitha rehan soham rupali'.split(' ').map((n) => [n, undefined] as const)
].map(([id, about]) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), about }));

export const CLOUD: Record<Exclude<CloudId, 'custom'>, CloudService> = { deepgram, elevenlabs, sarvam };

export function readCustom(v: unknown): Custom {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const text = (k: string) => String(o[k] ?? '').trim();
  let url: URL;
  try {
    url = new URL(text('url'));
  } catch {
    throw new Error('Give the full address, like https://api.example.com/v1');
  }
  const near = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/.test(url.hostname);
  // Over plain http anybody on the way could listen in.
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && near)) throw new Error('The address must begin with https://. Only a program on your own network may use http://');
  if (!text('hears') || !text('speaks')) throw new Error('Give both models: one that listens and one that speaks.');
  // Some copy the whole address of one of the two.
  return { url: `${url.origin}${url.pathname}`.replace(/\/+$/, '').replace(/\/audio(\/(speech|transcriptions))?$/, ''), hears: text('hears').slice(0, 200), speaks: text('speaks').slice(0, 200), voice: text('voice').slice(0, 120) || 'alloy' };
}

export function customService(c: Custom): CloudService {
  const name = new URL(c.url).host;
  const auth = (key: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {});
  let format = 'pcm';
  return {
    id: 'custom',
    name,
    about: 'Your own service',
    keyUrl: '',
    langs: ['auto', 'en', 'hi', 'te'],
    voice: c.voice,
    async hear(net, pcm, lang, rate = HEAR_RATE) {
      const f = new FormData();
      f.set('model', c.hears);
      f.set('response_format', 'json');
      if (lang !== 'auto') f.set('language', lang);
      f.set('file', new Blob([wav(pcm, rate) as never], { type: 'audio/wav' }), 'speech.wav');
      const r = await ask(name, net, `${c.url}/audio/transcriptions`, { method: 'POST', headers: auth(net.key), body: f });
      const body = await r.text();
      try {
        return String((JSON.parse(body) as { text?: unknown }).text ?? '');
      } catch {
        return body;
      }
    },
    async speak(net, s) {
      const say = () => ask(name, net, `${c.url}/audio/speech`, { method: 'POST', headers: { ...auth(net.key), 'content-type': 'application/json' }, body: JSON.stringify({ model: c.speaks, input: s.text, voice: s.voice, response_format: format, speed: round(s.speed, 0.5, 2) }) });
      try {
        return await say();
      } catch (e) {
        // Not everybody can send bare sound. A wav file is the same with a few words in front.
        if (!(e instanceof CloudTrouble) || ![400, 415, 422].includes(e.status) || format === 'wav') throw e;
        format = 'wav';
        return say();
      }
    },
    async voices() {
      return [];
    }
  };
}

// ------------------------------------------------------------------ sound

export function wav(pcm: Uint8Array, rate: number): Uint8Array {
  const b = Buffer.alloc(44 + pcm.byteLength);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + pcm.byteLength, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(pcm.byteLength, 40);
  b.set(pcm, 44);
  return b;
}

/** Long sound in parts that are short enough, each cut at the quietest moment of its last five seconds, not through a word. */
export function inParts(pcm: Uint8Array, seconds: number, rate: number): Uint8Array[] {
  const most = seconds * rate * 2;
  const step = Math.round(rate / 20) * 2;
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const parts: Uint8Array[] = [];
  let from = 0;
  while (pcm.byteLength - from > most) {
    let cut = from + most;
    let least = Infinity;
    for (let at = from + most - 5 * rate * 2; at + step <= from + most; at += step) {
      let sum = 0;
      for (let i = at; i < at + step; i += 2) sum += Math.abs(view.getInt16(i, true));
      if (sum < least) [least, cut] = [sum, at + step / 2 - ((step / 2) % 2)];
    }
    parts.push(pcm.subarray(from, cut));
    from = cut;
  }
  return [...parts, pcm.subarray(from)];
}

const toPcm = (s: Float32Array): Uint8Array => {
  const out = new Int16Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = Math.max(-1, Math.min(1, s[i]!)) * 32767;
  return new Uint8Array(out.buffer);
};

/** Raw sound in pieces of whole samples. A file header in front is left out: it would be heard as a click. */
export async function* pieces(body: AsyncIterable<Uint8Array>, first = 4800, next = 9600, onRate?: (rate: number) => void): AsyncGenerator<Uint8Array> {
  let have = Buffer.alloc(0);
  let looked = false;
  let size = first;
  for await (const c of body) {
    have = Buffer.concat([have, c]);
    if (!looked) {
      if (have.length < 4) continue;
      if (have.toString('latin1', 0, 4) === 'RIFF') {
        const at = have.indexOf('data');
        if (at < 0 || have.length < at + 8) continue;
        onRate?.(have.readUInt32LE(24));
        have = have.subarray(at + 8);
      } else if (have.toString('latin1', 0, 3) === 'ID3' || (have[0] === 0xff && (have[1]! & 0xe0) === 0xe0 && have[1] !== 0xff && have[1] !== 0xfe)) throw new CloudTrouble('That service sends mp3. Jini needs pcm or wav.', false);
      looked = true;
    }
    while (have.length >= size) {
      yield new Uint8Array(have.subarray(0, size));
      have = have.subarray(size);
      size = next;
    }
  }
  const whole = have.length - (have.length % 2);
  if (whole) yield new Uint8Array(have.subarray(0, whole));
}

/** Tells speech from silence by loudness, against the noise of the room, which it learns as it goes. */
export class Gate {
  private floor = 0.002;
  private above = 0;
  private below = 0;
  private open = false;

  speech(w: Float32Array): boolean {
    let sum = 0;
    for (const x of w) sum += x * x;
    const rms = Math.sqrt(sum / w.length);
    // Quieter is believed soon, louder only slowly: talking is not the noise of the room.
    this.floor = Math.min(0.05, Math.max(0.0004, rms < this.floor ? this.floor * 0.8 + rms * 0.2 : this.floor * 1.003));
    const limit = Math.max(0.004, this.floor * 3.2);
    if (rms > (this.open ? limit * 0.6 : limit)) {
      this.above++;
      this.below = 0;
    } else {
      this.below++;
      this.above = 0;
    }
    // About a tenth of a second to begin, and a third to end.
    if (!this.open && this.above >= 3) this.open = true;
    else if (this.open && this.below >= 10) this.open = false;
    return this.open;
  }
}

// ------------------------------------------------------------------ ears and voice

export interface CloudDeps {
  service: CloudService;
  key: string;
  voice(): string;
  lang(): Lang;
  on(m: FromWorker): void;
  fetch?: Fetch;
  detector?: () => Detector | undefined;
}

/** Speaks the same language as the process with the models, so a conversation does not notice the difference. */
export class CloudSpeech {
  private turn?: Turn;
  private ear: Detector = new Gate();
  private pace = 1;
  private rest = new Float32Array(0);
  private sentLevel = 0;
  private line: Extract<ToWorker, { t: 'say' }>[] = [];
  private making = false;
  private speaking = new AbortController();
  private listening = new AbortController();
  private toldTrouble = 0;

  constructor(private readonly d: CloudDeps) {}

  private net(signal: AbortSignal): Net {
    return { key: this.d.key, signal, fetch: this.d.fetch ?? ((u, i) => fetch(u, i)) };
  }

  /** Says a word and listens to it. When that comes back, the key is good for both. */
  static async check(service: CloudService, key: string, get?: Fetch): Promise<void> {
    const net = (): Net => ({ key, signal: AbortSignal.timeout(HEAR_MS), fetch: get ?? ((u, i) => fetch(u, i)) });
    const r = await service.speak(net(), { text: 'Hello, I am ready.', voice: service.voice, speed: 1, rate: HEAR_RATE });
    const all: Uint8Array[] = [];
    // A service that does not ask for the rate sends what most do.
    let rate = service.id === 'custom' ? SPEAK_RATE : HEAR_RATE;
    for await (const p of pieces(r.body as unknown as AsyncIterable<Uint8Array>, undefined, undefined, (n) => (rate = n))) all.push(p);
    const pcm = Buffer.concat(all);
    if (pcm.length < HEAR_RATE / 2) throw new CloudTrouble(`${service.name} sent back no sound.`, false);
    if (!(await service.hear(net(), pcm, 'en', rate)).trim()) throw new CloudTrouble(`${service.name} could not hear itself speak. Try again.`, false);
  }

  voices(): Promise<CloudVoice[]> {
    return this.d.service.voices(this.net(AbortSignal.timeout(HEAR_MS)));
  }

  post(m: ToWorker): void {
    if (m.t === 'listen') this.listen(m.mode);
    else if (m.t === 'pcm') this.pcm(m.pcm);
    else if (m.t === 'commit') this.turn?.commit();
    else if (m.t === 'pace') this.pace = m.k;
    else if (m.t === 'talking') this.turn?.jiniTalks(m.on, m.asks);
    else if (m.t === 'say') {
      this.line.push(m);
      void this.speak();
    } else if (m.t === 'hush') {
      this.line = [];
      this.speaking.abort();
      this.speaking = new AbortController();
    } else if (m.t === 'deaf') {
      this.turn = undefined;
      this.listening.abort();
    }
  }

  close(): void {
    this.post({ t: 'hush' });
    this.post({ t: 'deaf' });
  }

  /** The same trouble with every sentence is told once in a while, not every time. */
  private trouble(e: unknown): void {
    if ((e as Error).name === 'AbortError' || Date.now() - this.toldTrouble < 5000) return;
    this.toldTrouble = Date.now();
    this.d.on({ t: 'error', message: e instanceof CloudTrouble ? e.message : `${this.d.service.name} had a problem: ${(e as Error).message}` });
  }

  private listen(mode: 'dictate' | 'talk'): void {
    this.listening.abort();
    const mine = (this.listening = new AbortController());
    this.ear = (this.d.detector ?? voiceDetector)() ?? new Gate();
    this.rest = new Float32Array(0);
    this.turn = new Turn({
      mode,
      // Every look is paid for and travels, so there are fewer.
      lookMs: 3500,
      pace: () => this.pace,
      hear: async (s) => tidy(await this.d.service.hear(this.net(AbortSignal.any([mine.signal, AbortSignal.timeout(HEAR_MS)])), toPcm(even(s)), this.d.lang())),
      on: (h) => {
        if (mine.signal.aborted) return;
        if (h.t === 'final') this.d.on({ t: 'final', text: h.text, ms: h.ms });
        else if (h.t === 'partial') this.d.on({ t: 'partial', text: h.text });
        else this.d.on({ t: 'started' });
      },
      fail: (e) => !mine.signal.aborted && this.trouble(e)
    });
  }

  private pcm(raw: Uint8Array): void {
    const turn = this.turn;
    if (!turn) return;
    const n = raw.byteLength >> 1;
    const view = new DataView(raw.buffer, raw.byteOffset, n * 2);
    const all = new Float32Array(this.rest.length + n);
    all.set(this.rest);
    for (let i = 0; i < n; i++) all[this.rest.length + i] = view.getInt16(i * 2, true) / 32768;
    let at = 0;
    for (; at + WINDOW <= all.length; at += WINDOW) {
      const w = all.slice(at, at + WINDOW);
      const speech = this.ear.speech(w);
      turn.push(w, speech);
      if (Date.now() - this.sentLevel > 60) {
        this.sentLevel = Date.now();
        this.d.on({ t: 'level', v: Math.min(1, level(w) * (speech ? 2 : 1)), speech });
      }
    }
    this.rest = all.slice(at);
  }

  /** In order, and each sentence begins to play while the rest of it is still being made. */
  private async speak(): Promise<void> {
    if (this.making) return;
    this.making = true;
    try {
      for (let m = this.line.shift(); m; m = this.line.shift()) {
        const stop = this.speaking.signal;
        const slow = AbortSignal.timeout(45000);
        try {
          const r = await this.d.service.speak(this.net(AbortSignal.any([stop, slow])), { text: m.text, voice: this.d.voice(), speed: m.speed, rate: SPEAK_RATE });
          let rate = SPEAK_RATE;
          for await (const pcm of pieces(r.body as unknown as AsyncIterable<Uint8Array>, undefined, undefined, (n) => (rate = n))) {
            if (stop.aborted) break;
            this.d.on({ t: 'audio', id: m.id, pcm, rate });
          }
          if (!stop.aborted) this.d.on({ t: 'said', id: m.id });
        } catch (e) {
          if (stop.aborted) continue;
          this.trouble(e);
          this.d.on({ t: 'said', id: m.id, failed: true });
          // Without credit or a key the other sentences fail the same way.
          if (e instanceof CloudTrouble && e.fatal) for (const x of this.line.splice(0)) this.d.on({ t: 'said', id: x.id, failed: true });
        }
      }
    } finally {
      this.making = false;
    }
  }
}
