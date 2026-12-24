import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpack } from './index.js';
import type { FromWorker, ToWorker } from './worker.js';

/**
 * "Hey Jini". A tiny model listens for these two words and nothing else, in a process of its own. It cannot
 * write down speech, nothing is kept, and no sound leaves the PC before the words were heard.
 */
const URL_ = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2';
const SHA = 'f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a';
const FOLDER = 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01';
/**
 * The name in the ways people say it, in the pieces the model knows. Tried with ten voices, each call at four moments:
 * 93 of 100 were heard, and of 110 other sentences ("hey Siri", "generally", ordinary talk) only "hey Jenny" woke it.
 */
export const NAMES = ['▁HE Y ▁G EN I E @JINI', '▁HE Y ▁JE AN N I E @JINI', '▁HE Y ▁ J IN N Y @JINI', '▁HE Y ▁ J IN I @JINI', '▁HE Y ▁JE EN Y @JINI', '▁HE Y ▁G IN N Y @JINI'].map((l, i) => l.replace('@JINI', `@JINI${i}`));
const HERE = dirname(fileURLToPath(import.meta.url));

export interface WakeStatus {
  on: boolean;
  state: 'missing' | 'getting' | 'ready' | 'failed';
  error?: string;
}
export interface WakeDeps {
  dataDir: string;
  isOn(): boolean;
  setOn(on: boolean): void;
  onStatus(): void;
  heard(): void;
  helper?: string;
  worker?: string;
  fetch?: typeof fetch;
}

export class Wake {
  private child?: ChildProcess;
  private getting = false;
  private error?: string;
  private last = 0;
  constructor(private readonly d: WakeDeps) {}

  private dir(): string {
    return join(this.d.dataDir, 'speech', FOLDER);
  }
  installed(): boolean {
    return existsSync(join(this.dir(), '.done'));
  }
  status(): WakeStatus {
    return { on: this.d.isOn(), state: this.getting ? 'getting' : this.installed() ? 'ready' : this.error ? 'failed' : 'missing', ...(this.error ? { error: this.error } : {}) };
  }

  /** On for good, until the person switches it off. Fetches the model the first time. */
  async turn(on: boolean): Promise<WakeStatus> {
    this.error = undefined;
    if (!on) {
      this.d.setOn(false);
      this.rest();
      this.d.onStatus();
      return this.status();
    }
    if (!this.installed() && !this.getting) {
      this.getting = true;
      this.d.onStatus();
      try {
        await this.fetch();
      } catch (e) {
        this.error = /fetch failed|network|ENOTFOUND|ECONN|terminated|timeout/i.test(`${(e as Error).message} ${((e as Error).cause as Error)?.message ?? ''}`) ? 'The connection broke. Try again.' : `That did not work: ${(e as Error).message}`;
      } finally {
        this.getting = false;
      }
    }
    if (this.installed()) this.d.setOn(true);
    this.d.onStatus();
    return this.status();
  }

  private async fetch(): Promise<void> {
    const into = join(this.d.dataDir, 'speech');
    const file = `${this.dir()}.part`;
    const signal = AbortSignal.timeout(10 * 60000);
    const r = await (this.d.fetch ?? fetch)(URL_, { signal });
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    const data = Buffer.from(await r.arrayBuffer());
    if (createHash('sha256').update(data).digest('hex') !== SHA) throw new Error('the file did not arrive in one piece');
    mkdirSync(into, { recursive: true });
    writeFileSync(file, data);
    try {
      await unpack(file, into, signal, this.d.helper, () => undefined);
      writeFileSync(join(this.dir(), 'jini.txt'), `${NAMES.join('\n')}\n`, 'utf8');
      // Only the small ones are used.
      for (const p of ['encoder', 'decoder', 'joiner']) rmSync(join(this.dir(), `${p}-epoch-12-avg-2-chunk-16-left-64.onnx`), { force: true });
      writeFileSync(join(this.dir(), '.done'), SHA);
    } finally {
      rmSync(file, { force: true });
    }
  }

  listening(): boolean {
    return !!this.child;
  }

  listen(): boolean {
    if (this.child) return true;
    if (!this.installed()) return false;
    const script = this.d.worker ?? join(HERE, 'speech-worker.mjs');
    const child = fork(existsSync(script) ? script : join(HERE, 'worker.js'), [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true } as never);
    this.child = child;
    child.on('message', (m: FromWorker) => {
      if (this.child !== child) return;
      if (m.t === 'woke' && Date.now() - this.last > 1500) {
        this.last = Date.now();
        this.d.heard();
      } else if (m.t === 'error') {
        this.error = m.message;
        this.rest();
        this.d.onStatus();
      }
    });
    const gone = () => {
      if (this.child === child) this.child = undefined;
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.send({ t: 'spot', dir: this.dir() } satisfies ToWorker);
    return true;
  }
  pcm(b: Uint8Array): void {
    try {
      this.child?.send({ t: 'pcm', pcm: b } satisfies ToWorker);
    } catch {
      /* it has just ended */
    }
  }
  rest(): void {
    const c = this.child;
    this.child = undefined;
    c?.kill();
  }
}
