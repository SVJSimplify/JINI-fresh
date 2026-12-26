import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Globe } from '../src/globe.js';
import { fetchLayer, SOURCES } from '../src/globe-layers.js';
import { forgetPlanes, setFlightKey } from '../src/globe-planes.js';
import { AGAIN } from '../src/orchestrator.js';

const plane = (n: number, x = {}) => ({ hex: `80000${n}`, flight: `IGO${n}1`, lat: 17.4, lon: 78.5, alt_baro: 9000, gs: 300, track: 90, seen_pos: 1, ...x });
const res = (o: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(o) });
const hyd = { places: [{ name: 'Hyderabad', lat: 17.385, lon: 78.487 }], km: 160, most: 50 };
type Says = () => ReturnType<typeof res>;

describe('planes over a place', () => {
  let says: Record<string, Says>;
  let asked: Record<string, number>;
  let heads: Record<string, string>[];
  const get = async (url: string, init?: { headers?: Record<string, string> }) => {
    const h = new URL(url).hostname;
    asked[h] = (asked[h] ?? 0) + 1;
    heads.push(init?.headers ?? {});
    return says[h]!();
  };
  const over = async () => {
    const p = fetchLayer('flights', get as never, hyd, { sky: () => '', ships: () => undefined } as never);
    await vi.advanceTimersByTimeAsync(4900);
    return p;
  };
  const none: Says = () => res({ ac: [] });
  const three: Says = () => res({ ac: [plane(1), plane(2), plane(3)] });
  const [LIVE, FI, LOL, SKY] = ['api.airplanes.live', 'opendata.adsb.fi', 'api.adsb.lol', 'opensky-network.org'];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-26T09:00:00Z'));
    forgetPlanes();
    [asked, heads] = [{}, []];
    says = { [LIVE]: none, [FI]: none, [LOL]: three, [SKY]: () => res({ time: Date.now() / 1000, states: [] }) };
  });
  afterEach(() => vi.useRealTimers());

  it('where only the measured network hears: three hours of looking, never an empty sky, and questions to spare', async () => {
    for (let i = 0; i < 3 * 720; i++) expect((await over()).items, `after ${i * 5} s`).toHaveLength(3);
    expect(asked[LOL]).toBeLessThan(420);
    expect(asked[LOL]).toBeGreaterThan(150);
  });
  it('where the open ones hear as well, the measured one is left alone', async () => {
    says[LIVE] = three;
    for (let i = 0; i < 720; i++) expect((await over()).items).toHaveLength(3);
    expect(asked[LOL]).toBeLessThan(10);
    expect(asked[LIVE]).toBeGreaterThan(600);
  });
  it('one slow answer empties no sky, and planes fly on while it lasts', async () => {
    await over();
    says[LOL] = () => res({}, 503);
    for (let i = 0; i < 20; i++) expect((await over()).items).toHaveLength(3);
  });
  it('says that the day is used up, asks OpenSky, and does not say that no plane is there', async () => {
    says[LOL] = () => res({}, 429);
    expect((await over()).note).toMatch(/enough questions from your connection for today.*free key/);
    for (let i = 0; i < 100; i++) await over();
    expect(asked[LOL]).toBe(1);
    says[SKY] = () => res({ time: Date.now() / 1000, states: [['800abc', 'AXB99   ', 'India', Date.now() / 1000 - 3, 0, 78.4, 17.3, 3048, false, 154.3, 90, -2, null, 3100, null, false, 0]] });
    for (let i = 0; i < 12; i++) await over();
    const m = (await over()).items[0]!;
    expect([m.name, Math.round(m.up! * 1000), m.fast]).toEqual(['AXB99', 3048, 560]);
  });
  it('puts what they hear together: each plane once, at its newest place', async () => {
    says[LIVE] = () => res({ ac: [plane(1, { lat: 17.5, seen_pos: 0.2, t: undefined }), plane(4)] });
    says[LOL] = () => res({ ac: [plane(1, { t: 'A320' }), plane(2)] });
    const l = await over();
    expect(l.items.map((m) => m.name).sort()).toEqual(['IGO11', 'IGO21', 'IGO41']);
    expect(l.items.find((m) => m.name === 'IGO11')).toMatchObject({ lat: 17.5, info: expect.stringContaining('A320') });
  });
  it('sends the key only to the one it is for', async () => {
    setFlightKey('secret');
    await over();
    expect(heads.filter((h) => h['x-api-key'])).toHaveLength(1);
    expect(asked[LOL]).toBe(1);
  });
  it('believes that nobody is there when the one who would know says so', async () => {
    says[LOL] = none;
    expect((await over()).note).toMatch(/No plane is heard/);
  });
});

it('knows its sources and names no other', async () => {
  const g = new Globe({ get: async () => res({}), kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined, peek: () => undefined, tell: () => undefined, sky: () => '', earth: () => undefined, weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined } as never);
  for (const q of ['where do you get the flights from?', 'what are the sources for flights', 'where does the flight data come from', "what's your source for the planes"]) expect(await g.quick(q), q).toMatch(/airplanes\.live, adsb\.fi, adsb\.lol and OpenSky/);
  for (const q of ['where are you from', 'where do you get your sense of humour from', 'what is the source of the Nile']) expect(await g.quick(q), q).toBeUndefined();
  expect(SOURCES.flights).toMatch(/adsbdb/);
});
it('hears that somebody wants it once more, and nothing else', () => {
  for (const q of ['ठीक है। uh, can you like, can you like actually tell that again?', 'say that again', 'Sorry, what did you say?', 'repeat that please', "I didn't catch that, say it again", 'come again?']) expect(AGAIN.test(q), q).toBe(true);
  for (const q of ['say hello to Priya again', 'open it again', 'tell me about Tokyo again', 'repeat the song', 'what', 'play that again', 'ok']) expect(AGAIN.test(q), q).toBe(false);
});
