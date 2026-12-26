import { beforeEach, describe, expect, it } from 'vitest';
import { forget, type Mark } from '../src/globe-layers.js';
import { longAgo, Past } from '../src/globe-past.js';
import { inOrder, sights, toSay, Tour, type Stop, type TourDeps, type TourState } from '../src/globe-tour.js';
import { Globe, type GlobeState } from '../src/globe.js';

const T0 = Date.parse('2026-12-25T12:00:00Z');
const H = 3600_000;
/** What Wikipedia answers: the list of what is near, then what is written about each. */
const PAGES = [
  { title: 'Tokyo Station', index: 1, description: 'Railway station in Tokyo', lat: 35.681, lon: 139.767 },
  { title: 'Sensō-ji', index: 2, description: 'Buddhist temple in Asakusa', lat: 35.7147, lon: 139.7967 },
  { title: 'Tokyo Tower', index: 3, description: 'Communications tower', lat: 35.6586, lon: 139.7454 },
  { title: 'Tokyo Skytree', index: 4, description: 'Broadcasting and observation tower', lat: 35.7101, lon: 139.8107 },
  { title: 'Kaminarimon', index: 5, description: 'Gate of the temple', lat: 35.7112, lon: 139.7963 },
  { title: 'Nakamise', index: 6, description: 'Street market', lat: 35.7146, lon: 139.7966 },
  { title: 'Tokyo Dome', index: 8, description: 'Stadium in Bunkyo', lat: 35.7056, lon: 139.7519 },
  { title: 'Imperial Palace', index: 7, description: 'Residence of the Emperor in Tokyo City', lat: 35.6825, lon: 139.7521 }
];
let asked: string[] = [];
const get = async (url: string) => {
  asked.push(url);
  const u = new URL(url);
  let body: unknown = {};
  if (u.hostname === 'en.wikipedia.org') {
    const titles = u.searchParams.get('titles')?.split('|');
    const of = (p: (typeof PAGES)[number]) => ({ title: p.title, index: p.index, description: p.description, coordinates: [{ lat: p.lat, lon: p.lon, dim: 300 }], ...(titles ? { extract: `${p.title} (東京, Tōkyō; [toː]) is a sight. It was built in 1958. ${'It is known to many people all over the world. '.repeat(12)}` } : {}) });
    const views: Record<string, number> = { 'Sensō-ji': 900, 'Tokyo Tower': 800, 'Tokyo Skytree': 850, Kaminarimon: 300, Nakamise: 100, 'Imperial Palace': 700, 'Tokyo Dome': 1000 };
    if (u.searchParams.get('prop') === 'pageviews') body = u.searchParams.get('pvipcontinue') ? { query: { pages: titles!.slice(3).map((t) => ({ title: t, pageviews: { a: views[t], b: null } })) } } : { query: { pages: titles!.map((t, i) => ({ title: t, ...(i < 3 ? { pageviews: { a: views[t] } } : {}) })) }, continue: { pvipcontinue: 'x' } };
    else body = { query: { pages: PAGES.filter((p) => !titles || titles.includes(p.title)).map(of) } };
  }
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};

describe('what is told on a tour', () => {
  it('leaves out what is in brackets, and ends with a whole sentence', () => {
    const [a, more] = toSay('Sensō-ji ([sẽ̞ɰ̃so̞ːʑi] ⓘ, Japanese: 浅草寺), or St. Asakusa, is a temple. It is 38.5 m high. It is old. It burned down in 1945 and was built again.', 80);
    expect(a).toBe('Sensō-ji, or St. Asakusa, is a temple. It is 38.5 m high. It is old.');
    expect(more).toBe('It burned down in 1945 and was built again.');
    expect(toSay('No full stop', 80)).toEqual(['No full stop.', '']);
  });
  it('takes first what people read about, and a stadium after that', async () => {
    const s = await sights(get, { name: 'Tokyo', lat: 35.68, lon: 139.76, km: 30 }, 4);
    expect(s.map((x) => x.name)).toEqual(['Sensō-ji', 'Tokyo Skytree', 'Imperial Palace', 'Tokyo Tower']);
  });
  it('picks sights and not stations, one where two stand side by side, and goes to the closest next', async () => {
    const s = await sights(get, { name: 'Tokyo', lat: 35.68, lon: 139.76, km: 30 });
    expect(s.map((x) => x.name)).toEqual(['Sensō-ji', 'Kaminarimon', 'Tokyo Skytree', 'Tokyo Dome', 'Imperial Palace', 'Tokyo Tower']);
    expect(s[0]!.text).toMatch(/^Sensō-ji is a sight\. It was built in 1958\./);
    expect(s[0]!.text.length).toBeLessThan(330);
    expect(s[0]!.more).toBeTruthy();
    expect(s[0]!.link).toBe('https://en.wikipedia.org/wiki/Sens%C5%8D-ji');
    expect(inOrder([])).toEqual([]);
  });
});

