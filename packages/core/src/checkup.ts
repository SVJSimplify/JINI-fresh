import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { cpus, homedir, release, totalmem, userInfo } from 'node:os';
import { join } from 'node:path';
import { generateText, type LanguageModel } from 'ai';
import type { FromWorker } from './speech/worker.js';
import { planesNear } from './globe-planes.js';
import type { Get } from './globe-layers.js';
import type { Jini } from './orchestrator.js';

/**
 * Jini tries out its own parts on this PC and says what works. The parts are really used: a sentence is spoken and
 * listened to, a page is opened, a file is written and put back. Whatever is made on the way is taken away again.
 */
export interface CheckItem {
  id: string;
  group: string;
  name: string;
  /** Only with the full check: it asks the language model, which counts towards the user's own plan. */
  full?: boolean;
  state: 'waiting' | 'running' | 'ok' | 'bad' | 'skip' | 'left';
  say?: string;
  ms?: number;
}
export interface CheckState {
  running: boolean;
  kind?: 'quick' | 'full';
  startedAt?: number;
  endedAt?: number;
  items: CheckItem[];
}
/** Not broken, only not set up. The text says what to do. */
class Skip extends Error {}
class Bad extends Error {}

export interface CheckDeps {
  model(): Promise<LanguageModel | undefined>;
  /** Takes what the ears and the mouth send, for as long as it is set. */
  tap(f: ((m: FromWorker) => void) | undefined): void;
  changed(s: CheckState): void;
  version?: string;
}
interface Asked {
  reply: string;
  tools: string[];
  failed: string[];
  job?: number;
  ms: number;
}
interface Ctx {
  j: Jini;
  signal: AbortSignal;
  /** Says something to Jini in a chat of its own, like the user would. */
  ask(text: string, chat?: string): Promise<Asked>;
  chat(): string;
  /** Done at the end, also when the test failed. */
  after(f: () => unknown): void;
}
interface Test {
  id: string;
  group: string;
  name: string;
  full?: boolean;
  ms?: number;
  run(c: Ctx, d: CheckDeps): Promise<string>;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const until = async (ms: number, signal: AbortSignal, f: () => unknown): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end && !signal.aborted; await wait(150)) if (await f()) return true;
  return !!(await f());
};
/** 16-bit sound from one rate to another, by drawing a line between the samples. */
export function resample(pcm: Uint8Array, from: number, to: number): Buffer {
  const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const n = pcm.byteLength >> 1;
  const m = Math.floor((n * to) / from);
  const out = Buffer.alloc(m * 2);
  for (let i = 0; i < m; i++) {
    const x = (i * from) / to;
    const a = Math.min(n - 1, Math.floor(x));
    const b = Math.min(n - 1, a + 1);
    out.writeInt16LE(Math.round(v.getInt16(a * 2, true) * (1 - (x - a)) + v.getInt16(b * 2, true) * (x - a)), i * 2);
  }
  return out;
}
const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** How much of what was said was also heard, from 0 to 1. */
export function heardOf(said: string, heard: string): number {
  const h = words(heard);
  const all = words(said);
  let hit = 0;
  for (const w of all) {
    const at = h.indexOf(w);
    if (at >= 0) (h.splice(at, 1), hit++);
  }
  return all.length ? hit / all.length : 0;
}

const SENTENCE = 'Good evening. Please show me the flights over the city, and open my notes.';

