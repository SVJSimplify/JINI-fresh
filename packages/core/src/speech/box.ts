import { maskKey } from '../llm.js';
import type { Store } from '../store.js';
import { CLOUD, CloudSpeech, type CloudId, type CloudVoice, type Fetch, type Lang } from './cloud.js';
import { Speech, type SpeechDeps, type SpeechStatus } from './index.js';
import type { ToWorker } from './worker.js';

/** Where Jini hears and speaks: with its own models on this PC, or with a service the person connected. */
interface Saved {
  where: 'here' | CloudId;
  keys: Partial<Record<CloudId, string>>;
  voice: Partial<Record<CloudId, string>>;
  lang: Lang;
}
export interface CloudState {
  now?: CloudId;
  services: { id: CloudId; name: string; about: string; keyUrl: string; key: string; langs: Lang[] }[];
  voice?: string;
  lang: Lang;
}

const isCloud = (s: unknown): s is CloudId => typeof s === 'string' && Object.hasOwn(CLOUD, s);

export class VoiceBox {
  readonly here: Speech;
  private cloud?: { id: CloudId; key: string; speech: CloudSpeech };
  private known = new Map<CloudId, CloudVoice[]>();

  constructor(
    private readonly d: SpeechDeps & { store: Store; fetch?: Fetch; onSwitch(): void }
  ) {
    this.here = new Speech({ ...d, onStatus: () => d.onStatus(this.status()) });
  }

  private saved(): Saved {
    const s = this.d.store.getSetting<Partial<Saved>>('voice.cloud') ?? {};
    return { where: isCloud(s.where) && s.keys?.[s.where] ? s.where : 'here', keys: s.keys ?? {}, voice: s.voice ?? {}, lang: s.lang ?? 'en' };
  }
  private save(p: Partial<Saved>): void {
    this.d.store.setSetting('voice.cloud', { ...this.saved(), ...p });
    this.d.onStatus(this.status());
  }

  /** The service in use, or undefined when the voice is on this PC. */
  private now(): CloudSpeech | undefined {
    const s = this.saved();
    if (s.where === 'here') return undefined;
    const id = s.where;
    const key = s.keys[id]!;
    if (this.cloud?.id !== id || this.cloud.key !== key) {
      this.cloud?.speech.close();
      const service = CLOUD[id];
      this.cloud = { id, key, speech: new CloudSpeech({ service, key, fetch: this.d.fetch, on: this.d.on, voice: () => this.saved().voice[id] ?? service.voice, lang: () => this.langFor(id) }) };
    }
    return this.cloud.speech;
  }
  private langFor(id: CloudId): Lang {
    const want = this.saved().lang;
    return CLOUD[id].langs.includes(want) ? want : 'en';
  }

  installed(): boolean {
    return this.saved().where !== 'here' || this.here.installed();
  }
  status(): SpeechStatus {
    const s = this.saved();
    if (s.where === 'here') return { ...this.here.status(), where: 'here' };
    return { state: 'ready', megabytes: this.here.status().megabytes, loaded: true, where: 'cloud', service: CLOUD[s.where].name };
  }
  state(): CloudState {
    const s = this.saved();
    const now = s.where === 'here' ? undefined : s.where;
    return { now, services: Object.values(CLOUD).map(({ id, name, about, keyUrl, langs }) => ({ id, name, about, keyUrl, langs, key: maskKey(s.keys[id] ?? '') })), voice: now && (s.voice[now] ?? CLOUD[now].voice), lang: now ? this.langFor(now) : s.lang };
  }

  /** Tried out first. A key that does not work is not kept. */
  async connect(id: unknown, key: string): Promise<CloudState> {
    if (!isCloud(id)) throw new Error('I do not know that voice service.');
    const use = key.trim() || this.saved().keys[id] || '';
    if (!use) throw new Error(`Paste your ${CLOUD[id].name} key first.`);
    // A key is letters and signs. Anything else would break the request in a way nobody understands.
    if (!/^[\x21-\x7e]+$/.test(use)) throw new Error(`That does not look like a ${CLOUD[id].name} key. Copy it again, complete and without spaces.`);
    await CloudSpeech.check(CLOUD[id], use, this.d.fetch);
    this.d.onSwitch();
    this.known.delete(id);
    this.save({ where: id, keys: { ...this.saved().keys, [id]: use } });
    // The models on this PC are not needed now.
    this.here.sleep();
    return this.state();
  }
  useHere(): CloudState {
    this.d.onSwitch();
    this.cloud?.speech.close();
    this.cloud = undefined;
    this.save({ where: 'here' });
    return this.state();
  }
  forget(id: unknown): CloudState {
    if (!isCloud(id)) throw new Error('I do not know that voice service.');
    const { [id]: _gone, ...keys } = this.saved().keys;
    if (this.saved().where === id) this.useHere();
    this.known.delete(id);
    this.save({ keys });
    return this.state();
  }
  choose(p: { voice?: unknown; lang?: unknown }): CloudState {
    const s = this.saved();
    if (s.where === 'here') return this.state();
    this.save({
      ...(typeof p.voice === 'string' && /^[\w-]{1,80}$/.test(p.voice) ? { voice: { ...s.voice, [s.where]: p.voice } } : {}),
      ...(CLOUD[s.where].langs.includes(p.lang as Lang) ? { lang: p.lang as Lang } : {})
    });
    return this.state();
  }
  async voices(): Promise<CloudVoice[]> {
    const c = this.now();
    const id = this.cloud?.id;
    if (!c || !id) return [];
    if (!this.known.has(id)) this.known.set(id, await c.voices());
    return this.known.get(id)!;
  }

  wake(): Promise<void> {
    return this.now() ? Promise.resolve() : this.here.wake();
  }
  post(m: ToWorker): void {
    (this.now() ?? this.here).post(m);
  }
  use(on: boolean): void {
    if (!this.now()) this.here.use(on);
  }
  install(): Promise<SpeechStatus> {
    return this.here.install();
  }
  cancel(): void {
    this.here.cancel();
  }
  close(): void {
    this.cloud?.speech.close();
    this.here.close();
  }
}
