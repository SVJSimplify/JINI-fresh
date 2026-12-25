import { beforeEach, describe, expect, it } from 'vitest';
import { Active, playerName, type ActiveItem, type Player } from '../src/active.js';
import type { OpenWindow } from '../src/web.js';

const T = Date.parse('2026-12-25T12:00:00Z');
const song = (x: Partial<Player> = {}): Player => ({ app: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', title: 'Blinding Lights', artist: 'The Weeknd', state: 'playing', long: 200, at: 12, speed: 1, next: true, back: true, pause: true, seek: true, ...x });
const win = (app: string, title: string, exe: string, pid: number, front = false): OpenWindow => ({ app, title, exe, pid, front });

let now = T;
let wins: OpenWindow[] = [];
let pressed: string[] = [];
let told: ActiveItem[][] = [];
let takes = true;
let timers: { id: string; name: string; due: number; createdAt: number }[] = [];
let commands: { id: string; command: string; startedAt: number }[] = [];
let a: Active;
beforeEach(() => {
  [now, wins, pressed, told, takes, timers, commands] = [T, [], [], [], true, [], []];
  a = new Active({ ready: () => true, windows: async () => wins, window: async (pid, act) => void pressed.push(`${act} ${pid}`), player: async (act, app, to) => (pressed.push(`${act} ${playerName(app)}${to === undefined ? '' : ` ${to}`}`), takes), timers: () => timers, commands: () => commands, browsing: () => [], helpers: () => [], stop: (k, id) => void pressed.push(`end ${k} ${id}`), go: (k, id) => void pressed.push(`go ${k} ${id}`), changed: (i) => told.push(i), now: () => now });
});
const ok = (message = 'Opened') => ({ tool: 'x', status: 'ok' as const, message });
const settle = () => new Promise((r) => setTimeout(r, 5));
const names = () => a.items().map((i) => `${i.kind}: ${i.title}`);

describe('what is going on', () => {
  it.each([['SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', 'Spotify'], ['Spotify.exe', 'Spotify'], ['MSEdge', 'Edge'], ['308046B0AF4A39CB', 'Firefox'], ['Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', 'Media Player'], ['C:\\Apps\\foobar2000.exe', 'Foobar2000'], ['Acme.SuperPlayer_x1!App', 'App'], ['DEADBEEF01', 'A player']])('%s is %s', (id, n) => expect(playerName(id)).toBe(n));

  it('shows the song, wherever it plays, and follows it', () => {
    a.media([song({ state: 'paused', app: 'MSEdge', title: 'A lecture', artist: '' }), song()]);
    expect(a.items()).toMatchObject([{ kind: 'media', title: 'Blinding Lights', sub: 'The Weeknd, Spotify', state: 'playing', at: 12, as: T, long: 200, can: ['toggle', 'back', 'next', 'seek', 'show'] }, { title: 'A lecture', sub: 'Edge', state: 'paused' }]);
    expect(told).toHaveLength(1);
    a.media([song({ title: 'Save Your Tears', at: 0 })]);
    expect(names()).toEqual(['media: Save Your Tears']);
    a.deaf();
    expect(told.at(-1)).toEqual([]);
  });
  it('a stream has no end, so there is nothing to jump in', () => {
    a.media([song({ long: 0, at: 0, seek: true, next: false, back: false })]);
    expect(a.items()[0]).toMatchObject({ can: ['toggle', 'show'] });
    expect(a.items()[0]!.long).toBeUndefined();
  });
  it('does what is said, and only when something plays', async () => {
    expect(await a.quick('pause')).toBeUndefined();
    expect(await a.quick('next song')).toBeUndefined();
    a.media([song()]);
    expect(await a.quick("what's playing?")).toBe('Blinding Lights, The Weeknd, Spotify.');
    expect(await a.quick('what song is this')).toContain('Blinding Lights');
    expect(await a.quick('pause the music')).toBe('Paused.');
    expect(await a.quick('skip this song')).toBe('Next one.');
    expect(pressed).toEqual(['pause Spotify', 'next Spotify']);
    a.media([song({ state: 'paused' })]);
    expect(await a.quick('resume')).toBe('Blinding Lights.');
    takes = false;
    expect(await a.quick('next song')).toBeUndefined();
    for (const s of ['play Billie Jean', 'stop', 'next', 'what is on my calendar', 'pause the download', 'continue with the task', 'skip the meeting']) if (s !== 'next') expect([s, await a.quick(s)]).toEqual([s, undefined]);
  });
  it('an app Jini opened stays on the list for as long as it is open', async () => {
    wins = [win('Calculator', 'Calculator', 'calculatorapp', 7)];
    a.did('open_app', { app: 'calculator' }, ok());
    await settle();
    expect(names()).toEqual(['app: Calculator']);
    const id = a.items()[0]!.id;
    await a.act(id, 'show');
    now += 5000;
    await a.tick();
    expect(names()).toEqual(['app: Calculator']);
    // Closed by the user, not by Jini.
    wins = [];
    now += 5000;
    await a.tick();
    expect(names()).toEqual([]);
    expect(pressed).toEqual(['front 7']);
    await expect(a.act(id, 'close')).rejects.toThrow('over already');
  });
  it('something big may take its time to open', async () => {
    a.did('open_app', { app: 'Blender' }, ok());
    await settle();
    expect(a.items()[0]).toMatchObject({ title: 'Blender', sub: 'Opening', can: [] });
    now += 20_000;
    wins = [win('Blender', 'untitled.blend', 'blender', 9)];
    await a.tick();
    expect(a.items()[0]).toMatchObject({ title: 'Blender', sub: 'untitled.blend', can: ['show', 'close'] });
  });
  it('a page: its name once it is there, gone when it is left for good, and never twice when it plays', async () => {
    wins = [win('Microsoft Edge', 'youtube.com - Personal - Microsoft Edge', 'msedge', 4, true)];
    a.did('open_url', { url: 'youtube.com' }, ok());
    await settle();
    wins = [win('Microsoft Edge', 'Lofi girl radio, beats to relax - YouTube - Personal - Microsoft Edge', 'msedge', 4, true)];
    now += 4000;
    await a.tick();
    expect(names()).toEqual(['page: Lofi girl radio, beats to relax - YouTube']);
    a.media([song({ app: 'MSEdge', title: 'Lofi girl radio, beats to relax', artist: 'Lofi Girl' })]);
    expect(names()).toEqual(['media: Lofi girl radio, beats to relax']);
    a.media([]);
    wins = [win('Microsoft Edge', 'Inbox - Personal - Microsoft Edge', 'msedge', 4, true)];
    for (let i = 0; i < 4; i++) (now += 5000), await a.tick();
    expect(names()).toEqual([]);
    wins = [win('Microsoft Edge', 'Lofi girl radio, beats to relax - YouTube - Personal - Microsoft Edge', 'msedge', 4)];
    now += 5000;
    await a.tick();
    expect(names()).toHaveLength(1);
    wins = [win('Microsoft Edge', 'Inbox - Personal - Microsoft Edge', 'msedge', 4, true)];
    for (let i = 0; i < 14; i++) (now += 5000), await a.tick();
    expect(a.items()).toEqual([]);
  });
  it('timers and commands, with their end', async () => {
    timers = [{ id: 'a', name: 'Tea', due: T + 300_000, createdAt: T }, { id: 'b', name: 'Next week', due: T + 7 * 86400_000, createdAt: T }];
    commands = [{ id: 'c1', command: 'npm run dev', startedAt: T }];
    expect(names()).toEqual(['timer: Tea', 'command: npm run dev']);
    await a.act('t:a', 'close');
    await a.act('c:c1', 'show');
    expect(pressed).toEqual(['end timer a', 'go command c1']);
  });
  it('what failed or looked at one of its own screens is not on it', async () => {
    a.did('open_app', { app: 'Nope' }, { tool: 'x', status: 'not_possible', message: '' });
    a.did('open_app', { app: 'workshop' }, ok('Workshop is one of your own screens. It is open.'));
    await settle();
    expect(a.items()).toEqual([]);
  });
  it('the model can do it too, and hears when it did not work', async () => {
    const t = a.tool();
    const run = (x: object) => t.run(x as never, { signal: AbortSignal.timeout(1000), actor: 'jini', origin: 'user' } as never) as Promise<{ status: string; say?: string; reason?: string }>;
    expect((await run({ do: 'next' })).status).toBe('not_possible');
    a.media([song()]);
    expect(await run({ do: 'seek', to: 120 })).toMatchObject({ status: 'ok' });
    expect(pressed).toEqual(['seek Spotify 120']);
    expect((await run({ do: 'pause', what: 'weeknd' })).status).toBe('ok');
    expect((await run({ do: 'close', what: 'photoshop' })).reason).toContain('There is: Blinding Lights');
    expect(a.words()).toContain('playing "Blinding Lights"');
    expect(await a.key('play_pause')).toBe('Paused "Blinding Lights".');
  });
});