const TESTS: Test[] = [
  // ---- voice
  {
    id: 'speak-hear',
    group: 'Voice',
    name: 'Speaks a sentence and understands it',
    ms: 90_000,
    async run({ j, after, signal }, d): Promise<string> {
      if (!j.speech.installed()) throw new Skip('No voice is set up. Settings, Voice');
      if (j.talk.on()) throw new Skip('A conversation was on. Stop it, then check again');
      const from = j.speech.status().service ?? 'this PC';
      const sound: Uint8Array[] = [];
      let rate = 24000;
      let first = 0;
      let done = false;
      let trouble = '' as string;
      let text = '';
      let heardIn = 0;
      d.tap((m) => {
        if (m.t === 'audio') ((first ||= Date.now()), (rate = m.rate), sound.push(Uint8Array.from(m.pcm)));
        else if (m.t === 'said') ((done = true), m.failed && (trouble ||= 'it sent no sound'));
        else if (m.t === 'final') ((text += ` ${m.text}`), (heardIn = m.ms));
        else if (m.t === 'error') trouble = m.message;
      });
      after(() => (j.speech.post({ t: 'hush' }), j.speech.post({ t: 'deaf' }), j.speech.use(false), d.tap(undefined)));
      const t0 = Date.now();
      await j.speech.wake();
      j.speech.use(true);
      const woke = Date.now() - t0;
      const t1 = Date.now();
      j.speech.post({ t: 'say', id: 990001, quick: true, text: SENTENCE, voice: j.voiceStyle().sid, speed: j.voiceStyle().speed, lang: 'en' });
      if (!(await until(45_000, signal, () => done || trouble))) throw new Bad(`${from}: no voice came within 45 s`);
      if (trouble) throw new Bad(`${from}: ${trouble}`);
      const pcm = resample(Buffer.concat(sound), rate, 16000);
      if (pcm.length < 16000) throw new Bad(`${from}: the sound was too short (${pcm.length} bytes)`);
      const spoke = first - t1;
      j.speech.post({ t: 'listen', mode: 'dictate' });
      const all = Buffer.concat([Buffer.alloc(16000), pcm, Buffer.alloc(16000 * 2 * 3)]);
      // As fast as it was spoken: how long it takes to notice the end is part of the test.
      for (let at = 0; at < all.length && !signal.aborted; at += 2560) {
        j.speech.post({ t: 'pcm', pcm: all.subarray(at, at + 2560) });
        await wait(70);
      }
      j.speech.post({ t: 'commit' });
      await until(20_000, signal, () => trouble || heardOf(SENTENCE, text) > 0.85);
      if (trouble && !text) throw new Bad(`${from}: ${trouble}`);
      const part = heardOf(SENTENCE, text);
      const say = `${from}. First sound after ${secs(spoke)}${woke > 800 ? ` (${secs(woke)} to start)` : ''}, understood ${Math.round(part * 100)}% of the words${heardIn ? ` in ${secs(heardIn)}` : ''}`;
      if (part < 0.7) throw new Bad(`${say}. It heard: "${text.trim().slice(0, 160) || 'nothing'}"`);
      return say;
    }
  },
  {
    id: 'wake',
    group: 'Voice',
    name: '"Hey Jini" is listening',
    async run({ j }) {
      const w = j.wake.status();
      if (!w.on) throw new Skip('Switched off. Settings, Voice');
      if (w.state !== 'ready') throw new Bad(w.error ?? `Its model is ${w.state}`);
      if (!j.wake.listening()) throw new Bad('Switched on, but nothing waits for the name right now');
      return 'Waiting for its name';
    }
  },
  // ---- thinking
  {
    id: 'model',
    group: 'Thinking',
    name: 'The language model answers',
    ms: 60_000,
    async run({ signal }, d) {
      const m = await d.model();
      if (!m) throw new Skip('No language model is set up. Settings, Language model');
      const t = Date.now();
      const r = await generateText({ model: m, prompt: 'Reply with the single word: ready', abortSignal: signal, maxRetries: 0 });
      if (!r.text.trim()) throw new Bad('It sent an empty answer');
      return `${typeof m === 'string' ? m : m.modelId}, in ${secs(Date.now() - t)}`;
    }
  },
  {
    id: 'search',
    group: 'Thinking',
    name: 'Searches the web',
    ms: 40_000,
    async run({ j, signal }) {
      const a = await j.search.search('Hyderabad Charminar', 3, signal);
      if (!a.results.length) throw new Bad(`${a.by} found nothing`);
      return `${a.results.length} results from ${a.by}`;
    }
  },
  {
    id: 'memory',
    group: 'Thinking',
    name: 'Remembers, finds and forgets',
    async run({ j, after }) {
      const word = `marigold${Date.now() % 100000}`;
      const f = j.memory.remember('Jini check', 'has the word', word, 'episodic', true);
      after(() => j.memory.forgetOne(f.id));
      if (!j.memory.search(word).some((x) => x.id === f.id)) throw new Bad('What was just saved could not be found');
      j.memory.forgetOne(f.id);
      if (j.memory.search(word).some((x) => x.id === f.id)) throw new Bad('What was forgotten is still there');
      return `${j.memory.list().length} things remembered`;
    }
  },
  // ---- hands: the PC
  {
    id: 'apps',
    group: 'This PC',
    name: 'Finds your apps and open windows',
    ms: 40_000,
    async run({ j }) {
      if (process.platform !== 'win32') throw new Skip('Only on Windows');
      const [a, w] = [await j.desktop.apps('user'), await j.desktop.windows('user')];
      if (!a.length) throw new Bad('No app was found');
      if (!w.length) throw new Bad(`${a.length} apps, but no open window was seen`);
      return `${a.length} apps, ${w.length} windows`;
    }
  },
  {
    id: 'screen',
    group: 'This PC',
    name: 'Can use your apps',
    async run({ j }) {
      if (!j.screenControlOn()) throw new Skip('Switched off. Settings, Your apps');
      const s = j.freefall.getStatus() as { state: string; error?: string };
      if (!/ready|connected|on|running/i.test(s.state)) throw new Bad(`It is ${s.state}${s.error ? `: ${s.error}` : ''}`);
      return `On (${j.screenMode()})`;
    }
  },
  {
    id: 'terminal',
    group: 'This PC',
    name: 'Runs a command',
    ms: 30_000,
    async run({ j, signal }) {
      const { end } = j.terminal.start({ command: 'echo jini-works', folder: j.dataDir === ':memory:' ? undefined : homedir(), ms: 20_000, signal });
      const c = await end;
      if (!/jini-works/.test(c.out)) throw new Bad(`${c.shell} ended with ${c.code}: ${c.out.trim().slice(0, 200) || 'no output'}`);
      return `${c.shell}, in ${secs((c.endedAt ?? 0) - c.startedAt)}`;
    }
  },
  {
    id: 'files',
    group: 'This PC',
    name: 'Writes a file and puts it back',
    async run({ j, after }) {
      const dir = join(j.dataDir, 'check');
      after(() => rmSync(dir, { recursive: true, force: true }));
      const p = join(dir, 'note.txt');
      j.files.write(p, 'one');
      const n = j.files.write(p, 'two');
      after(() => n.backup && rmSync(n.backup, { force: true }));
      if (readFileSync(p, 'utf8') !== 'two') throw new Bad('The file does not hold what was written');
      if (!n.backup || readFileSync(n.backup, 'utf8') !== 'one') throw new Bad('No copy of the old file was kept');
      return 'Written, changed, and the old one was kept';
    }
  },
  {
    id: 'browser',
    group: 'This PC',
    name: "Opens a page in Jini's own browser",
    ms: 60_000,
    async run({ j, after }) {
      const b = j.own.which();
      if (!b) throw new Skip('Edge, Chrome or Brave is needed');
      const key = `check-${Date.now()}`;
      after(() => j.own.shut(key));
      const t = Date.now();
      await j.own.open(key, 'https://example.com/');
      const p = await j.own.read(key);
      if (!/example domain/i.test(`${p.title} ${p.text}`)) throw new Bad(`${b.name} showed "${p.title.slice(0, 60)}" instead`);
      return `${b.name}, in ${secs(Date.now() - t)}`;
    }
  },
  // ---- by itself
  {
    id: 'schedule',
    group: 'By itself',
    name: 'Does something at a set time',
    ms: 20_000,
    async run({ j, after, signal }) {
      const at = Date.now() + 2000;
      const a = j.scheduler.create({ name: 'Check of Jini', schedule: { kind: 'once', at }, action: { type: 'notify', message: 'Jini is checking its reminders. This one is only a test.' } });
      after(() => j.scheduler.cancel(a.id));
      if (!(await until(12_000, signal, () => j.scheduler.get(a.id)?.history.length))) throw new Bad('Its time came and nothing happened');
      const r = j.scheduler.get(a.id)!.history[0]!;
      if (!r.ok) throw new Bad(r.result);
      const n = j.scheduler.list().filter((x) => x.enabled && x.id !== a.id).length;
      return `${secs(Math.max(0, r.at - at))} after its time. ${n} of yours ${n === 1 ? 'is' : 'are'} waiting`;
    }
  },
  {
    id: 'agents',
    group: 'By itself',
    name: 'Reaches Claude Code, Codex and the others',
    ms: 120_000,
    async run({ j }) {
      const there = j.coders.list().filter((c) => c.installed && c.ready);
      if (!there.length) throw new Skip('No coding agent is installed, or none was used yet');
      const said = await Promise.all(there.slice(0, 4).map(async (c) => ({ c, r: await j.coders.check(c.id, 'user').catch((e: Error) => ({ ok: false, say: e.message })) })));
      const line = said.map(({ c, r }) => (r.ok ? `${c.name} is ready` : `${c.name}: ${r.say}`)).join('. ');
      if (!said.some((x) => x.r.ok)) throw new Bad(line);
      return line;
    }
  },
  // ---- globe
  {
    id: 'flights',
    group: 'Globe',
    name: 'Flights are heard live',
    ms: 40_000,
    async run({ j }) {
      const get: Get = (u, i) => fetch(u, i);
      const at = j.globe.home() ?? { name: 'Hyderabad', lat: 17.4, lon: 78.5 };
      const [near, far] = [await planesNear(get, at.lat, at.lon, 120).catch((e: Error) => e.message), await planesNear(get, 51.5, -0.1, 60).catch((e: Error) => e.message)];
      const say = [`${at.name}: ${typeof near === 'string' ? near : near.length}`, `London: ${typeof far === 'string' ? far : far.length}`].join(', ');
      if (typeof near === 'string' && typeof far === 'string') throw new Bad(say);
      if (!near.length && !far.length) throw new Bad(`${say}. No plane anywhere cannot be right`);
      const call = [...(typeof near === 'string' ? [] : near), ...(typeof far === 'string' ? [] : far)].map((p) => p.flight?.trim()).filter((c): c is string => /^[A-Z]{3}\d/.test(c ?? '')).slice(0, 6);
      const routes = (await Promise.all(call.map((c) => j.globe.route(c).catch(() => undefined)))).filter((r) => r?.from && r.to).length;
      return `${say}. Routes known for ${routes} of ${call.length}`;
    }
  },
  {
    id: 'cameras',
    group: 'Globe',
    name: 'Street cameras send a picture',
    ms: 40_000,
    async run({ j, after }) {
      const had = j.globe.state.layers.includes('cameras');
      if (!had) (j.globe.toggle('cameras', true), after(() => j.globe.toggle('cameras', false)));
      const l = (await j.globe.data('cameras')).items;
      if (!l.length) throw new Bad('No camera was found');
      const live = l.filter((m) => m.film).length;
      return `${l.length} cameras, ${live} with live video`;
    }
  },
  // ---- whole tasks, said to Jini as the user says them
  {
    id: 'task-file',
    group: 'Whole tasks',
    name: 'Writes a file and reads it back',
    full: true,
    ms: 150_000,
    async run({ j, ask, after }) {
      const n = 100 + (Date.now() % 900);
      const dir = join(j.files.documents(), 'Jini check');
      const p = join(dir, 'shopping.txt');
      after(() => rmSync(dir, { recursive: true, force: true }));
      mkdirSync(dir, { recursive: true });
      const a = await ask(`Make the file ${p} with two lines: "apples ${n}" and "pears 7". Then read it back and tell me the number behind apples.`);
      if (!existsSync(p)) throw new Bad(`There is no file. ${told(a)}`);
      if (!readFileSync(p, 'utf8').includes(`apples ${n}`)) throw new Bad(`The file holds something else. ${told(a)}`);
      if (!a.reply.includes(String(n))) throw new Bad(`The file is right, the answer is not. ${told(a)}`);
      return told(a);
    }
  },
  {
    id: 'task-know',
    group: 'Whole tasks',
    name: 'Looks something up and answers',
    full: true,
    ms: 120_000,
    async run({ ask }) {
      const a = await ask('What is the temperature in Hyderabad right now? Look it up, and answer in one sentence.');
      if (!/\d/.test(a.reply) || !a.tools.length) throw new Bad(`${a.tools.length ? 'No number in the answer' : 'It answered without looking'}. ${told(a)}`);
      return told(a);
    }
  },
  {
    id: 'task-memory',
    group: 'Whole tasks',
    name: 'Remembers something in one chat and knows it in another',
    full: true,
    ms: 150_000,
    async run({ j, ask, after, chat }) {
      const word = `marigold ${100 + (Date.now() % 900)}`;
      after(() => j.memory.list().filter((f) => f.object.toLowerCase().includes('marigold')).forEach((f) => j.memory.forgetOne(f.id)));
      const a = await ask(`Remember this: the name of my test boat is ${word}.`);
      const b = await ask('What is the name of my test boat?', chat());
      if (!b.reply.toLowerCase().includes(word)) throw new Bad(`It did not know it in the other chat. ${told(a)} Then: ${told(b)}`);
      return `${told(a)} Then: ${told(b)}`;
    }
  },
  {
    id: 'task-remind',
    group: 'Whole tasks',
    name: 'Sets a reminder that goes off by itself',
    full: true,
    ms: 240_000,
    async run({ j, ask, after, signal }) {
      const had = new Set(j.scheduler.list().map((x) => x.id));
      const made = () => j.scheduler.list().find((x) => !had.has(x.id));
      after(() => j.scheduler.list().filter((x) => !had.has(x.id)).forEach((x) => j.scheduler.cancel(x.id)));
      const t = Date.now();
      const a = await ask('Remind me in one minute to drink water. This is a test.');
      const r = made();
      if (!r) throw new Bad(`No reminder was made. ${told(a)}`);
      if (!(await until(110_000, signal, () => !j.scheduler.get(r.id) || j.scheduler.get(r.id)!.history.length))) throw new Bad(`It was made, but did not go off. ${told(a)}`);
      return `${told(a)} It went off after ${secs(Date.now() - t)}`;
    }
  },
  {
    id: 'task-two',
    group: 'Whole tasks',
    name: 'Works on something and still talks to you',
    full: true,
    ms: 300_000,
    async run({ j, ask, signal, chat, after }) {
      const id = chat();
      after(() => j.jobs.list(id).filter((x) => x.state === 'working' || x.state === 'waiting').forEach((x) => j.stopJobs([x.id])));
      const work = ask('In the background: read the English Wikipedia pages of Hyderabad, Istanbul and Dubai in your own browser, and tell me the population of each when you are done.', id);
      await wait(4000);
      const t = Date.now();
      const quick = await ask('While you do that, what is 17 times 3?', id);
      const took = Date.now() - t;
      const open = () => j.jobs.list(id).filter((x) => x.state === 'working');
      const during = open().length > 0;
      if (!/\b51\b/.test(quick.reply)) throw new Bad(`The small question got a wrong answer. ${told(quick)}`);
      const first = await work;
      const done = await until(200_000, signal, () => !open().length);
      const job = j.jobs.list(id)[0];
      const end = job?.answer || first.reply;
      const say = `The small question was answered in ${secs(took)}${during ? ' while the work went on' : ''}. ${job ? `The work: ${job.state}. ` : ''}"${end.replace(/\s+/g, ' ').slice(0, 220)}"`;
      if (!done) throw new Bad(`${say} It was not finished after 200 s`);
      if (job && job.state !== 'done') throw new Bad(`${say} ${job.evidence ?? ''}`);
      if (took > 25_000) throw new Bad(`${say} That is too slow`);
      return say;
    }
  },
  {
    id: 'task-globe',
    group: 'Whole tasks',
    name: 'Flights by voice, and where they go',
    full: true,
    ms: 120_000,
    async run({ j, ask, after }) {
      const had = [...j.globe.state.layers];
      after(() => j.globe.state.layers.filter((l) => !had.includes(l)).forEach((l) => j.globe.toggle(l, false)));
      const a = await ask('show me flights over London');
      const n = (await j.globe.data('flights')).items.length;
      if (!n) throw new Bad(`No plane came up. ${told(a)}`);
      await until(15_000, AbortSignal.timeout(16_000), async () => (await j.globe.data('flights')).items.some((m) => m.trip));
      const b = await ask('where are these flights going?');
      if (!/ from .+ to /.test(b.reply)) throw new Bad(`${n} planes, but no route was read. ${told(b)}`);
      return `${n} planes. ${told(b)}`;
    }
  },
  {
    id: 'task-app',
    group: 'Whole tasks',
    name: 'Opens an app and works in it',
    full: true,
    ms: 200_000,
    async run({ j, ask }) {
      if (process.platform !== 'win32') throw new Skip('Only on Windows');
      if (!j.screenControlOn()) throw new Skip('Switched off. Settings, Your apps');
      const a = await ask('Open the Calculator app, work out 348 times 27 with its buttons, and read me the result that it shows. Then close it.');
      if (!/9[,. ]?396/.test(a.reply)) throw new Bad(`The result is not 9396. ${told(a)}`);
      if (a.tools.length < 2) throw new Bad(`It gave the answer without using the app. ${told(a)}`);
      return told(a);
    }
  },
  {
    id: 'task-agent',
    group: 'Whole tasks',
    name: 'Gives work to a coding agent',
    full: true,
    ms: 300_000,
    async run({ j, after, signal }) {
      const c = j.coders.list().find((x) => x.installed && x.ready && x.signedIn !== false);
      if (!c) throw new Skip('No coding agent is installed and signed in');
      const dir = join(j.files.documents(), 'Jini check agent');
      mkdirSync(dir, { recursive: true });
      after(() => rmSync(dir, { recursive: true, force: true }));
      const r = await j.giveWork(c.id, 'Make a file called hello.txt in this folder with the single word hello in it. Do nothing else.', dir);
      after(() => j.stopRun(r.id));
      if (!(await until(280_000, signal, () => j.runs.get(r.id)?.status !== 'running'))) throw new Bad(`${c.name} was still at it after 280 s`);
      const end = j.runs.get(r.id);
      if (!existsSync(join(dir, 'hello.txt'))) throw new Bad(`${c.name} made no file. It said: ${(end?.result ?? '').slice(0, 220)}`);
      return `${c.name} made the file in ${secs((end?.endedAt ?? Date.now()) - (end?.startedAt ?? Date.now()))}`;
    }
  }
];

