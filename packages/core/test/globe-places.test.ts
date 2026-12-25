import { beforeEach, describe, expect, it } from 'vitest';
import { around, degrees, findPlace, fold } from '../src/globe-places.js';
import { Globe, mendGlobe, type GlobeState } from '../src/globe.js';

type P = Record<string, unknown>;
const f = (lat: number, lon: number, properties: P) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
const ALL = {
  'airport hyderabad': [f(17.439, 78.505, { name: 'Airport Liner', osm_key: 'highway', osm_value: 'residential', type: 'street', city: 'Hyderabad', country: 'India' })],
  'hyderabad railway station': [f(25.38, 68.37, { name: 'Hyderabad Railway Station', osm_key: 'landuse', osm_value: 'industrial', type: 'other', state: 'Sindh', country: 'Pakistan' })],
  'charminar hyderabad old city': [f(17.9047, 77.5307, { name: 'Hyderabad Road', osm_key: 'highway', osm_value: 'residential', type: 'street', district: 'Old City', city: 'Bidar', state: 'Karnataka', country: 'India' })],
  'golkonda grand bazaar': [f(17.4, 78.4, { name: 'Grand Bazaar', osm_key: 'shop', osm_value: 'mall', type: 'house', district: 'Golkonda', city: 'Hyderabad', country: 'India' })],
  hyderabad: [f(17.385, 78.4867, { name: 'Hyderabad', osm_key: 'place', osm_value: 'city', type: 'city', state: 'Telangana', country: 'India' })],
  charminar: [f(17.36158, 78.47466, { name: 'Charminar', osm_key: 'historic', osm_value: 'monument', type: 'house', district: 'Ghansi Bazaar', city: 'Hyderabad', state: 'Telangana', country: 'India', extent: [78.4745, 17.3617, 78.4748, 17.3614] }), f(25.6, 85.1, { name: 'Charminar Restaurant', osm_key: 'amenity', osm_value: 'restaurant', type: 'house', city: 'Patna', country: 'India' })],
  paris: [f(47.5, 19.04, { name: 'Paris Texas', osm_key: 'amenity', osm_value: 'pub', type: 'house', city: 'Budapest', country: 'Hungary', countrycode: 'HU' }), f(45.76, 4.83, { name: 'Paris', osm_key: 'amenity', osm_value: 'cafe', type: 'house', city: 'Lyon', country: 'France', countrycode: 'FR' }), f(48.8566, 2.3522, { name: 'Paris', osm_key: 'place', osm_value: 'city', type: 'city', country: 'France', countrycode: 'FR', extent: [2.22, 48.9, 2.47, 48.81] }), f(33.66, -95.55, { name: 'Paris', osm_key: 'place', osm_value: 'town', type: 'city', state: 'Texas', country: 'United States', countrycode: 'US', extent: [-95.63, 33.74, -95.43, 33.61] })],
  hue: [f(30.5, -97.5, { name: 'Hutto', osm_key: 'place', osm_value: 'city', type: 'city', state: 'Texas', country: 'United States' }), f(10.77, 106.7, { name: 'Nguyen Hue Road', osm_key: 'highway', osm_value: 'pedestrian', type: 'street', city: 'Ho Chi Minh City', country: 'Vietnam' }), f(16.46, 107.59, { name: 'Huế', osm_key: 'place', osm_value: 'city', type: 'city', country: 'Vietnam' })],
  tokyometropolis: [f(35.68, 139.69, { name: 'Tokyo Metropolis', osm_key: 'boundary', osm_value: 'administrative', type: 'state', country: 'Japan', extent: [136, 35.9, 153.99, 20.4] })],
  'the calendar': [f(51, 0, { name: 'The Calendar', osm_key: 'amenity', osm_value: 'pub', type: 'house', city: 'Kent', country: 'United Kingdom' })],
  'eiffel tower': [f(48.8582, 2.2945, { name: 'Eiffel Tower', osm_key: 'man_made', osm_value: 'tower', type: 'house', city: 'Paris', country: 'France', countrycode: 'FR' })],
  'ganges': [f(25.3, 83, { name: 'Ganges', osm_key: 'waterway', osm_value: 'river', type: 'other', country: 'India', extent: [78, 31, 91, 22] })]
} as Record<string, ReturnType<typeof f>[]>;
const NEAR_HYD = [f(17.45, 78.47, { name: 'Begumpet Airport', osm_key: 'aeroway', osm_value: 'aerodrome', type: 'house', country: 'India' }), f(17.24, 78.43, { name: 'Rajiv Gandhi International Airport', osm_key: 'aeroway', osm_value: 'aerodrome', type: 'house', country: 'India' })];
let asked: URL[] = [];
let deaf = false;
const get = async (url: string) => {
  const u = new URL(url);
  asked.push(u);
  let body: unknown = {};
  if (u.hostname === 'photon.komoot.io') {
    if (deaf) return { ok: false, status: 503, text: async () => '' };
    const q = fold(u.searchParams.get('q') ?? '');
    if (u.pathname === '/reverse' && u.searchParams.get('osm_tag') === 'railway:station') body = { features: u.searchParams.get('lat')!.startsWith('17.3') ? [f(17.43, 78.5, { name: 'Secunderabad Junction', osm_key: 'railway', osm_value: 'station', type: 'house', city: 'Hyderabad', country: 'India' }), f(17.392, 78.467, { name: 'Hyderabad Deccan', osm_key: 'railway', osm_value: 'station', type: 'house', city: 'Hyderabad', country: 'India' })] : [] };
    else if (u.pathname === '/api/' && (u.searchParams.get('osm_tag') === 'aeroway:aerodrome' || /airport$/.test(q))) body = { features: q !== 'hyderabad airport' ? NEAR_HYD : [f(25.32, 68.37, { name: 'Hyderabad Airport', osm_key: 'aeroway', osm_value: 'aerodrome', type: 'house', state: 'Sindh', country: 'Pakistan' })] };
    else if (u.pathname === '/reverse') body = { features: u.searchParams.get('osm_tag') ? [f(17.365, 78.475, { name: 'Nimrah Cafe', osm_key: 'amenity', osm_value: 'cafe', type: 'house', city: 'Hyderabad' }), f(17.362, 78.4749, { name: 'Shadab', osm_key: 'amenity', osm_value: 'cafe', type: 'house', city: 'Hyderabad' }), f(17.3, 78.3, { osm_key: 'amenity', osm_value: 'cafe', type: 'house' }), f(18.9, 78.3, { name: 'Far off', osm_key: 'amenity', osm_value: 'cafe', type: 'house' })] : ALL.charminar!.slice(0, 1) };
    else body = { features: Object.entries(ALL).find(([k]) => q.replace(/^the /, '').startsWith(fold(k).replace(/^the /, '')))?.[1] ?? [] };
  } else if (u.hostname === 'geocoding-api.open-meteo.com') body = u.searchParams.get('name') === 'Solapur' ? { results: [{ name: 'Solapur', latitude: 17.67, longitude: 75.9, country: 'India', admin1: 'Maharashtra', timezone: 'Asia/Kolkata' }] } : {};
  else if (u.hostname === 'router.project-osrm.org') body = { routes: [{ duration: 1500, distance: 12_400, geometry: { coordinates: [[78.47, 17.36], [78.45, 17.38], [78.43, 17.41]] } }] };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};
