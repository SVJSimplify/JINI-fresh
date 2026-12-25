import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FreefallBridge } from './freefall.js';

/** The person's own browsers: which ones are here, their profiles, and what they show. */

export type BrowserName = 'edge' | 'chrome' | 'brave' | 'firefox';

export interface Profile {
  browser: BrowserName;
  exe: string;
  /** Folder name the browser knows the profile by. */
  dir: string;
  name: string;
  /** Other names it goes by. */
  also: string[];
}

export const LABEL: Record<BrowserName, string> = { edge: 'Edge', chrome: 'Chrome', brave: 'Brave', firefox: 'Firefox' };
const WHERE: Record<BrowserName, { exe: string[]; data?: string[] }> = {
  edge: { exe: ['Microsoft', 'Edge', 'Application', 'msedge.exe'], data: ['Microsoft', 'Edge', 'User Data'] },
  chrome: { exe: ['Google', 'Chrome', 'Application', 'chrome.exe'], data: ['Google', 'Chrome', 'User Data'] },
  brave: { exe: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'], data: ['BraveSoftware', 'Brave-Browser', 'User Data'] },
  firefox: { exe: ['Mozilla Firefox', 'firefox.exe'] }
};
export const BROWSER_EXE = /^(msedge|chrome|brave|firefox|opera|vivaldi|arc|zen|librewolf)$/;

export class Browsers {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  exe(b: BrowserName): string | undefined {
    for (const base of [this.env.ProgramFiles, this.env['ProgramFiles(x86)'], this.env.LOCALAPPDATA]) {
      const p = base && join(base, ...WHERE[b].exe);
      if (p && existsSync(p)) return p;
    }
    return undefined;
  }

  installed(): BrowserName[] {
    return (Object.keys(WHERE) as BrowserName[]).filter((b) => this.exe(b));
  }

  /** Read from the browser's own list. Only names are read, nothing that is private to the profile. */
  profiles(): Profile[] {
    const out: Profile[] = [];
    for (const b of Object.keys(WHERE) as BrowserName[]) {
      const exe = this.exe(b);
      const data = WHERE[b].data;
      if (!exe || !data || !this.env.LOCALAPPDATA) continue;
      try {
        const state = JSON.parse(readFileSync(join(this.env.LOCALAPPDATA, ...data, 'Local State'), 'utf8')) as { profile?: { info_cache?: Record<string, Record<string, unknown>> } };
        for (const [dir, info] of Object.entries(state.profile?.info_cache ?? {})) {
          const names = ['name', 'shortcut_name', 'gaia_name', 'gaia_given_name'].map((k) => info[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
          out.push({ browser: b, exe, dir, name: names[0] ?? dir, also: [...new Set([...names.slice(1), dir])] });
        }
      } catch {
        // Never started, or a format this does not know.
      }
    }
    return out;
  }

  /** The profile somebody means, or a sentence saying what there is to choose from. */
  pick(browser?: BrowserName, profile?: string): { exe: string; args: string[]; label: string } | { problem: string } {
    const named = profile ? (/\b(edge|chrome|brave)\b/i.exec(profile)?.[1]?.toLowerCase() as BrowserName | undefined) : undefined;
    const b = browser ?? named;
    if (b && !this.exe(b)) {
      const have = this.installed().map((x) => LABEL[x]);
      return { problem: `${LABEL[b]} is not installed on this PC. ${have.length ? `Installed: ${have.join(', ')}.` : ''}`.trim() };
    }
    const want = (profile ?? '').replace(/\b(microsoft|google|edge|chrome|brave|browser|profile|the|my)\b/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!want) {
      if (!b) return { problem: `Which profile? ${this.choices()}` };
      return { exe: this.exe(b)!, args: [], label: LABEL[b] };
    }
    const all = this.profiles().filter((p) => !b || p.browser === b);
    const names = (p: Profile) => [p.name, ...p.also].map((n) => n.toLowerCase());
    for (const test of [(n: string) => n === want, (n: string) => n.split(/\s+/).includes(want) || n.startsWith(want), (n: string) => n.includes(want)]) {
      const hits = all.filter((p) => names(p).some(test));
      if (hits.length === 1) return { exe: hits[0]!.exe, args: [`--profile-directory=${hits[0]!.dir}`], label: `${LABEL[hits[0]!.browser]}, profile ${hits[0]!.name}` };
      if (hits.length > 1) return { problem: `More than one profile fits "${profile}": ${hits.map((p) => `${LABEL[p.browser]} ${p.name}`).join(', ')}. Ask the user which one.` };
    }
    return { problem: `There is no browser profile called "${profile}". ${this.choices(b)}` };
  }

  private choices(b?: BrowserName): string {
    const all = this.profiles().filter((p) => !b || p.browser === b);
    return all.length ? `The profiles here are: ${all.map((p) => `${LABEL[p.browser]} ${p.name}`).join(', ')}. Ask the user which one.` : 'No browser profiles were found on this PC.';
  }
}

/** The browser links open in, from the user's own choice in Windows. */
export function usualBrowser(): Promise<BrowserName | undefined> {
  return new Promise((done) => {
    execFile('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'], { windowsHide: true, timeout: 8000 }, (e, out) => {
      const id = String(out ?? '').toLowerCase();
      done(e ? undefined : id.includes('msedge') ? 'edge' : id.includes('chrome') ? 'chrome' : id.includes('brave') ? 'brave' : id.includes('firefox') ? 'firefox' : undefined);
    });
  });
}

/** Starts the browser itself with the address as one argument, so nothing in the address can run a command. */
export function startBrowser(exe: string, args: string[], url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return Promise.reject(new Error('only http(s) links can be opened'));
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [...args, url], { detached: true, stdio: 'ignore', windowsHide: false });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export interface OpenWindow {
  app: string;
  title: string;
  exe: string;
  pid: number;
  front: boolean;
}

export interface MediaState {
  app: string;
  title: string;
  artist: string;
  state: string;
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((r) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener('abort', done);
      r();
    }
    signal?.addEventListener('abort', done, { once: true });
  });

/** Page title without the browser's own words around it. */
export const pageTitle = (t: string) =>
  t
    .replace(/\s+[-–—]\s+(?:[^-–—]{1,40}\s+[-–—]\s+)?(?:Microsoft\W{0,3}Edge|Google Chrome|Brave|Mozilla Firefox|Opera|Vivaldi)\s*$/iu, '')
    .replace(/ and \d+ more pages?$/i, '')
    .replace(/^\(\d+\)\s*/, '')
    .trim();
/** Shown while a page is still on its way. */
export const NOT_YET = /^(new tab|untitled|about:blank|loading\W*|https?:\/\/.*|[\w-]+(\.[\w-]+)+(\/\S*)?)$/i;

export class PageCheck {
  constructor(
    private readonly ff: Pick<FreefallBridge, 'call' | 'getStatus'>,
    private readonly pause = 400
  ) {}

  ready(): boolean {
    return this.ff.getStatus().state === 'ready';
  }

  async all(signal?: AbortSignal): Promise<OpenWindow[]> {
    return this.ready() ? this.ff.call<OpenWindow[]>('windows', {}, signal).catch(() => []) : [];
  }

  async windows(signal?: AbortSignal): Promise<OpenWindow[]> {
    return (await this.all(signal)).filter((w) => BROWSER_EXE.test(w.exe));
  }

  /** What a browser shows once the page is there. `fits` is a title worth stopping for. */
  async shows(before: OpenWindow[], signal?: AbortSignal, ms = 7000, fits?: (title: string) => boolean): Promise<OpenWindow | undefined> {
    if (!this.ready()) return undefined;
    const old = new Set(before.map((w) => `${w.pid}|${w.title}`));
    let end = Date.now() + ms;
    // A browser that was closed, or never used before, takes its time to come up.
    const patient = before.length ? 0 : Date.now() + this.pause * 75;
    let last = '';
    let best: OpenWindow | undefined;
    while (Date.now() < end && !signal?.aborted) {
      await wait(this.pause, signal);
      const now = await this.windows(signal);
      if (!now.length && Date.now() >= end - this.pause && Date.now() < patient) end += this.pause * 2;
      const fresh = now.filter((w) => !old.has(`${w.pid}|${w.title}`) && !NOT_YET.test(pageTitle(w.title)));
      const hit = fits ? now.find((w) => fits(pageTitle(w.title))) : (fresh.find((w) => w.front) ?? fresh[0]);
      if (hit && (fits || hit.title === last)) return { ...hit, title: pageTitle(hit.title) };
      best = hit ?? fresh[0] ?? best;
      last = hit?.title ?? '';
    }
    const front = best ?? (await this.windows(signal)).find((w) => w.front && !NOT_YET.test(pageTitle(w.title)));
    return front && { ...front, title: pageTitle(front.title) };
  }

  media(play?: string, signal?: AbortSignal): Promise<MediaState[]> {
    return this.ff.call<MediaState[]>('media', play ? { play } : {}, signal, 15000);
  }

  /**
   * Whether a video really plays. Windows itself knows; where it does not say, the player's own button
   * does: it reads "Pause" while something plays and "Play" while it does not.
   */
  async plays(w: OpenWindow, title: string, mayPress: boolean, signal?: AbortSignal, ms = 9000): Promise<'playing' | 'paused' | 'unknown'> {
    const end = Date.now() + ms;
    let pressed = false;
    let state: 'playing' | 'paused' | 'unknown' = 'unknown';
    while (Date.now() < end && !signal?.aborted) {
      const m = (await this.media(undefined, signal).catch(() => [])).find((x) => x.title && sameTitle(x.title, title));
      if (m?.state === 'playing') return 'playing';
      if (m) state = 'paused';
      if (m?.state === 'paused' && mayPress && !pressed) {
        pressed = true;
        await this.media(m.title, signal).catch(() => []);
        continue;
      }
      if (!m) {
        const b = await this.button(w.pid, signal);
        if (b?.pause) return 'playing';
        if (b) state = 'paused';
        if (b && mayPress && !pressed) {
          pressed = true;
          await this.ff.call('act', { pid: w.pid, steps: [{ do: 'click', on: b.n }], mouse: false }, signal, 15000).catch(() => undefined);
        }
      }
      await wait(700, signal);
    }
    return state;
  }

  /** YouTube sometimes wants a sign-in before it plays anything. Then nothing Jini does will start it. */
  async wantsSignIn(w: OpenWindow, signal?: AbortSignal): Promise<boolean> {
    const r = await this.ff.call<{ text: string }>('look', { pid: w.pid, find: 'sign in to confirm' }, signal).catch(() => undefined);
    return /"Sign in to confirm/i.test(r?.text ?? '');
  }

  private async button(pid: number, signal?: AbortSignal): Promise<{ n: number; pause: boolean } | undefined> {
    const r = await this.ff.call<{ text: string }>('look', { pid, find: 'keyboard shortcut k' }, signal).catch(() => undefined);
    const alt = r && /\[\d+\]/.test(r.text) ? r : await this.ff.call<{ text: string }>('look', { pid, find: '(k)' }, signal).catch(() => undefined);
    const m = /\[(\d+)\] \w+ "(Play|Pause)\b/i.exec(alt?.text ?? '');
    return m ? { n: Number(m[1]), pause: /pause/i.test(m[2]!) } : undefined;
  }
}

const wordsOf = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Window titles get cut and decorated, so most of the words is enough. */
export function sameTitle(shown: string, wanted: string): boolean {
  const have = new Set(wordsOf(shown));
  const want = [...new Set(wordsOf(wanted))];
  return want.length > 0 && want.filter((w) => have.has(w)).length >= Math.ceil(want.length * 0.6);
}

// ------------------------------------------------------------------ YouTube

export interface Video {
  id: string;
  title: string;
  channel: string;
  length: string;
}

type PageFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const textOf = (v: unknown): string => {
  const t = v as { simpleText?: string; runs?: { text: string }[] } | undefined;
  return t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';
};

export function readVideos(html: string): Video[] {
  const at = html.indexOf('ytInitialData = ');
  if (at < 0) return [];
  const from = html.indexOf('{', at);
  const to = html.indexOf(';</script>', from);
  let data: unknown;
  try {
    data = JSON.parse(html.slice(from, to < 0 ? undefined : to));
  } catch {
    return [];
  }
  const out: Video[] = [];
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object' || out.length >= 20) return;
    const r = (v as { videoRenderer?: Record<string, unknown> }).videoRenderer;
    if (r && typeof r.videoId === 'string' && /^[\w-]{11}$/.test(r.videoId)) out.push({ id: r.videoId, title: textOf(r.title), channel: textOf(r.ownerText ?? r.longBylineText), length: textOf(r.lengthText) });
    else for (const x of Object.values(v)) walk(x);
  };
  walk(data);
  return out;
}