const told = (a: Asked) => `${secs(a.ms)}${a.tools.length ? `, with ${[...new Set(a.tools)].slice(0, 6).join(', ')}` : ''}${a.failed.length ? `, trouble with ${a.failed.slice(0, 2).join('; ')}` : ''}: "${a.reply.replace(/\s+/g, ' ').trim().slice(0, 200)}"`;

/** For what leaves this PC by copy and paste: no name of the user, no address, nothing that looks like a key. */
export function clean(s: string, user = nameHere(), home = homedir()): string {
  let t = s.split(home).join('~');
  if (user.length > 2) t = t.replace(new RegExp(`([\\\\/])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\\\/])`, 'gi'), '$1me');
  return t
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '(address)')
    .replace(/\b(?:sk|pk|key|gh[pousr]|xox[a-z]|AIza|Bearer)[-_ ]?[A-Za-z0-9_-]{12,}/g, '(key)')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '(key)');
}
function nameHere(): string {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
}

export class Checkup {
  private now: CheckState = { running: false, items: [] };
  private ac?: AbortController;

  constructor(
    private readonly j: Jini,
    private readonly d: CheckDeps,
    private readonly tests: Test[] = TESTS
  ) {}

  state(): CheckState {
    return structuredClone(this.now.items.length ? this.now : { ...this.now, items: this.list(true) });
  }
  private list(full: boolean): CheckItem[] {
    return this.tests.filter((t) => full || !t.full).map(({ id, group, name, full: f }) => ({ id, group, name, state: 'waiting' as const, ...(f ? { full: true } : {}) }));
  }
  private set(id: string, p: Partial<CheckItem>): void {
    Object.assign(this.now.items.find((x) => x.id === id)!, p);
    this.d.changed(this.state());
  }