beforeEach(() => ((asked = []), (deaf = false)));

describe('finding a place', () => {
  it('a landmark, close enough to see it', async () => {
    const h = (await findPlace(get, 'the Charminar in Hyderabad'))!;
    expect(h).toMatchObject({ name: 'Charminar', label: 'Charminar, Ghansi Bazaar, Hyderabad, Telangana, India', what: 'monument', lat: 17.36158, sure: true, small: false, tz: 'Asia/Kolkata', km: 1.1 });
    expect(asked[0]!.searchParams.get('q')).toBe('Charminar, Hyderabad');
    expect(asked[0]!.searchParams.get('lang')).toBe('en');
  });
  it('the city and not a pub of that name', async () => {
    expect(await findPlace(get, 'Paris, France')).toMatchObject({ lat: 48.8566, what: 'town' });
    expect(await findPlace(get, 'Paris, Texas')).toMatchObject({ lat: 33.66, label: 'Paris, Texas, United States' });
    expect((await findPlace(get, 'Paris, France'))!.others).toContain('Paris, Texas, United States');
  });
  it('is not led astray by more words than the map knows', async () => {
    expect(await findPlace(get, 'charminar hyderabad old city')).toMatchObject({ name: 'Charminar', lat: 17.36158, sure: true });
    asked = [];
    expect(await findPlace(get, 'golkonda grand bazaar')).toMatchObject({ name: 'Grand Bazaar' });
    expect(asked).toHaveLength(1);
  });
  it('the station of a town, by whatever name', async () => {
    const by = { lat: 17.385, lon: 78.4867 };
    expect(await findPlace(get, 'Hyderabad railway station', by)).toMatchObject({ name: 'Hyderabad Deccan', what: 'station', sure: true });
    expect(await findPlace(get, 'Hyderabad airport', by)).toMatchObject({ name: 'Rajiv Gandhi International Airport', sure: true });
    // The free service stops answering when asked for everything in a wide circle.
    expect(asked.every((u) => Number(u.searchParams.get('radius') ?? 0) <= 10)).toBe(true);
    expect((await around(get, 'airport', by)).map((h) => h.name)).toEqual(['Begumpet Airport', 'Rajiv Gandhi International Airport']);
    expect(await findPlace(get, 'airport in Hyderabad', by)).toMatchObject({ name: 'Rajiv Gandhi International Airport' });
    expect(await findPlace(get, 'the railway station in Hyderabad', by)).toMatchObject({ name: 'Hyderabad Deccan' });
    expect(await findPlace(get, 'Hyderabad railway station', { lat: 25.4, lon: 68.3 })).toMatchObject({ lat: 25.38 });
  });
  it('the exact name before a closer one that is only similar', async () => {
    expect(await findPlace(get, 'Hue', { lat: 30.2, lon: -97.7 })).toMatchObject({ name: 'Huế', country: 'Vietnam' });
    expect(asked[0]!.searchParams.get('lat')).toBe('30.200');
  });
  it('is not fooled by islands far out in the sea, nor by the length of a river', async () => {
    expect((await findPlace(get, 'Tokyometropolis'))!.km).toBe(40);
    expect((await findPlace(get, 'Ganges'))!.km).toBe(60);
  });
  it('reads degrees', () => {
    expect(degrees('17.3616, 78.4747')).toEqual({ lat: 17.3616, lon: 78.4747 });
    expect(degrees('33.9 S 151.2 E')).toEqual({ lat: -33.9, lon: 151.2 });
    expect(degrees('10 20')).toBeUndefined();
    expect(degrees('route 66, 5')).toBeUndefined();
    expect(degrees('95.1, 10.2')).toBeUndefined();
  });
  it('what is around, the nearest first, only what has a name and is near', async () => {
    const l = await around(get, 'coffee shops', { lat: 17.3616, lon: 78.4747 });
    expect(l.map((x) => x.name)).toEqual(['Shadab', 'Nimrah Cafe']);
    expect(asked[0]!.searchParams.get('osm_tag')).toBe('amenity:cafe');
  });
});

