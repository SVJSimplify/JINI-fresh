import { z } from 'zod/v4';
import { BYE, HEY } from './places.js';
import { defineTool, notPossible, ok, type ToolDef, type ToolOutcome } from './tools/types.js';
import { BROWSER_EXE, NOT_YET, pageTitle, sameTitle, type OpenWindow } from './web.js';

/**
 * What is going on right now, as one live list: what plays in any app, and everything Jini has started that is still
 * there: apps, pages, timers, commands, helpers. It follows the real thing: a closed window or an ended song goes
 * from the list by itself.
 */
export type ActiveKind = 'media' | 'app' | 'page' | 'timer' | 'command' | 'browser' | 'helper';
export type ActiveDo = 'toggle' | 'play' | 'pause' | 'next' | 'back' | 'seek' | 'stop' | 'show' | 'close';
export interface ActiveItem {
  id: string;
  kind: ActiveKind;
  title: string;
  /** The artist, the app or what it is for. */
  sub?: string;
  since?: number;
  can: ActiveDo[];
  state?: 'playing' | 'paused';
  art?: string;
  /** Seconds: where it is, as of `as`, and how long it is. */
  at?: number;
  as?: number;
  long?: number;
  speed?: number;
  /** A timer rings then. */
  due?: number;
}
/** What the helper tells about one player. */
export interface Player {
  app: string;
  title: string;
  artist: string;
  album?: string;
  state: string;
  long: number;
  at: number;
  speed: number;
  next: boolean;
  back: boolean;
  pause: boolean;
  seek: boolean;
  art?: string;
}
interface Opened {
  id: string;
  kind: 'app' | 'page';
  /** What was asked for: the app by name, or the title of the page. */
  name: string;
  pid?: number;
  title: string;
  app: string;
  at: number;
  /** Since when it cannot be found any more. */
  lost?: number;
}
export interface ActiveDeps {
  ready(): boolean;
  windows(): Promise<OpenWindow[]>;
  window(pid: number, act: 'front' | 'close'): Promise<void>;
  player(act: string, app: string, to?: number): Promise<boolean>;
  timers(): { id: string; name: string; due: number; createdAt: number }[];
  commands(): { id: string; command: string; startedAt: number; view?: string }[];
  browsing(): { id: string; title: string; url: string }[];
  helpers(): { id: string; name: string; task: string; startedAt: number }[];
  stop(kind: 'timer' | 'command' | 'browser' | 'helper', id: string): void;
  /** Shows where something lives inside Jini. */
  go(kind: 'timer' | 'command' | 'browser' | 'helper', id: string): void;
  changed(items: ActiveItem[]): void;
  now?(): number;
}

const NAMES: [RegExp, string][] = [
  [/spotify/i, 'Spotify'], [/msedge|microsoftedge/i, 'Edge'], [/chrome/i, 'Chrome'], [/brave/i, 'Brave'], [/firefox|308046B0AF4A39CB/i, 'Firefox'], [/opera/i, 'Opera'], [/zunemusic|mediaplayer/i, 'Media Player'],
  [/zunevideo/i, 'Films & TV'], [/vlc/i, 'VLC'], [/applemusic|itunes/i, 'Apple Music'], [/amazonmusic/i, 'Amazon Music'], [/netflix/i, 'Netflix'], [/whatsapp/i, 'WhatsApp'], [/telegram/i, 'Telegram'], [/jiosaavn|saavn/i, 'JioSaavn'], [/gaana/i, 'Gaana'], [/deezer/i, 'Deezer'], [/tidal/i, 'TIDAL']
];
/** "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" is no name for a person. */
export function playerName(id: string): string {
  const known = NAMES.find(([r]) => r.test(id))?.[1];
  if (known) return known;
  const bare = id.split('!').at(-1)!.split(/[\\/]/).at(-1)!.replace(/\.exe$/i, '').split('_')[0]!.split('.').at(-1)!;
  return bare && !/^[0-9A-F]{8,}$/i.test(bare) ? bare.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()) : 'A player';
}
const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Long enough to look at another tab in between. */
const GONE = 45_000;
const MOST = 8;

export class Active {
  private players: Player[] = [];
  private heard = 0;
  private opened: Opened[] = [];
  private told = '';
  private list: ActiveItem[] = [];
  private timer?: NodeJS.Timeout;
  private looking = false;
  private lookedAt = 0;
  private n = 0;

