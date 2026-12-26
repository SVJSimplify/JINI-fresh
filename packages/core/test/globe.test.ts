import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CITIES, cityOf } from '../src/globe-cities.js';
import { apart, forget, type Mark } from '../src/globe-layers.js';
import { passes, satOf, sunHeight, under, type Orbit } from '../src/globe-sky.js';
import { Globe, mendGlobe, type GlobeState } from '../src/globe.js';
import { Jini } from '../src/orchestrator.js';

const ISS: Orbit = { OBJECT_NAME: 'ISS (ZARYA)', OBJECT_ID: '1998-067A', EPOCH: '2026-12-24T17:39:05.014944', MEAN_MOTION: 15.49982212, ECCENTRICITY: 0.00066492, INCLINATION: 51.6325, RA_OF_ASC_NODE: 76.9731, ARG_OF_PERICENTER: 163.5751, MEAN_ANOMALY: 196.5455, EPHEMERIS_TYPE: 0, CLASSIFICATION_TYPE: 'U', NORAD_CAT_ID: 25544, ELEMENT_SET_NO: 999, REV_AT_EPOCH: 60129, BSTAR: 0.00012130604, MEAN_MOTION_DOT: 0.00006471, MEAN_MOTION_DDOT: 0 };
const T0 = Date.parse('2026-12-25T12:00:00Z');
const plane = (hex: string, flight: string, lat: number, lon: number, x = {}) => ({ hex, flight, r: 'VT-ABC', t: 'A320', alt_baro: 34000, gs: 450, track: 90, baro_rate: 0, lat, lon, ...x });
const port = (name: string, code: string, latitude: number, longitude: number, country_name: string) => ({ iata_code: code, latitude, longitude, municipality: name, name: `${name} Airport`, country_name });

let asked: string[] = [];
let air: Record<string, ReturnType<typeof plane>[]> = {};
let quakes: { id: string; mag: number; at: number; lat: number; lon: number }[] = [];
let aqi = 60;
const get = async (url: string) => {
  asked.push(url);
  const u = new URL(url);
  let body: unknown = {};
  if (u.pathname.startsWith('/v2/lat/')) {
    const [, lat, lon] = /lat\/([-\d.]+)\/lon\/([-\d.]+)/.exec(u.pathname)!;
    body = { ac: Object.values(air).flat().filter((p) => apart({ lat: p.lat, lon: p.lon }, { lat: +lat!, lon: +lon! }) < 300) };
  } else if (u.pathname.startsWith('/v2/callsign/')) body = { ac: air[u.pathname.split('/').at(-1)!] ?? [] };
  else if (u.hostname === 'api.adsbdb.com') body = /IGO123/.test(url) ? { response: { flightroute: { callsign: '6E123', callsign_icao: 'IGO123', airline: { name: 'IndiGo' }, origin: port('Hyderabad', 'HYD', 17.24, 78.43, 'India'), destination: port('Delhi', 'DEL', 28.57, 77.1, 'India') } } } : /AIC?302/.test(url) ? { response: { flightroute: { callsign: 'AI302', callsign_icao: 'AIC302', airline: { name: 'Air India' }, origin: port('New Delhi', 'DEL', 28.57, 77.1, 'India'), destination: port('Sydney', 'SYD', -33.95, 151.18, 'Australia') } } } : { response: 'unknown callsign' };
  else if (u.hostname === 'celestrak.org') body = [ISS];
  else if (u.hostname === 'earthquake.usgs.gov') body = { features: quakes.map((q) => ({ id: q.id, properties: { mag: q.mag, place: '10 km S of Somewhere', time: q.at, url: 'https://x', tsunami: 0 }, geometry: { coordinates: [q.lon, q.lat, 10] } })) };
  else if (u.hostname === 'eonet.gsfc.nasa.gov') body = { events: [{ id: 'S1', title: 'Cyclone Test', link: 'x', categories: [{ id: 'severeStorms' }], geometry: [{ magnitudeValue: 80, magnitudeUnit: 'kts', date: '2026-12-25T06:00:00Z', type: 'Point', coordinates: [82, 15] }] }, { id: 'F1', title: 'Fire', link: 'x', categories: [{ id: 'wildfires' }], geometry: [{ date: '2026-12-24T06:00:00Z', type: 'Point', coordinates: [-120, 40] }] }] };
  else if (u.hostname === 'air-quality-api.open-meteo.com') body = u.searchParams.get('latitude')!.split(',').map(() => ({ current: { us_aqi: aqi, pm2_5: 12 } }));
  else if (u.hostname === 'geocoding-api.open-meteo.com') body = u.searchParams.get('name') === 'Goa' ? { results: [{ name: 'Goa', latitude: 15.3, longitude: 74, country: 'India', timezone: 'Asia/Kolkata' }] } : {};
  else if (u.hostname === 'router.project-osrm.org') body = { routes: [{ duration: 1800 }] };
  else if (u.hostname === 'll.thespacedevs.com') body = { results: [] };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};