  /** One after the other, so that nothing is slowed by the next one. */
  start(kind: 'quick' | 'full', only?: string[]): CheckState {
    if (this.now.running) return this.state();
    const ac = (this.ac = new AbortController());
    const before = new Map(this.now.items.map((x) => [x.id, x]));
    // Asked for one again: the others keep what they showed.
    const items = only ? this.list(true).map((x) => (only.includes(x.id) ? x : (before.get(x.id) ?? x))) : this.list(kind === 'full');
    this.now = { running: true, kind: only ? (this.now.kind ?? kind) : kind, startedAt: Date.now(), items };
    this.d.changed(this.state());
    void (async () => {
      for (const t of this.tests.filter((x) => (only ? only.includes(x.id) : kind === 'full' || !x.full))) {
        if (ac.signal.aborted) this.set(t.id, { state: 'left' });
        else await this.one(t, ac.signal);
      }
      this.now = { ...this.now, running: false, endedAt: Date.now() };
      this.d.changed(this.state());
    })();
    return this.state();
  }
  stop(): void {
    this.ac?.abort();
  }

  private async one(t: Test, stop: AbortSignal): Promise<void> {
    this.set(t.id, { state: 'running', say: undefined, ms: undefined });
    const signal = AbortSignal.any([stop, AbortSignal.timeout(t.ms ?? 20_000)]);
    const after: (() => unknown)[] = [];
    const chats: string[] = [];
    const chat = () => {
      const s = this.j.sessions.create('Check of Jini');
      chats.push(s.id);
      return s.id;
    };
    let mine: string | undefined;
    const c: Ctx = {
      j: this.j,
      signal,
      chat,
      after: (f) => after.push(f),
      ask: async (text, id) => {
        const s = id ?? (mine ??= chat());
        const began = Date.now();
        const r = await this.j.handle(text, { sessionId: s, mine: true, signal });
        const parts = this.j.sessions.messages(s).filter((m) => m.role === 'assistant' && m.createdAt >= began).flatMap((m) => m.parts).flatMap((p) => (p.type === 'tool' ? [p] : []));
        return { reply: r.reply, job: r.job, ms: Date.now() - began, tools: parts.map((p) => p.tool), failed: parts.filter((p) => p.status === 'failed' || p.status === 'denied').map((p) => `${p.tool} (${(p.message ?? p.status).slice(0, 120)})`) };
      }
    };
    const t0 = Date.now();
    let out: Partial<CheckItem>;
    try {
      const late = new Promise<never>((_, no) => signal.addEventListener('abort', () => no(stop.aborted ? new Skip('Stopped') : new Bad(`No end after ${Math.round((t.ms ?? 20_000) / 1000)} s`)), { once: true }));
      out = { state: 'ok', say: await Promise.race([t.run(c, this.d), late]) };
    } catch (e) {
      out = e instanceof Skip ? { state: stop.aborted ? 'left' : 'skip', say: e.message } : { state: 'bad', say: e instanceof Error ? e.message : String(e) };
    }
    for (const id of chats) this.j.cancelTurn(id);
    for (const f of after.reverse())
      try {
        await f();
      } catch {
        /* The next one is tidied all the same. */
      }
    for (const id of chats) this.j.deleteSession(id);
    this.set(t.id, { ...out, say: clean(out.say ?? '').slice(0, 700), ms: Date.now() - t0 });
  }