  constructor(private readonly d: ActiveDeps) {}
  private now(): number {
    return this.d.now?.() ?? Date.now();
  }
  /** While somebody has the window open. */
  start(): void {
    this.timer ??= setInterval(() => void this.tick(), 1500);
    this.timer.unref?.();
  }
  close(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  // ---- what comes in

  media(players: Player[]): void {
    this.players = players;
    this.heard = this.now();
    this.tell();
  }
  /** The helper is gone, and with it what it knew. */
  deaf(): void {
    if (this.players.length) this.media([]);
  }
  /** Looks at each thing Jini does: what opens something goes on the list. */
  did(tool: string, args: unknown, o: ToolOutcome): void {
    if (o.status !== 'ok' || !this.d.ready()) return;
    const a = (args ?? {}) as { app?: unknown; do?: unknown };
    const app = typeof a.app === 'string' ? a.app : '';
    if (/^(open_url|open_search|play_video)$/.test(tool)) void this.page();
    else if (tool === 'open_app' && app && !/one of your own screens/.test(o.message)) void this.app(app);
    else if (tool === 'switch_app' && app && (a.do === undefined || a.do === 'front')) void this.app(app);
  }
  private async app(name: string): Promise<void> {
    const w = this.find(await this.d.windows().catch(() => []), name);
    if (!w) return this.add({ kind: 'app', name, title: '', app: name });
    if (BROWSER_EXE.test(w.exe)) return this.add({ kind: 'page', name: pageTitle(w.title), pid: w.pid, title: pageTitle(w.title), app: w.app });
    this.add({ kind: 'app', name, pid: w.pid, title: w.title, app: w.app });
  }
  private async page(): Promise<void> {
    const all = (await this.d.windows().catch(() => [])).filter((w) => BROWSER_EXE.test(w.exe));
    const w = all.find((x) => x.front) ?? all[0];
    if (w && pageTitle(w.title)) this.add({ kind: 'page', name: pageTitle(w.title), pid: w.pid, title: pageTitle(w.title), app: w.app });
  }
  private find(all: OpenWindow[], name: string): OpenWindow | undefined {
    const n = flat(name);
    return all.find((w) => flat(w.app) === n || flat(w.exe) === n) ?? (n.length > 2 ? all.find((w) => flat(w.app).includes(n) || (!BROWSER_EXE.test(w.exe) && flat(w.title).includes(n))) : undefined);
  }
  private add(o: Omit<Opened, 'id' | 'at'>): void {
    const same = this.opened.find((x) => (o.kind === 'app' ? x.kind === 'app' && ((o.pid !== undefined && x.pid === o.pid) || flat(x.name) === flat(o.name)) : x.kind === 'page' && x.title === o.title));
    if (same) Object.assign(same, o, { at: this.now(), lost: undefined });
    else this.opened = [...this.opened, { ...o, id: `w${++this.n}`, at: this.now() }].slice(-MOST);
    this.tell();
  }

  // ---- keeping it true

  async tick(): Promise<void> {
    if (this.opened.length && this.d.ready() && !this.looking && this.now() - this.lookedAt > 2800) {
      this.looking = true;
      this.lookedAt = this.now();
      try {
        this.check(await this.d.windows());
      } catch {
        // Busy. The next look is soon enough.
      } finally {
        this.looking = false;
      }
    }
    this.tell();
  }
  private check(all: OpenWindow[]): void {
    const now = this.now();
    this.opened = this.opened.filter((o) => {
      if (o.kind === 'app') {
        const w = (o.pid !== undefined ? all.find((x) => x.pid === o.pid) : undefined) ?? this.find(all, o.name);
        if (w) return Object.assign(o, { pid: w.pid, title: w.title, app: w.app, lost: undefined }), true;
        // Something big takes its time to open. What was there and is gone, was closed.
        return o.pid === undefined && now - o.at < 40_000;
      }
      const mine = all.filter((x) => x.pid === o.pid);
      if (!mine.length) return false;
      const w = mine.find((x) => sameTitle(pageTitle(x.title), o.title));
      // Right after opening the title still changes from the address to the name of the page.
      const young = now - o.at < 12_000 && NOT_YET.test(o.title) ? mine.find((x) => x.front) : undefined;
      if (w ?? young) return Object.assign(o, { title: pageTitle((w ?? young)!.title) || o.title, lost: undefined }), true;
      o.lost ??= now;
      return now - o.lost < GONE;
    });
  }

  items(): ActiveItem[] {
    const now = this.now();
    const media = this.players.map((p, i): ActiveItem => {
      const playing = p.state === 'playing';
      return { id: `m:${p.app}${this.players.findIndex((x) => x.app === p.app) === i ? '' : `#${i}`}`, kind: 'media', title: p.title, sub: [p.artist, playerName(p.app)].filter(Boolean).join(', '), state: playing ? 'playing' : 'paused', art: p.art || undefined, ...(p.long ? { at: p.at, as: this.heard, long: p.long, speed: p.speed || 1 } : {}), can: [...(p.pause ? (['toggle'] as const) : []), ...(p.back ? (['back'] as const) : []), ...(p.next ? (['next'] as const) : []), ...(p.seek && p.long ? (['seek'] as const) : []), 'show'] };
    });
    // The one that plays comes first.
    media.sort((a, b) => Number(b.state === 'playing') - Number(a.state === 'playing'));
    const shown = (o: Opened) => this.players.some((p) => (o.kind === 'page' ? sameTitle(o.title, p.title) : flat(playerName(p.app)) === flat(o.app)));
    return [
      ...media,
      ...this.d.timers().filter((t) => t.due > now - 2000 && t.due - now < 24 * 3600_000).sort((a, b) => a.due - b.due).slice(0, 4).map((t): ActiveItem => ({ id: `t:${t.id}`, kind: 'timer', title: t.name, due: t.due, since: t.createdAt, can: ['show', 'close'] })),
      ...this.d.helpers().slice(0, 4).map((h): ActiveItem => ({ id: `h:${h.id}`, kind: 'helper', title: h.task.split('\n')[0]!.slice(0, 120), sub: h.name, since: h.startedAt, can: ['show', 'close'] })),
      ...this.d.browsing().map((b): ActiveItem => ({ id: `b:${b.id}`, kind: 'browser', title: b.title || b.url, sub: "Jini's own browser", can: ['show', 'close'] })),
      ...this.d.commands().slice(0, 4).map((c): ActiveItem => ({ id: `c:${c.id}`, kind: 'command', title: c.command.replace(/\s+/g, ' ').slice(0, 120), sub: 'Running in the terminal', since: c.startedAt, can: ['show', 'close'] })),
      ...[...this.opened].reverse().filter((o) => !o.lost && !shown(o)).map((o): ActiveItem => ({ id: `o:${o.id}`, kind: o.kind, title: o.kind === 'page' ? o.title : o.app, sub: o.kind === 'page' ? o.app : o.title && flat(o.title) !== flat(o.app) ? o.title.slice(0, 120) : o.pid === undefined ? 'Opening' : undefined, since: o.at, can: o.pid === undefined ? [] : o.kind === 'page' ? ['show'] : ['show', 'close'] }))
    ];
  }
  private tell(): void {
    this.list = this.items();
    const key = JSON.stringify(this.list.map((i) => ({ ...i, art: i.art?.length })));
    if (key === this.told) return;
    this.told = key;
    this.d.changed(this.list);
  }

  // ---- doing something with it

  async act(id: string, what: ActiveDo, to?: number): Promise<void> {
    const i = this.items().find((x) => x.id === id);
    if (!i) throw new Error('That is over already');
    if (!i.can.includes(what) && !(i.kind === 'media' && ['play', 'pause', 'stop'].includes(what) && i.can.includes('toggle'))) throw new Error(`${i.kind === 'media' ? i.sub?.split(', ').at(-1) : 'This'} does not let Jini do that`);
    const own = id.slice(2);
    if (i.kind === 'media') {
      const p = this.players.find((x) => x.app === own.replace(/#\d+$/, ''))!;
      if (what === 'show') {
        const all = await this.d.windows();
        const w = all.find((x) => sameTitle(pageTitle(x.title), p.title)) ?? this.find(all, playerName(p.app));
        if (!w) throw new Error(`${playerName(p.app)} plays without a window`);
        return this.d.window(w.pid, 'front');
      }
      if (!(await this.d.player(what, p.app, to))) throw new Error(`${playerName(p.app)} did not take that`);
      return;
    }
    if (i.kind === 'app' || i.kind === 'page') {
      const o = this.opened.find((x) => x.id === own)!;
      await this.d.window(o.pid!, what === 'close' ? 'close' : 'front');
      if (what === 'close') (this.opened = this.opened.filter((x) => x !== o)), this.tell();
      return;
    }
    if (what === 'close') this.d.stop(i.kind, own);
    else this.d.go(i.kind, own);
    this.tell();
  }
  private song(): ActiveItem | undefined {
    return this.items().find((i) => i.kind === 'media');
  }

  /** For the media keys: the same, but it is known what it did. */
  async key(what: 'play_pause' | 'next' | 'previous' | 'stop_playing'): Promise<string | undefined> {
    const s = this.song();
    if (!s) return undefined;
    const act = ({ play_pause: 'toggle', next: 'next', previous: 'back', stop_playing: 'stop' } as const)[what];
    return this.act(s.id, act).then(() => (act === 'toggle' ? `${s.state === 'playing' ? 'Paused' : 'Playing'} "${s.title}".` : act === 'stop' ? `Stopped "${s.title}".` : `Went to the ${act === 'next' ? 'next' : 'previous'} one after "${s.title}".`), () => undefined);
  }

  // ---- words

  /** "Pause", "next song", "what is playing". Undefined: not about this, or nothing plays. */
  async quick(said: string): Promise<string | undefined> {
    const s = said.trim().replace(/[.!?\s]+$/, '');
    const m = (r: string) => new RegExp(`${HEY}${r}${BYE}`, 'i').exec(s);
    const song = this.song();
    if (!song) return undefined;
    const thing = '(?: (?:the |this |that )?(?:song|music|track|video|it|playback|one))?';
    const by = async (what: ActiveDo, say: string) => {
      try {
        await this.act(song.id, what);
        return say;
      } catch {
        // The keys on the keyboard may still do it.
        return undefined;
      }
    };
    if (m(`(?:what(?:'|’)?s|what is|which|what)(?: (?:song|music|track))?(?: is)?(?: this)?(?: (?:playing|on|this song|this music|that song))(?: right now| now| currently)?`) || m('(?:who sings this|what song is (?:this|that|playing))(?: song)?')) return `${song.title}${song.sub ? `, ${song.sub}` : ''}.${song.state === 'paused' ? ' It is paused.' : ''}`;
    if (song.state === 'playing' && m(`(?:pause|stop|hold)${thing}`) && !/^stop$/i.test(s)) return by('pause', 'Paused.');
    if (song.state === 'paused' && m(`(?:resume|continue|unpause|keep playing|play)(?: (?:the |this |that )?(?:song|music|track|video|it|again))?`)) return by('play', `${song.title}.`);
    if (m('(?:next|skip)(?: (?:the |this |that )?(?:song|track|one|video|it))?') && song.can.includes('next')) return by('next', 'Next one.');
    if (m('(?:previous|last|go back a)(?: (?:song|track|one|video))') && song.can.includes('back')) return by('back', 'The one before.');
    return undefined;
  }
  /** For the model, with every message. */
  words(): string {
    const all = this.items();
    if (!all.length) return '';
    return `\nGoing on right now (live, the user sees it beside the chat): ${all.slice(0, 10).map((i) => `${i.kind === 'media' ? `${i.state} "${i.title}"` : i.kind === 'timer' ? `timer "${i.title}" at ${new Date(i.due!).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : `${i.kind} "${i.title.slice(0, 80)}"`}${i.sub ? ` (${i.sub.slice(0, 80)})` : ''}`).join('; ')}. For these use the tool going_on.`;
  }
  tool(): ToolDef {
    return defineTool({
      name: 'going_on',
      summary: 'What is going on right now: what plays, and the apps, pages, timers, commands and helpers you started. Pause, skip, jump, show or close them.',
      doc: 'do "list" tells all of it. pause, play, next, back and stop are for what plays; seek jumps to a second, in to. show brings something to the front, close ends it. what: some words of its title or app. Leave it out for the song or video that plays. The answer says whether it worked. To play something new use play_video, or the app the user names.',
      args: z.object({ do: z.enum(['list', 'pause', 'play', 'next', 'back', 'stop', 'seek', 'show', 'close']), what: z.string().min(1).max(120).optional(), to: z.number().min(0).max(86400).optional() }).strict(),
      examples: [
        { say: 'skip this song', call: { do: 'next' } },
        { say: 'jump to two minutes', call: { do: 'seek', to: 120 } },
        { say: 'close the calculator you opened', call: { do: 'close', what: 'calculator' } }
      ],
      risk: 'automatic',
      timeoutMs: 20_000,
      run: async (a) => {
        const all = this.items();
        if (a.do === 'list') return ok(all.length ? all.map((i) => `- ${i.kind}: ${i.title}${i.sub ? ` (${i.sub})` : ''}${i.state ? `, ${i.state}` : ''}${i.due ? `, at ${new Date(i.due).toLocaleTimeString('en-US')}` : ''}`).join('\n') : 'Nothing is playing, and nothing you started is still open.');
        const w = a.what ? flat(a.what) : '';
        const it = w ? (all.find((i) => flat(`${i.title} ${i.sub ?? ''}`).includes(w)) ?? all.find((i) => sameTitle(`${i.title} ${i.sub ?? ''}`, a.what!))) : a.do === 'show' || a.do === 'close' ? undefined : this.song();
        if (!it) return notPossible(w ? `"${a.what}" is not on the list. There is: ${all.map((i) => i.title).join('; ') || 'nothing'}.` : a.do === 'show' || a.do === 'close' ? 'Say which one, in what.' : 'Nothing is playing in an app that tells Windows about it. pc_control can press the media key.');
        if (a.do === 'seek' && a.to === undefined) return notPossible('Say the second, in to.');
        try {
          await this.act(it.id, a.do as ActiveDo, a.to);
        } catch (e) {
          return notPossible((e as Error).message);
        }
        return ok(`Done: ${a.do} "${it.title}".`);
      }
    }) as ToolDef;
  }
}
