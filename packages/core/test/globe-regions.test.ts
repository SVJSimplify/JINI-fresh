import { citiesFor } from '../src/globe-cities.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { forget } from '../src/globe-layers.js';
import { regionOf } from '../src/globe-regions.js';
import { Globe, type GlobeState } from '../src/globe.js';

const P: Record<string, [string, number, number, string]> = { BER: ['Berlin', 52.4, 13.5, 'Germany'], LHR: ['London', 51.5, -0.5, 'United Kingdom'], HND: ['Tokyo', 35.6, 139.8, 'Japan'], HYD: ['Hyderabad', 17.2, 78.4, 'India'], DXB: ['Dubai', 25.3, 55.4, 'United Arab Emirates'], JFK: ['New York', 40.6, -73.8, 'United States'], CDG: ['Paris', 49, 2.5, 'France'] };
const FLY: [string, number, number, string, string][] = [['BAW1', 52.4, 13.2, 'BER', 'LHR'], ['DLH2', 52.6, 13.4, 'BER', 'DXB'], ['XXX9', 52.5, 13.1, '', ''], ['JAL3', 35.6, 139.8, 'HND', 'CDG'], ['ANA4', 35.7, 139.7, 'HND', 'JFK'], ['UAE5', 17.4, 78.5, 'DXB', 'HYD'], ['IGO6', 17.3, 78.4, 'HYD', 'DXB']];
const port = (c: string) => ((p) => ({ iata_code: c, municipality: p[0], name: p[0], latitude: p[1], longitude: p[2], country_name: p[3] }))(P[c]!);
const get = async (url: string) => {
  const u = new URL(url);
  let b: unknown = {};
  const at = /lat\/([-\d.]+)\/lon\/([-\d.]+)/.exec(u.pathname);
  if (at) b = { ac: FLY.filter((f) => Math.hypot(f[1] - +at[1]!, f[2] - +at[2]!) < 2).map(([flight, lat, lon]) => ({ hex: flight.toLowerCase(), flight, lat, lon, alt_baro: 30000, gs: 450, track: 90, t: 'A320', r: 'X' })) };
  else if (u.hostname === 'api.adsbdb.com') ((f) => (b = f?.[3] ? { response: { flightroute: { callsign: f[0], callsign_icao: f[0], airline: { name: 'Air' }, origin: port(f[3]), destination: port(f[4]) } } } : { response: 'unknown callsign' }))(FLY.find((f) => url.includes(f[0])));
  return { ok: true, status: 200, text: async () => JSON.stringify(b) };
};

describe('parts of the world', () => {
  it.each([['Europe', 'France', true], ['the middle east', 'Qatar', true], ['Asia', 'India', true], ['asia', 'Egypt', false], ['south-east asia', 'Singapore', true], ['the Americas', 'Brazil', true], ['European countries', 'Germany', true], ['the gulf', 'United Arab Emirates', true], ['Europe', 'India', false]])('%s has %s: %s', (r, c, yes) => expect(regionOf(r)!.has(c)).toBe(yes));
  it('takes a country or a city for what it is', () => expect(['America', 'India', 'the UK', 'Delhi', 'europa street'].map((x) => regionOf(x))).toEqual([undefined, undefined, undefined, undefined, undefined]));
});

describe('which flights go where', () => {
  let g: Globe;
  let s: GlobeState;
  beforeEach(async () => {
    forget();
    g = new Globe({ get, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: (x) => (s = x), peek: () => undefined, tell: () => undefined, sky: () => '', earth: () => undefined, weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined });
    g.seen = { on: true } as typeof g.seen;
    await g.quick('show me flights over Berlin, Tokyo and Hyderabad');
    expect(s.places).toHaveLength(3);
  });
  it.each(['which ones are going towards Europe?', 'which of these are flying to Europe', 'what flights are headed to Europe', 'how many of them are going to Europe', 'which flights go to Europe'])('%s', async (q) => {
    const a = (await g.quick(q))!;
    expect(a).toMatch(/^Flights to Europe\. Over Berlin, 1 of 2: BAW1 to London/);
    expect(a).toContain('1 with no published route');
    expect(a).toMatch(/Over Tokyo, 1 of 2: JAL3 to Paris/);
    expect(a).toContain('Over Hyderabad, none of 2.');
  });
  it('knows countries by what people call them, and the way back', async () => {
    expect(await g.quick('which flights over Tokyo are going to the US')).toMatch(/^Flights to US\. Over Tokyo, 1 of 2: ANA4 to New York/);
    expect(await g.quick('which ones are coming from the Middle East')).toMatch(/Over Hyderabad, 1 of 2: UAE5 from Dubai/);
  });
  it('tells a language model the same', async () => {
    const a = await g.ask(['flights'], ['Berlin'], 'going to Europe');
    expect(a).toMatch(/1 of 3 flights fit "going to Europe"/);
    expect(a).toContain('Of 1 more nobody publishes');
  });
  it('needs no verb while the globe is open', async () => {
    expect(await g.quick('flights over Berlin')).toMatch(/plane|flight/i);
    expect(s.places.map((p) => p.name)).toEqual(['Berlin']);
    for (const q of ['dinner in Berlin', 'something about Tokyo', 'meeting at Berlin']) expect(await g.quick(q), q).toBeUndefined();
  });
  it('leaves other questions alone', async () => {
    for (const q of ['which files are going to the backup', 'what is the way to Goa like', 'tell me something for dinner', 'which message is from Priya']) expect(await g.quick(q), q).toBeUndefined();
  });
});

describe('a part of the world is looked at through its cities', () => {
  it.each([['Europe', /London.*Istanbul/], ['the middle east', /Dubai|Istanbul|Tehran|Riyadh/], ['India', /Delhi.*Mumbai|Mumbai.*Delhi/], ['the USA', /New York/]])('%s', (n, has) => {
    const c = citiesFor(n);
    expect(c.length).toBeGreaterThan(1);
    expect(c.length).toBeLessThan(7);
    expect(c.join(' ')).toMatch(has);
  });
  it('but a city or a small thing is only itself', () => {
    for (const n of ['Hyderabad', 'Charminar', 'Singapore', 'Georgia Tech', 'here']) expect(citiesFor(n)).toEqual([]);
    expect(citiesFor('India', false)).toEqual([]);
  });
});