export async function findVideos(query: string, webFetch: PageFetch, signal?: AbortSignal): Promise<Video[]> {
  // SOCS=CAI answers YouTube's cookie question with "reject all".
  const res = await webFetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.2)', 'accept-language': 'en', cookie: 'SOCS=CAI' }, signal });
  if (!res.ok) throw new Error(`YouTube answered with error ${res.status}`);
  return readVideos(await res.text());
}

/** Versions nobody means unless they say so. */
const ODD = ['cover', 'karaoke', 'instrumental', 'reaction', 'remix', 'live', 'lyrics', 'lyric', 'slowed', 'reverb', 'nightcore', '8d', 'tutorial', 'parody', 'mashup', 'hour', 'hours', 'loop', 'shorts', 'trailer', 'teaser', 'behind', 'making', 'review'];

/** The result that fits the request best, or nothing when none has most of its words. */
export function bestVideo(query: string, found: Video[]): Video | undefined {
  const want = [...new Set(wordsOf(query))].filter((w) => !['play', 'video', 'song', 'the', 'a', 'by', 'on', 'youtube', 'please', 'official', 'music'].includes(w));
  const asked = new Set(wordsOf(query));
  const scored = found.map((v, i) => {
    const have = new Set(wordsOf(`${v.title} ${v.channel}`));
    const fit = want.length ? want.filter((w) => have.has(w)).length / want.length : 1;
    const odd = ODD.filter((w) => have.has(w) && !asked.has(w)).length;
    const official = /\bofficial\b/i.test(v.title) || /\b(vevo|topic)\b/i.test(v.channel) ? 0.35 : 0;
    return { v, fit, score: fit * 2 + official - odd * 0.5 - i * 0.05 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0] && scored[0].fit >= 0.6 ? scored[0].v : undefined;
}

export const videoId = (url: string): string | undefined => {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^(www|m|music)\./, '');
    const id = h === 'youtu.be' ? u.pathname.slice(1) : h === 'youtube.com' ? (u.searchParams.get('v') ?? /^\/(?:shorts|embed|live)\/([\w-]{11})/.exec(u.pathname)?.[1]) : undefined;
    return id && /^[\w-]{11}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
};

export const videoIdsIn = (text: string): string[] => [...text.matchAll(/(?:youtu\.be\/|[?&]v=|\/(?:shorts|embed|live)\/)([\w-]{11})(?![\w-])/g)].map((m) => m[1]!);

/** The name YouTube gives a video, to compare with what was asked for. */
export async function videoName(id: string, webFetch: PageFetch, signal?: AbortSignal): Promise<string | undefined> {
  const res = await webFetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal });
  if (!res.ok) return undefined;
  try {
    const j = JSON.parse(await res.text()) as { title?: string; author_name?: string };
    return j.title ? `${j.title}${j.author_name ? ` (${j.author_name})` : ''}` : undefined;
  } catch {
    return undefined;
  }
}