describe('going from stop to stop', () => {
  let now = 0;
  let voice: ReturnType<TourDeps['voice']>;
  let said: string[];
  let shown: [string, boolean][];
  let over: boolean[];
  let t: Tour;
  const stop = (name: string): Stop => ({ name, lat: 0, lon: 0, km: 1, text: `${name} is old.`, more: `${name} is very old.` });
  const run = (ms: number) => { for (let i = 0; i < ms; i += 250) (now += 250), t.tick(); };
  beforeEach(() => {
    [now, voice, said, shown, over] = [T0, 'listening', [], [], []];
    t = new Tour({ now: () => now, voice: () => voice, say: (x) => void said.push(x), show: (s: TourState, moved) => void shown.push([s.stops[s.at]!.name, moved]), ended: (w) => void over.push(w) });
    t.begin('Rome', [stop('Forum'), stop('Pantheon')]);
  });
  it('flies first, then tells, and goes on when it has finished speaking', () => {
    run(2500);
    expect(said).toEqual([]);
    run(500);
    expect(said).toEqual(['Forum is old.']);
    voice = 'speaking';
    run(20_000);
    expect(shown).toHaveLength(1);
    voice = 'listening';
    run(1500);
    expect(shown.at(-1)).toEqual(['Pantheon', true]);
    run(12_000);
    expect([said, over, t.state]).toEqual([['Forum is old.', 'Pantheon is old.'], [true], undefined]);
  });
  it('waits when somebody asks something, and goes on after the answer', () => {
    run(3000);
    voice = 'hearing';
    run(3000);
    voice = 'thinking';
    run(9000);
    voice = 'speaking';
    run(9000);
    expect(shown).toHaveLength(1);
    voice = 'listening';
    run(3000);
    expect(shown.at(-1)![0]).toBe('Pantheon');
  });
  it('waits for a word when told to, tells more, and goes back', () => {
    run(3000);
    t.hold();
    run(60_000);
    expect(shown.at(-1)).toEqual(['Forum', false]);
    expect(t.more()).toBe('Forum is very old.');
    t.hold(false);
    run(4000);
    expect(shown.at(-1)![0]).toBe('Pantheon');
    expect(t.go(-1)).toBe('Forum.');
    expect(t.go(1)).toBe('Pantheon.');
    expect(t.go(1)).toBe('That was the last one.');
    expect(t.go(1)).toBe('No tour is going on.');
  });
  it('gives time to read when nothing is spoken', () => {
    voice = 'off';
    run(3000);
    run(6000);
    expect(shown).toHaveLength(1);
    run(2000);
    expect(shown).toHaveLength(2);
  });
});