describe('satellites', () => {
  const s = satOf(ISS);
  it('the ISS is where it should be: up there, and between its two circles', () => {
    for (let i = 0; i < 40; i++) {
      const u = under(s, new Date(T0 + i * 400_000))!;
      expect(u.km).toBeGreaterThan(395);
      expect(u.km).toBeLessThan(440);
      expect(Math.abs(u.lat)).toBeLessThan(52);
      expect(u.kmh).toBeGreaterThan(27000);
    }
  });
  it('passes over Hyderabad, checked against Skyfield', () => {
    // Skyfield 1.53, same orbit: rise and set above 10 degrees, and the highest point.
    const want: [number, number, number][] = [[1798223264104, 1798223654374, 47.5], [1798258769765, 1798259158246, 54.6], [1798306758592, 1798307158776, 68.2], [1798342268489, 1798342659372, 57.7]];
    const got = passes(s, 'ISS', { lat: 17.385, lon: 78.4867 }, T0, 48);
    expect(got).toHaveLength(want.length);
    for (const p of got) expect(p.set - p.rise).toBeLessThan(8 * 60_000);
    for (const [i, w] of want.entries()) expect([Math.abs(got[i]!.rise - w[0]) < 40_000, Math.abs(got[i]!.high - w[2]) < 1.6]).toEqual([true, true]);
  });
  it('knows day from night', () => {
    const at = new Date('2026-12-25T06:30:00Z');
    expect(sunHeight(17.4, 78.5, at)).toBeGreaterThan(40);
    expect(sunHeight(40.7, -74, at)).toBeLessThan(-40);
  });
});