  /** What the user pastes to whoever mends Jini. `mine` is what they tried themselves, `window` what only the window knows. */
  report(more: { version?: string; mine?: { name: string; ok?: boolean; note?: string }[]; window?: string[] } = {}): string {
    const s = this.now;
    const word = { ok: 'WORKS', bad: 'BROKEN', skip: 'NOT SET UP', left: 'STOPPED', waiting: 'NOT RUN', running: 'RUNNING' } as const;
    const n = (x: CheckItem['state']) => s.items.filter((i) => i.state === x).length;
    const p = this.j.getProviderConfig();
    const trouble = new Map<string, number>();
    for (const e of this.j.store.listAudit(1500)) {
      if (e.decision !== 'failed' || Date.now() - e.ts > 48 * 3600_000) continue;
      const line = clean(`${e.action}: ${e.detail.replace(/\s+/g, ' ').slice(0, 180)}`);
      trouble.set(line, (trouble.get(line) ?? 0) + 1);
    }
    const lines = [
      `Jini check, ${new Date(s.startedAt ?? Date.now()).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      `Jini ${more.version ?? this.d.version ?? '?'} on ${process.platform === 'win32' ? 'Windows' : process.platform} ${release()}, ${cpus().length} cores, ${Math.round(totalmem() / 2 ** 30)} GB`,
      `Model: ${'model' in p && p.model ? p.model : 'none'}. Voice: ${this.j.speech.installed() ? (this.j.speech.status().service ?? 'this PC') : 'none'}. Agent mode: ${this.j.agentMode()}`,
      `${n('ok')} work, ${n('bad')} broken, ${n('skip')} not set up${n('left') ? `, ${n('left')} stopped` : ''}`,
      ''
    ];
    for (const g of new Set(s.items.map((i) => i.group))) {
      lines.push(`${g}`);
      for (const i of s.items.filter((x) => x.group === g)) lines.push(`- ${word[i.state]}: ${i.name}${i.ms ? ` (${secs(i.ms)})` : ''}${i.say ? `. ${i.say}` : ''}`);
      lines.push('');
    }
    if (more.window?.length) lines.push('The window', ...more.window.map((x) => `- ${clean(x).slice(0, 300)}`), '');
    if (more.mine?.some((x) => x.ok !== undefined || x.note)) {
      lines.push('Tried by hand');
      for (const x of more.mine) if (x.ok !== undefined || x.note) lines.push(`- ${x.ok === undefined ? 'NOTE' : x.ok ? 'WORKS' : 'BROKEN'}: ${x.name}${x.note ? `. ${clean(x.note).slice(0, 400)}` : ''}`);
      lines.push('');
    }
    if (trouble.size) lines.push('Went wrong in the last two days', ...[...trouble].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([t, k]) => `- ${k > 1 ? `${k} times: ` : ''}${t}`), '');
    return lines.join('\n').trim();
  }
}

export const CHECK_NOW = /^(?:(?:hey|ok|okay|so|jini|genie|please|can you|could you)[\s,]+)*(?:(?:check|test) (?:yourself|your ?self|jini|genie|everything|all (?:of )?your (?:features|parts))|(?:run|do|start)(?: me)? (?:a |the |your )?(?:(full|complete|whole|quick) )?(?:self[- ]?(?:test|check)|check ?up|health check|system check|diagnostics?)|self[- ]?(?:test|check)|diagnostics)(?: (fully|completely|now|please))?[.!?\s]*$/i;