describe('another time', () => {
  it.each([['6 hours', 6 * H], ['six hours ago', 6 * H], ['half an hour ago', H / 2], ['a couple of hours', 2 * H], ['twenty four hours', 24 * H], ['the last day', 24 * H], ['day', 24 * H], ['90 minutes ago', 1.5 * H], ['3 days ago', 24 * H], ['hour', H]])('%s', (say, ms) => expect(longAgo(say, T0)).toBe(ms));
  it('knows the clock, and never goes ahead of now', () => {
    const now = new Date(2026, 11, 25, 16, 0).getTime();
    expect(longAgo('at 3 pm', now)).toBe(H);
    expect(longAgo('at 9:30 am', now)).toBe(6.5 * H);
    expect(longAgo('at 6 pm', now)).toBe(22 * H);
    expect(longAgo('this morning', now)).toBe(8 * H);
    expect(longAgo('at noon', now)).toBe(4 * H);
    expect(longAgo('to the last chat', now)).toBeUndefined();
    expect(longAgo('page 3', now)).toBeUndefined();
  });
  const plane = (id: string, lat: number): Mark => ({ id, layer: 'flights', name: id.toUpperCase(), lat, lon: 0, info: '', up: 10, fast: 800 });
  it('notes where planes were, not more often than needed, and for a day', () => {
    const p = new Past();
    for (let s = 0; s <= 120; s += 4) p.note('flights', [plane('f:a', s / 100)], T0 + s * 1000);
    expect(p.of(['flights'], 9)[0]!.points).toHaveLength(5);
    p.note('quakes', [{ ...plane('q', 1), layer: 'quakes' }], T0);
    expect(p.of(['quakes'], 9)).toEqual([]);
    p.note('flights', [plane('f:b', 1)], T0 + 24 * H + 60_000);
    expect(p.since('flights')).toBe(T0 + 84_000);
    p.note('flights', [plane('f:b', 1)], T0 + 50 * H);
    expect(p.since()).toBe(T0 + 50 * H);
  });
});

describe('by words', () => {
  let g: Globe;
  let s: GlobeState | undefined;
  let spoken: string[];
  beforeEach(() => {
    [asked, s, spoken] = [[], undefined, []];
    forget();
    const mine = async (u: string) => get(u);
    g = new Globe({ get: mine, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: (x) => (s = x), peek: () => undefined, tell: () => undefined, sky: () => '', earth: () => undefined, aloud: { say: (t) => void spoken.push(t), state: () => 'listening' }, weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined, now: () => T0 });
    g.seen = { on: true, middle: { lat: 10, lon: 20, km: 9000 } } as typeof g.seen;
  });
  it.each(['take me round Tokyo', 'show me around Tokyo', 'give me a tour of Tokyo', 'Jini, start a guided tour of Tokyo please', "let's do a tour through Tokyo"])('%s', async (say) => {
    expect(await g.quick(say)).toMatch(/^6 stops: Sensō-ji, /);
    expect(s!.tour).toMatchObject({ name: 'Tokyo', at: 0, held: false });
    expect(s!.focus!.km).toBeLessThan(5);
    expect(await g.quick('next')).toBe('Kaminarimon.');
    expect(s!.pins[0]!.name).toBe('Kaminarimon');
    expect(await g.quick('wait here')).toMatch(/wait/);
    expect(s!.tour!.held).toBe(true);
    expect(await g.quick('tell me more')).toMatch(/known to many/);
    expect(await g.quick('go on')).toBe('On we go.');
    expect(await g.quick('stop the tour')).toBe('The tour is over.');
    expect(s!.tour).toBeUndefined();
  });
  it('leaves other tours alone', async () => {
    for (const x of ['show me around the settings', 'give me a tour of the app', 'take me round the houses of parliament act 1911 text', 'next', 'go on', 'tell me more']) expect(await g.quick(x), x).toBeUndefined();
    expect(s?.tour).toBeUndefined();
  });
  it('goes back in time, says what it cannot show, and comes back', async () => {
    expect(await g.quick('replay the last day')).toMatch(/until now, in about 60 seconds/);
    expect([s!.time!.speed, s!.time!.at, s!.layers]).toEqual([1440, T0 - 24 * H, ['quakes']]);
    expect(await g.quick('pause')).toBe('It stands still.');
    expect(s!.time).toMatchObject({ speed: 0 });
    expect(s!.time!.at).toBeUndefined();
    expect(await g.quick('faster')).toBe('Faster.');
    expect(await g.quick('go back six hours')).toMatch(/^This is /);
    expect(s!.time!.at).toBe(T0 - 6 * H);
    expect(await g.quick('back to now')).toBe('Back to now.');
    expect(s!.time).toBeUndefined();
    await g.show(['flights']);
    expect(await g.quick('show me the world 3 hours ago')).toMatch(/not watched flights yet/);
    expect(await g.history()).toMatchObject({ quakes: [], tracks: [], to: T0 });
  });
  it('leaves other ways back alone', async () => {
    for (const x of ['go back to the last chat', 'play some music', 'pause', 'replay that song']) expect(await g.quick(x), x).toBeUndefined();
  });
});