describe('the globe', () => {
  let g: Globe;
  let kept: Map<string, unknown>;
  let told: string[];
  const looks: string[] = [];
  let states: [GlobeState, boolean][];
  let now = T0;
  let open = true;
  beforeEach(() => {
    [asked, air, quakes, aqi, told, states, now, open] = [[], {}, [], 60, [], [], T0, true];
    forget();
    kept = new Map();
    g = new Globe({ get, kept: { get: <T,>(k: string) => structuredClone(kept.get(k)) as T, set: (k, v) => void kept.set(k, structuredClone(v)) }, isOpen: () => open, changed: (s, go) => states.push([s, go]), peek: () => undefined, tell: (t) => told.push(t), earth: (e) => void looks.push(e), sky: () => 'clear', weather: async (p) => ({ say: `Fine in ${p}.`, hours: [{ at: '', temp: 20, rain: 0, code: 0 }], now: { temp: 24, feels: 25, code: 0, wind: 9 } }), reminders: () => 'Nothing is coming up.', done: () => ['built a site'], ships: () => undefined, now: () => now });
    air = { AIC302: [plane('a1', 'AIC302 ', 17.4, 78.6)], DLH1: [plane('b1', 'DLH1', 52.4, 13.2)], JAL5: [plane('c1', 'JAL5', 35.6, 139.8), plane('c2', 'JAL6', 35.7, 139.9)] };
  });

  it('loads nothing by itself, and only what is asked for', async () => {
    g.run();
    expect(asked).toEqual([]);
    const say = await g.quick('Show me the flights over Berlin, Hyderabad, and also Tokyo.');
    expect(say).toBe('1 plane over Berlin, 1 over Hyderabad and 2 over Tokyo.');
    asked = asked.filter((u) => !u.includes('adsbdb'));
    // Three places, each once at the three networks that know numbers and types.
    const hosts = () => asked.filter((u) => !u.includes('adsbdb')).map((u) => new URL(u).hostname);
    expect(new Set(hosts())).toEqual(new Set(['api.adsb.lol', 'api.airplanes.live', 'opendata.adsb.fi']));
    expect(hosts().filter((h) => h === 'api.adsb.lol')).toHaveLength(3);
    expect(g.state).toMatchObject({ layers: ['flights'], places: [{ name: 'Berlin' }, { name: 'Hyderabad' }, { name: 'Tokyo' }] });
    expect(g.state.focus!.km).toBeGreaterThan(8000);
    expect(states.at(-1)![1]).toBe(true);
    // Again within a few seconds: the same answer, not another question.
    await g.data('flights');
    now += 5_000;
    await g.data('flights');
    expect(hosts().filter((h) => h === 'api.adsb.lol')).toHaveLength(3);
    expect(hosts().length).toBeLessThan(10);
  });
  it('knows where every plane comes from and goes to, and asks once for each', async () => {
    air = { X: [plane('a', 'IGO123', 20, 78.4), plane('b', 'IGO9', 20.1, 78.4), plane('c', 'VTXYZ', 20.2, 78.4)] };
    g.look({ on: true, middle: { lat: 20, lon: 78.4, km: 300 } });
    await g.show(['flights']);
    const by = async () => Object.fromEntries((await g.data('flights')).items.map((m) => [m.call, m.trip]));
    const all = await by();
    expect(all.IGO123).toMatchObject({ from: { code: 'HYD', name: 'Hyderabad' }, to: { code: 'DEL', name: 'Delhi' } });
    expect(all.IGO123!.left).toBeGreaterThan(60);
    // One that nobody knows, and one that flies no route.
    expect([all.IGO9, all.VTXYZ]).toEqual([undefined, undefined]);
    now += 5_000;
    await by();
    expect(asked.filter((u) => u.includes('adsbdb')).map((u) => u.split('/').at(-1)).sort()).toEqual(['IGO123', 'IGO9']);
  });
  it('knows everything about the planes over a place, also when it is not on the screen', async () => {
    air = { X: [plane('a', 'IGO123', 17.6, 78.4), plane('b', 'AIC302', 17.9, 78.6, { alt_baro: 8000, baro_rate: -1200 }), plane('c', 'VTXYZ', 17.2, 78.4, { alt_baro: 'ground', gs: 0 }), plane('d', 'BAW9', 25, 60)] };
    const all = await g.ask(['flights'], ['Hyderabad']);
    expect(all).toContain('Flights, Hyderabad (within 100 km): 3 flights.');
    expect(all).toMatch(/IGO123, an A320 \(VT-ABC\), IndiGo, from Hyderabad \(HYD\) to Delhi \(DEL\), 1,2\d\d km to go, lands in about 1 h \d+ min \(around .+\); 34,000 feet up, 830 kilometres an hour, flying east/);
    expect(all).toContain('VTXYZ, an A320 (VT-ABC), route not known; It is on the ground');
    expect(g.state.layers).toEqual([]);
    const some = await g.ask(['flights'], ['Hyderabad', 'Berlin'], 'to Delhi');
    expect(some).toContain('1 of 3 flights fit "to Delhi"');
    expect(some).toContain('Flights, Berlin');
    expect(await g.ask(['flights'], ['Hyderabad'], 'coming down')).toMatch(/1 of 3 flights fit[^]*AIC302/);
    expect(await g.ask(['flights'], ['Hyderabad'], 'above 30000 feet')).toMatch(/1 of 3 flights fit[^]*IGO123/);
    expect(await g.ask(['flights'], [])).toContain('say over which place');
  });
  it('and about what shakes, burns and flies elsewhere', async () => {
    quakes = [{ id: 'a', mag: 6.1, at: T0, lat: 36, lon: 140 }, { id: 'b', mag: 3, at: T0, lat: 35.5, lon: 139 }, { id: 'c', mag: 5, at: T0, lat: -30, lon: -70 }];
    expect(await g.ask(['quakes'], ['Tokyo'], 'stronger than 5')).toMatch(/1 of [12] earthquakes? fit[^]*magnitude 6\.1/);
    expect(await g.ask(['quakes'], [])).toContain('the whole world: 3 earthquakes');
    expect(await g.ask(['satellites'], ['Tokyo'])).toMatch(/Satellites, Tokyo/);
  });
  it('marks parts of the map, by voice and by tool, and uses them as places', async () => {
    expect(await g.quick('draw a red circle around Hyderabad with 50 km called No drones')).toBe('Marked No drones, 50 kilometres around Hyderabad.');
    expect(g.state.areas).toMatchObject([{ name: 'No drones', km: 50, colour: 'red', lat: expect.closeTo(17.4, 0) }]);
    air = { X: [plane('a', 'IGO123', 17.6, 78.4), plane('b', 'IGO123', 18.2, 78.4)] };
    expect(await g.ask(['flights'], ['No drones'])).toContain('No drones (within 50 km): 1 flight.');
    expect(await g.addArea({ where: 'Hyderabad', name: 'no drones', km: 80, note: 'until Sunday' })).toBe('Changed no drones, 80 kilometres around Hyderabad.');
    expect(g.state.areas).toHaveLength(1);
    // Still there after Jini was closed.
    expect(kept.get('globe.areas')).toMatchObject([{ km: 80, colour: 'red', note: 'until Sunday' }]);
    expect(g.removeArea('beach')).toContain('No area is called beach');
    expect(await g.quick('remove the no drones area')).toBe('no drones is off the map.');
    expect(g.state.areas).toEqual([]);
    expect(await g.quick('mark an area')).toBeUndefined();
  });
  it('understands how models ask for it', () => {
    expect(mendGlobe({ action: 'circle', place: 'Pune', name: 'Work', radius: '12 km', color: 'orange' })).toEqual({ do: 'area', places: ['Pune'], name: 'Work', km: 12, colour: 'amber' });
    expect(mendGlobe({ do: 'ask', layer: 'flights', place: 'Pune', what: 'to Delhi' })).toEqual({ do: 'ask', layers: ['flights'], places: ['Pune'], what: 'to Delhi' });
  });
  it('puts no more on it than the PC can take', async () => {
    air = { X: Array.from({ length: 200 }, (_, i) => plane(`x${i}`, `X${i}`, 52.4 + i / 1000, 13.2)) };
    await g.show(['flights'], ['Berlin', 'Hyderabad']);
    expect((await g.data('flights', 60)).items).toHaveLength(30);
  });
  it.each([
    ['show me earthquakes', 'quakes'], ['pull up the satellites', 'satellites'], ['show me the wildfires', 'fires'], ['show storms on the globe', 'storms'], ['show me the air quality on the globe', 'air'], ['show me public cameras in London', 'cameras'], ['show me military planes', 'military']
  ])('%s', async (say, layer) => {
    expect(await g.quick(say)).toBeTruthy();
    expect(g.state.layers).toEqual([layer]);
  });
  it.each(['show me the weather in Pune', 'pull up the news', 'show me my flights to Goa in the calendar', 'open the terminal', 'what is this', 'follow it', 'closer', 'go to sleep', 'show me the map of the building', 'remove the lamp', 'book a flight to Berlin', 'show me people in the photo'])('%s is not for the globe while nobody looks at it', async (s) => expect(await g.quick(s)).toBeUndefined());
  it('says what is pointed at, with airline and route, also a moment after', async () => {
    await g.show(['flights'], ['Hyderabad']);
    const m = (await g.data('flights')).items[0]!;
    g.look({ on: true, at: m, middle: { lat: 17, lon: 78, km: 400 } });
    expect(await g.quick("what's this?")).toBe('That is Air India, flight AIC302, an A320 (VT-ABC), on its way from New Delhi to Sydney. 34,000 feet up, 830 kilometres an hour.');
    g.look({ on: true, middle: { lat: 17, lon: 78, km: 400 } });
    now += 2000;
    expect(await g.quick('follow it')).toBe('Following AIC302.');
    now += 9000;
    expect(await g.quick('what is that')).toBeUndefined();
    expect(await g.quick('closer')).toBe('Closer.');
    expect(await g.quick('go to Goa')).toBe('Goa, India.');
    expect(await g.quick('hide the flights')).toBe('Flights are off.');
    expect(await g.quick('go to the terminal')).toBeUndefined();
  });
  it('headlines stand where they happen, from the BBC when GDELT is full', async () => {
    const was = get;
    const g2 = new Globe({ ...(g as unknown as { d: ConstructorParameters<typeof Globe>[0] }).d, get: async (u: string) => (u.includes('gdelt') ? { ok: false, status: 429, text: async () => '' } : u.includes('bbci') ? { ok: true, status: 200, text: async () => '<rss><item><title><![CDATA[Floods hit the coast]]></title><description><![CDATA[Thousands leave Jakarta &amp; go north]]></description><link>https://www.bbc.com/news/1</link></item><item><title>Nothing with a place</title><link>https://www.bbc.com/news/2</link></item></rss>' } : was(u)) });
    expect(await g2.data('news')).toMatchObject({ from: 'BBC News', items: [{ name: 'Floods hit the coast', info: 'From the BBC: Floods hit the coast.', link: 'https://www.bbc.com/news/1' }] });
  });
  it('finds the space station and one flight', async () => {
    expect(await g.quick('where is the ISS?')).toMatch(/^The ISS is 4\d0 kilometres up, .*, going 27,\d00 kilometres an hour\.$/);
    expect(g.state.follow).toBe('o:25544');
    expect(await g.quick('where is flight AI 302')).toMatch(/^Air India AI302 from New Delhi to Sydney: 34,000 feet up, 830 kilometres an hour\. About \d+\.\d hours to go/);
    expect(await g.quick('track flight ZZ 999')).toContain('check the number');
  });
  it('the sky, and whether to go out', async () => {
    expect(await g.quick('show me the sky over Hyderabad tonight')).toContain('The sky over Hyderabad');
    expect(g.state.sky?.name).toBe('Hyderabad');
    expect(await g.quick('is it safe to go for a run in Goa')).toBe('Yes, a good time in Goa: 24 degrees, and the air is fair with 60.');
    aqi = 180;
    expect(await g.outside('Goa')).toBe('I would not, in Goa: the air is unhealthy, 180.');
    expect(await g.quick('is it safe to go for a run')).toBeUndefined();
    await g.setHome('Hyderabad');
    expect(await g.quick('is it a good time for a run?')).toContain('in Hyderabad');
  });
  it('people: who is awake', async () => {
    expect(await g.addPerson('Priya', 'Goa, India')).toBe('Priya is on the globe, in Goa.');
    await g.addPerson('Sam', 'New York');
    const by = (n: string) => g.data('people').then((l) => l.items.find((i) => i.name === n)!);
    expect((await by('Priya')).info).toBe('Priya is in Goa, where it is 5:30 PM. A good time to call.');
    now = Date.parse('2026-12-25T07:00:00Z');
    expect((await by('Sam')).info).toContain('Probably asleep');
    expect(await g.quick('where are my people')).toContain('Priya');
  });
  it('a trip: when to leave, that it is up, and that it is down, each once', async () => {
    await g.setHome('Delhi');
    const day = new Date(now + 6 * 3600_000);
    const two = (n: number) => String(n).padStart(2, '0');
    const r = await g.addTrip({ date: `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`, time: `${two(day.getHours())}:${two(day.getMinutes())}`, flight: 'AI 302' });
    expect(r.say).toContain('Sydney');
    air = {};
    await g.tick();
    expect(told).toEqual([]);
    // Abroad: three hours before, and the drive. It says so 45 minutes ahead.
    now += 2.2 * 3600_000;
    await g.tick();
    await g.tick();
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^For Sydney: leave by .*the drive to the airport takes about 42 minutes/);
    now += 4 * 3600_000;
    air = { AIC302: [plane('a1', 'AIC302', 20, 85)] };
    await g.tick();
    now += 10 * 3600_000;
    air = { AIC302: [plane('a1', 'AIC302', -33.9, 151.2, { alt_baro: 'ground', gs: 10 })] };
    await g.tick();
    now += 600_000;
    await g.tick();
    expect(told.slice(1)).toEqual([expect.stringContaining('AI302 is in the air. It lands around'), 'AI302 has landed in Sydney.']);
    g.stop();
  });
  it('tells when a flight lands, also when it is lost close to the ground', async () => {
    g.watch({ kind: 'flight', call: 'AIC302', when: 'lands', name: 'x' });
    air = { AIC302: [plane('a1', 'AIC302', -33.7, 151, { alt_baro: 4000, gs: 160 })] };
    await g.tick();
    air = {};
    for (let i = 0; i < 5; i++) (now += 121_000), await g.tick();
    expect(told).toEqual(['AIC302 has landed in Sydney.']);
    expect(g.alerts()).toEqual([]);
    g.stop();
  });
  it('earthquakes: only new ones, only strong ones, only once', async () => {
    quakes = [{ id: 'old', mag: 7, at: now - 3600_000, lat: 0, lon: 0 }];
    g.watch({ kind: 'quake', min: 6, km: 1000, seen: [], name: 'x' });
    await g.tick();
    quakes.push({ id: 'n1', mag: 6.4, at: now + 60_000, lat: 10, lon: 10 }, { id: 'n2', mag: 4, at: now + 60_000, lat: 10, lon: 10 });
    for (let i = 0; i < 3; i++) (now += 200_000), await g.tick();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain('magnitude 6.4');
    g.stop();
  });
  it('the space station: a few minutes before, once', async () => {
    const p = (await g.nextPasses('ISS', cityOf('Hyderabad')!, 48)).find((x) => x.top > now + 3600_000)!;
    g.watch({ kind: 'pass', what: 'ISS', place: cityOf('Hyderabad')!, at: p.rise, seenOnly: false, every: false, name: 'x' });
    now = p.rise - 20 * 60_000;
    await g.tick();
    expect(told).toEqual([]);
    now = p.rise - 5 * 60_000;
    await g.tick();
    expect(told[0]).toMatch(/^The ISS comes over Hyderabad at/);
    expect(g.alerts()).toEqual([]);
    g.stop();
  });
  it('the briefing has what matters and leaves out the rest', async () => {
    await g.setHome('Chennai');
    quakes = [{ id: 'a', mag: 6.8, at: now - 3600_000, lat: 38, lon: 142 }, { id: 'b', mag: 4.4, at: now - 3600_000, lat: -20, lon: -70 }];
    aqi = 160;
    const b = await g.briefing();
    expect(b).toContain('Weather at home: Fine in Chennai.');
    expect(b).toContain('Air at home: unhealthy, 160');
    expect(b).toContain('magnitude 6.8');
    expect(b).not.toContain('magnitude 4.4');
    expect(b).toContain('Storm near Chennai: Cyclone Test');
    expect(b).toContain('built a site');
    expect(g.state.layers).toEqual(['mine', 'quakes']);
  });
  it('only shows pictures of the public cameras', async () => {
    for (const u of ['http://127.0.0.1/x.jpg', 'https://evil.example/x.jpg', 'https://s3-eu-west-1.amazonaws.com/other/x.jpg']) await expect(g.picture(u)).rejects.toThrow('not one of the public cameras');
  });
  it('forgets what it fetched when the globe is closed', async () => {
    await g.show(['quakes']);
    const n = asked.length;
    g.look({ on: true });
    await g.data('quakes');
    expect(asked).toHaveLength(n);
    g.look({ on: false });
    await g.data('quakes');
    expect(asked).toHaveLength(n + 1);
  });
});