describe('the globe and places', () => {
  let g: Globe;
  let states: GlobeState[];
  const kept = new Map<string, unknown>();
  beforeEach(() => {
    states = [];
    kept.clear();
    g = new Globe({ get, kept: { get: <T,>(k: string) => kept.get(k) as T, set: (k, v) => void kept.set(k, v) }, isOpen: () => true, changed: (s) => states.push(s), peek: () => undefined, tell: () => undefined, earth: () => undefined, sky: () => '', weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined });
  });
  const tool = (raw: object) => {
    const t = g.tools().find((x) => x.name === 'globe')!;
    const p = t.args.safeParse(t.mend!(raw));
    if (!p.success) throw new Error(p.error.message);
    return t.run(p.data as never, { signal: AbortSignal.timeout(9000), actor: 'jini', origin: 'user' } as never) as Promise<{ status: string; say?: string; reason?: string }>;
  };

  it('puts a needle where it is, and tells the model exactly where that is', async () => {
    const r = await tool({ do: 'find', places: ['Charminar, Hyderabad'] });
    expect(r.say).toContain('Charminar, Ghansi Bazaar, Hyderabad, Telangana, India: monument, at 17.3616, 78.4747');
    expect(g.state).toMatchObject({ pins: [{ name: 'Charminar', layer: 'pin' }], focus: { lat: 17.36158, km: 1.1 } });
    expect(g.state.at).toBe(1);
  });
  it('several at once fit the view, also when they are close together', async () => {
    await tool({ do: 'find', places: ['Charminar', 'Paris, France'] });
    expect(g.state.pins).toHaveLength(2);
    expect(g.state.focus!.km).toBeGreaterThan(9000);
    await tool({ do: 'near', what: 'coffee', places: ['Charminar'] });
    expect(g.state.pins.map((p) => p.name)).toEqual(['Shadab', 'Nimrah Cafe']);
    expect(g.state.focus!.km).toBeLessThan(2);
  });
  it.each([
    [{ do: 'fly', place: 'Charminar' }], [{ do: 'zoom', location: 'Charminar' }], [{ action: 'pinpoint', query: 'Charminar' }], [{ do: 'show', places: ['Charminar'] }], [{ do: 'find', what: 'Charminar' }], [{ places: 'Charminar', zoom: 15 }], [{ do: 'go', places: [{ name: 'Charminar' }] }]
  ])('understands %j', async (raw) => expect((await tool(raw)).say).toContain('Charminar'));
  it('and the ways to ask for a way', async () => {
    expect((await tool({ do: 'directions', from: 'Charminar', to: 'Hyderabad' })).say).toBe('From Charminar to Hyderabad it is 12 kilometres by car, about 25 minutes on empty roads.');
    expect(g.state.way).toMatchObject({ car: true, path: [[17.36, 78.47], [17.38, 78.45], [17.41, 78.43]] });
    expect((await tool({ do: 'distance', places: ['Hyderabad', 'Berlin'] })).say).toMatch(/^From Hyderabad to Berlin it is 6,\d\d\d kilometres in a straight line\.$/);
    expect(mendGlobe({ do: 'show', layer: 'flights', city: 'Berlin' })).toEqual({ do: 'show', layers: ['flights'], places: ['Berlin'] });
  });
  it('says so when a name is not what was asked for, and when there is none', async () => {
    expect((await tool({ do: 'find', places: ['Hue Mountain Lodge'] })).say).toContain('CAREFUL');
    expect((await tool({ do: 'find', places: ['Xyzzy'] })).reason).toContain('Neither map service knows Xyzzy');
  });
  it('still knows towns when the first service is down', async () => {
    deaf = true;
    expect(await g.quick('show me Solapur on the map')).toBe('Solapur, Maharashtra, India.');
    await expect(g.find(['Golconda Fort'])).rejects.toThrow('does not answer right now');
    deaf = false;
    expect((await g.find(['Charminar'])).hits[0]).toMatchObject({ name: 'Charminar' });
  });
  it('by voice', async () => {
    expect(await g.quick('where is Charminar on the map?')).toContain('Hyderabad, Telangana');
    expect(await g.quick('pinpoint the Eiffel Tower in Paris')).toBe('Eiffel Tower, Paris, France.');
    // Not on the globe: this may be about anything, so the model decides.
    expect(await g.quick('show me Charminar')).toBeUndefined();
    expect(await g.quick('route from Charminar to Hyderabad')).toContain('12 kilometres by car');
    g.look({ on: true, middle: { lat: 17.4, lon: 78.5, km: 30 } });
    expect(await g.quick('show me Charminar')).toContain('Charminar');
    expect(await g.quick('17.3616, 78.4747')).toContain('Charminar');
    expect(await g.quick('take me to Paris, France')).toContain('Paris');
    expect(await g.quick('find coffee shops near Charminar')).toMatch(/^2 near Charminar: Shadab, \d+ metres; Nimrah Cafe, \d+ metres\.$/);
    for (const s of ['show me the calendar', 'show me my files', 'find that email', 'show me how it works', 'go to sleep']) expect([s, await g.quick(s)]).toEqual([s, undefined]);
  });
  it('what stands under the finger, when one is close enough to mean it', async () => {
    const at = { id: 'land:India', layer: 'land' as const, name: 'India', lat: 17.36, lon: 78.47, info: 'India.' };
    g.look({ on: true, at, middle: { lat: 17.36, lon: 78.47, km: 2 } });
    expect(await g.quick("what's this?")).toContain('Charminar, Ghansi Bazaar');
    g.look({ on: true, at, middle: { lat: 17.36, lon: 78.47, km: 5000 } });
    expect(await g.quick("what's this?")).toBe('India.');
    expect(g.page()).toContain('The middle of the view is at 17.360, 78.470, in Hyderabad');
  });
});
