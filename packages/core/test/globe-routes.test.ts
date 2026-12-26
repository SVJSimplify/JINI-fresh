import { beforeEach, describe, expect, it } from 'vitest';
import { forget } from '../src/globe-layers.js';
import { Globe } from '../src/globe.js';

const P: Record<string, [string, number, number, string]> = { IST: ['Istanbul', 41.3, 28.7, 'Turkey'], DXB: ['Dubai', 25.3, 55.4, 'United Arab Emirates'], HYD: ['Hyderabad', 17.2, 78.4, 'India'], DEL: ['Delhi', 28.6, 77.1, 'India'] };
const port = (c: string) => ((p) => ({ iata_code: c, municipality: p[0], name: p[0], latitude: p[1], longitude: p[2], country_name: p[3] }))(P[c]!);
const FLY: Record<string, [string, string] | undefined> = { THY760: ['IST', 'DXB'], IGO162: ['HYD', 'DEL'], XYZ9: undefined };
const get = async (url: string) => {
  const u = new URL(url);
  const call = u.pathname.split('/').at(-1)!;
  const list = Object.keys(FLY).map((flight, i) => ({ hex: `a${i}`, flight, lat: 25.4 + i / 10, lon: 55, alt_baro: 30000, gs: 450, track: 90 }));
  let b: unknown = {};
  if (/callsign/.test(u.pathname) && u.hostname !== 'api.adsbdb.com') b = { ac: list.filter((p) => p.flight === call) };
  else if (/\/lat\//.test(u.pathname)) b = { ac: list };
  else if (u.hostname === 'api.adsbdb.com') b = FLY[call] ? { response: { flightroute: { callsign: call, callsign_icao: call, airline: { name: call === 'THY760' ? 'Turkish Airlines' : 'IndiGo' }, origin: port(FLY[call]![0]), destination: port(FLY[call]![1]) } } } : { response: 'unknown callsign' };
  return { ok: true, status: 200, text: async () => JSON.stringify(b) };
};

describe('Jini knows what the card of a plane says', () => {
  let g: Globe;
  beforeEach(async () => {
    forget();
    g = new Globe({ get, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined, peek: () => undefined, tell: () => undefined, sky: () => '', earth: () => undefined, weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined } as never);
    g.look({ on: true, middle: { lat: 25.3, lon: 55.3, km: 300 } });
    await g.quick('show me flights over Dubai');
    await g.data('flights');
  });
  const point = async (name: string) => g.look({ on: true, at: (await g.data('flights')).items.find((m) => m.name === name), middle: { lat: 25.3, lon: 55.3, km: 300 } });

  it.each(['where is this one going?', 'where is it headed', "what's the route of this flight", 'tell me where this plane is going', 'where is this flight from and to', 'where is that plane coming from', 'can you read where it is going'])('%s', async (q) => {
    await point('THY760');
    expect(await g.quick(q)).toMatch(/^Turkish Airlines THY760 is flying from Istanbul to Dubai/);
  });
  it('also a while after the finger has left it', async () => {
    await point('THY760');
    g.look({ on: true, middle: { lat: 25.3, lon: 55.3, km: 300 } });
    expect(await g.quick('where is it going')).toMatch(/Istanbul to Dubai/);
  });
  it('says so when a plane keeps its route to itself', async () => {
    await point('XYZ9');
    expect(await g.quick('where is this one going')).toMatch(/XYZ9 does not publish its route/);
  });
  it('by its number, all of them, and by both ends', async () => {
    expect(await g.quick('where is IGO162 going?')).toMatch(/Hyderabad.*Delhi/);
    expect(await g.quick('where are these flights going?')).toMatch(/THY760 from Istanbul to Dubai.*IGO162 from Hyderabad to Delhi|IGO162 from Hyderabad to Delhi.*THY760 from Istanbul to Dubai/);
    expect(await g.quick('any flights from Istanbul to Dubai?')).toMatch(/^One from Istanbul to Dubai: THY760/);
    expect(await g.quick('flights from Delhi to Istanbul')).toMatch(/^None of the 2/);
  });
  it('and leaves other questions alone', async () => {
    for (const q of ['where are you going', 'where is my phone', 'what is going on', 'where is this meeting', 'translate this from English to Hindi']) expect(await g.quick(q), q).toBeUndefined();
  });
});