it('knows its cities', () => {
  expect(CITIES.length).toBeGreaterThan(100);
  for (const c of CITIES) {
    expect([c.name, Math.abs(c.lat) <= 70, Math.abs(c.lon) <= 180]).toEqual([c.name, true, true]);
    expect(() => new Date().toLocaleString('en', { timeZone: c.tz })).not.toThrow();
  }
  expect(cityOf('bangalore')?.name).toBe('Bengaluru');
  expect(cityOf('São Paulo')?.name).toBe('Sao Paulo');
  expect(cityOf('London, Canada')).toBeUndefined();
});

it('works in Jini, from the word to the window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globe-'));
  const j = new Jini({ dbPath: ':memory:', env: { HOME: dir }, dataDir: dir, launcher: async () => undefined, webFetch: get });
  j.windowsOpen = () => 1;
  const events: { type: string; place?: string; state?: GlobeState }[] = [];
  j.on('event', (e: { type: string }) => /^(globe|ui\.go)/.test(e.type) && events.push(e));
  air = { AIC302: [plane('a1', 'AIC302 ', 17.4, 78.6)] };
  expect((await j.handle('show me flights over Hyderabad')).reply).toBe('1 plane over Hyderabad.');
  expect(events.map((e) => e.type)).toEqual(['globe.changed', 'ui.go']);
  expect(events[1]!.place).toBe('globe');
  expect((await j.handle('open the globe')).reply).toBe('Here is the world.');
  const r = await j.tools.call('watch_for', { kind: 'pass', what: 'ISS', place: 'Hyderabad', visible: false }, { signal: AbortSignal.timeout(9000), actor: 'jini', origin: 'user' });
  expect(r).toMatchObject({ status: 'ok' });
  expect((j.globe.alerts()[0] as unknown as Mark).name).toBe('ISS over Hyderabad');
  j.close();
});
