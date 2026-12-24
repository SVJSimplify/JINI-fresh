import { spawn, fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { FromWorker, ToWorker } from './worker.js';

/**
 * Jini's own ears and voice. Two open models are fetched once, when the person says so, and from then on
 * everything is heard and spoken on this PC. They are unloaded when nobody has spoken for a while.
 */
interface Piece {
  id: 'ears' | 'vad' | 'mouth';
  url: string;
  size: number;
  sha: string;
  /** Folder it unpacks to. A single file is kept as it is. */
  folder?: string;
}
const FROM = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const PIECES: Piece[] = [
  { id: 'vad', url: `${FROM}/asr-models/silero_vad.onnx`, size: 643854, sha: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' },
  { id: 'ears', url: `${FROM}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2`, size: 482440461, sha: '6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714', folder: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8' },
  { id: 'mouth', url: `${FROM}/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2`, size: 128774318, sha: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427', folder: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11' }
];
const TOTAL = PIECES.reduce((n, p) => n + p.size, 0);
const IDLE_MS = 10 * 60000;

export interface SpeechStatus {
  state: 'missing' | 'getting' | 'ready' | 'failed';
  /** 0 to 1, while the models are fetched. */
  progress?: number;
  what?: string;
  error?: string;
  megabytes: number;
  loaded: boolean;
  /** On this PC, or with a service on the internet, which then has a name. */
  where?: 'here' | 'cloud';
  service?: string;
  wake?: import('./wake.js').WakeStatus;
}

export interface SpeechDeps {
  dataDir: string;
  onStatus(s: SpeechStatus): void;
  on(m: FromWorker): void;
  /** Jini's app control program. It can unpack too, on every Windows. */
  helper?: string;
  /** Tests bring their own. */
  worker?: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));

export class Speech {
  readonly dir: string;
  private child?: ChildProcess;
  private up?: Promise<void>;
  private getting?: { ac: AbortController; got: number; what: string };
  private error?: string;
  private idle?: NodeJS.Timeout;
  private lastStatus = 0;
  private closed = false;

  constructor(private readonly d: SpeechDeps) {
    this.dir = join(d.dataDir, 'speech');
  }

  private at(p: Piece): string {
    return join(this.dir, p.folder ?? p.url.split('/').at(-1)!);
  }

  /** A folder counts only when it was unpacked to the end. */
  private has(p: Piece): boolean {
    return p.folder ? existsSync(join(this.at(p), '.done')) : existsSync(this.at(p));
  }

  installed(): boolean {
    return PIECES.every((p) => this.has(p));
  }

  status(): SpeechStatus {
    const base = { megabytes: Math.round(TOTAL / 1e6), loaded: !!this.child };
    if (this.getting) return { state: 'getting', progress: Math.min(1, this.getting.got / TOTAL), what: this.getting.what, ...base };
    if (this.installed()) return { state: 'ready', ...base };
    return this.error ? { state: 'failed', error: this.error, ...base } : { state: 'missing', ...base };
  }

  private tell(now = false): void {
    if (!now && Date.now() - this.lastStatus < 400) return;
    this.lastStatus = Date.now();
    this.d.onStatus(this.status());
  }

  /** Fetches what is missing. What was already fetched of a file is kept if the line breaks. */
  async install(): Promise<SpeechStatus> {
    if (this.getting || this.installed()) return this.status();
    const ac = new AbortController();
    this.getting = { ac, got: 0, what: 'Fetching the voice' };
    this.error = undefined;
    this.tell(true);
    try {
      mkdirSync(this.dir, { recursive: true });
      for (const p of PIECES) {
        if (!this.has(p)) await this.fetchOne(p, ac.signal);
        this.getting.got = PIECES.slice(0, PIECES.indexOf(p) + 1).reduce((n, x) => n + x.size, 0);
      }
    } catch (e) {
      this.error = ac.signal.aborted ? undefined : plainError(e as Error);
    } finally {
      this.getting = undefined;
      this.tell(true);
    }
    return this.status();
  }

  cancel(): void {
    this.getting?.ac.abort();
  }

  private async fetchOne(p: Piece, signal: AbortSignal): Promise<void> {
    const file = `${this.at(p)}.part`;
    const before = this.getting!.got;
    for (let tries = 0; ; tries++) {
      try {
        const have = existsSync(file) ? statSync(file).size : 0;
        if (have < p.size) {
          this.getting!.got = before + have;
          const r = await fetch(p.url, { signal, headers: have ? { range: `bytes=${have}-` } : {} });
          if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}`);
          const goesOn = r.status === 206;
          if (!goesOn) this.getting!.got = before;
          const count = async function* (this: Speech, from: AsyncIterable<Uint8Array>) {
            for await (const c of from) {
              this.getting!.got += c.byteLength;
              this.tell();
              yield c;
            }
          }.bind(this);
          await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(file, { flags: goesOn ? 'a' : 'w' }), { signal });
        }
        if ((await sha(file)) !== p.sha) {
          rmSync(file, { force: true });
          throw new Error('the file did not arrive in one piece');
        }
        break;
      } catch (e) {
        if (signal.aborted || tries >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1500 * (tries + 1)));
      }
    }
    if (!p.folder) return renameSync(file, this.at(p));
    this.getting!.what = 'Unpacking';
    this.tell(true);
    await unpack(file, this.dir, signal, this.d.helper, (part) => {
      this.getting!.what = `Unpacking, ${Math.round(part * 100)}%`;
      this.tell();
    });
    writeFileSync(join(this.at(p), '.done'), p.sha);
    rmSync(file, { force: true });
    this.getting!.what = 'Fetching the voice';
  }

  /** Starts the process and loads the models. Asking again while it starts waits for the same start. */
  wake(): Promise<void> {
    this.rest();
    if (!this.installed()) return Promise.reject(new Error('Jini’s voice is not set up yet.'));
    return (this.up ??= new Promise<void>((ok, no) => {
      const script = this.d.worker ?? join(HERE, 'speech-worker.mjs');
      const child = fork(existsSync(script) ? script : join(HERE, 'worker.js'), [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true } as never);
      this.child = child;
      let ready = false;
      const timer = setTimeout(() => (child.kill(), no(new Error('The voice took too long to start.'))), 90000);
      child.on('message', (m: FromWorker) => {
        if (m.t === 'ready') {
          ready = true;
          clearTimeout(timer);
          ok();
          this.tell(true);
        } else if (m.t === 'error' && this.child === child && !ready) {
          clearTimeout(timer);
          child.kill();
          no(new Error(m.message));
        }
        this.d.on(m);
      });
      child.on('error', no);
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (this.child === child) {
          this.child = undefined;
          this.up = undefined;
        }
        no(new Error('The voice stopped by itself.'));
        if (!this.closed && code) this.d.on({ t: 'error', message: 'The voice stopped by itself. Press the button to start it again.' });
        if (!this.closed) this.tell(true);
      });
      // Half of the processor, so the rest of the PC stays quick.
      const threads = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)));
      const at = (id: Piece['id']) => this.at(PIECES.find((p) => p.id === id)!);
      this.post({ t: 'load', ears: at('ears'), vad: at('vad'), mouth: at('mouth'), threads });
    }).catch((e: Error) => {
      this.up = undefined;
      throw e;
    }));
  }

  post(m: ToWorker): void {
    if (m.t !== 'pcm') this.rest();
    try {
      this.child?.send(m);
    } catch {
      /* it has just ended, and says so itself */
    }
  }

  private inUse = false;
  /** While the microphone is on, the models stay. */
  use(on: boolean): void {
    this.inUse = on;
    this.rest();
  }

  private rest(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => (this.inUse ? this.rest() : this.sleep()), IDLE_MS);
    this.idle.unref?.();
  }

  sleep(): void {
    const c = this.child;
    this.child = undefined;
    this.up = undefined;
    c?.kill();
  }

  close(): void {
    this.closed = true;
    this.cancel();
    clearTimeout(this.idle);
    this.sleep();
  }
}

const plainError = (e: Error): string =>
  /ENOSPC/.test(e.message) ? 'There is not enough space on the disk. The voice needs about 2 GB while it is set up.' : /fetch failed|ENOTFOUND|ECONN|terminated|network/i.test(`${e.message} ${(e.cause as Error)?.message ?? ''}`) ? 'The connection broke. Try again, it goes on where it stopped.' : `That did not work: ${e.message}`;

async function sha(file: string): Promise<string> {
  const h = createHash('sha256');
  const { createReadStream } = await import('node:fs');
  for await (const c of createReadStream(file, { highWaterMark: 1 << 20 })) h.update(c as Buffer);
  return h.digest('hex');
}

/** Not every Windows has a tar that knows this format, so Jini's own helper goes first. */
export function unpack(file: string, into: string, signal: AbortSignal, helper: string | undefined, say: (part: number) => void): Promise<void> {
  const own = helper && existsSync(helper);
  return new Promise((ok, no) => {
    const c = spawn(own ? helper : 'tar', own ? ['--unpack', file, into] : ['-xjf', file, '-C', into], { windowsHide: true, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    let moved = Date.now();
    // Something that does not move for this long never will.
    const watch = setInterval(() => own && Date.now() - moved > 180000 && c.kill(), 5000);
    c.stdout?.on('data', (d: Buffer) => {
      moved = Date.now();
      const part = Number(d.toString().trim().split('\n').at(-1));
      if (Number.isFinite(part)) say(part);
    });
    c.stderr?.on('data', (d: Buffer) => (err += d));
    c.on('error', no);
    c.on('close', (code) => {
      clearInterval(watch);
      if (code === 0) ok();
      else no(new Error(`unpacking failed (${err.trim().split('\n').at(-1)?.slice(0, 200) || (code ?? 'it stopped moving')})`));
    });
  });
}
