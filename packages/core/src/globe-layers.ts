import { CITIES } from './globe-cities.js';
import { nameOf, type Orbit } from './globe-sky.js';

/**
 * What can be put on the globe, and where it comes from. Nothing here runs by itself: a layer is fetched while it is
 * on, and kept for as long as its source asks for. All sources are free, and none needs an account but the ships.
 */
export type LayerId = 'flights' | 'military' | 'satellites' | 'quakes' | 'storms' | 'fires' | 'volcanoes' | 'rain' | 'air' | 'weather' | 'launches' | 'ships' | 'cameras' | 'radio' | 'news' | 'people' | 'mine';
export interface Place {
  name: string;
  lat: number;
  lon: number;
  tz?: string;
  country?: string;
}
export interface Port extends Place {
  code: string;
}
export interface Mark {
  id: string;
  /** `pin`: a place that was looked for. `land`: the country under the pointer. */
  layer: LayerId | 'pin' | 'land';
  name: string;
  lat: number;
  lon: number;
  /** One or two sentences: said when somebody asks what it is. */
  info: string;
  /** Above the ground, in km. */
  up?: number;
  /** Where it goes, in degrees from north, and how fast, in km/h. The window lets it go on between two answers. */
  way?: number;
  fast?: number;
  /** How strong or big it is, 0 to 1, and how it is coloured: 0 good, 1 bad. */
  size?: number;
  tone?: number;
  /** When it was exactly there, as far as that is known. */
  at?: number;
  /** For planes: from where to where, and the minutes that are left. */
  trip?: { from: Port; to: Port; airline?: string; left?: number };
  label?: string;
  picture?: string;
  sound?: string;
  link?: string;
  /** For planes: what they are called on the radio. */
  call?: string;
  path?: [number, number][];
}
export interface Layer {
  items: Mark[];
  /** Orbits. The window works out where they are. */
  orbits?: Orbit[];
  /** The rain of the whole world as one picture in Mercator's map. */
  picture?: string;
  /** Said when there is little or nothing, and why. */
  note?: string;
  from: string;
}
export interface Ask {
  /** Around these places only. Without any, around the middle of what is seen. */
  places: Place[];
  km: number;
  most: number;
}
export type Get = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; arrayBuffer?(): Promise<ArrayBuffer> }>;

export const LAYERS: Record<LayerId, { label: string; words: RegExp; /** So long an answer is good for, in seconds. */ keep: number; needsPlace?: boolean }> = {
  flights: { label: 'Flights', words: /^(?:live )?(?:flights?|planes?|air ?planes?|aircraft|air traffic)$/, keep: 4, needsPlace: true },
  military: { label: 'Military flights', words: /^military (?:flights?|planes?|aircraft)$/, keep: 15 },
  satellites: { label: 'Satellites', words: /^(?:satellites?|space ?stations?|the iss|iss)$/, keep: 7200 },
  quakes: { label: 'Earthquakes', words: /^(?:earth ?quakes?|quakes?)$/, keep: 120 },
  storms: { label: 'Storms', words: /^(?:storms?|hurricanes?|cyclones?|typhoons?)$/, keep: 1800 },
  fires: { label: 'Wildfires', words: /^(?:wild ?fires?|forest fires?|fires?)$/, keep: 1800 },
  volcanoes: { label: 'Volcanoes', words: /^volcano(?:e?s)?$/, keep: 1800 },
  rain: { label: 'Rain', words: /^(?:rain|rain radar|radar|precipitation)$/, keep: 600 },
  air: { label: 'Air quality', words: /^(?:air quality|air|pollution|smog|smoke|aqi)$/, keep: 1800 },
  weather: { label: 'Temperatures', words: /^(?:weather|temperatures?)$/, keep: 900 },
  launches: { label: 'Rocket launches', words: /^(?:rocket )?launche?s?$|^rockets?$/, keep: 1800 },
  ships: { label: 'Ships', words: /^(?:ships?|vessels?|boats?|ship traffic)$/, keep: 45 },
  cameras: { label: 'Public cameras', words: /^(?:(?:public|traffic|live|street|city) )?(?:cameras?|cams?|webcams?|cctv)$/, keep: 3600 },
  radio: { label: 'Radio stations', words: /^(?:radio(?: stations?)?|stations?)$/, keep: 86400 },
  news: { label: 'News', words: /^(?:the )?(?:world )?news$/, keep: 900 },
  people: { label: 'My people', words: /^(?:people|friends|family|clients|contacts|my people|everyone|everybody)$/, keep: 1 },
  mine: { label: 'My things', words: /^(?:things|stuff|everything|my things)$/, keep: 1 }
};
export const LAYER_IDS = Object.keys(LAYERS) as LayerId[];

const UA = { 'user-agent': 'Jini/0.2 (https://github.com/SVJSimplify/JINI-fresh)', 'accept-language': 'en' };
export async function json<T>(get: Get, url: string, signal?: AbortSignal, send?: unknown): Promise<T> {
  const r = await get(url, { ...(send ? { method: 'POST', body: JSON.stringify(send) } : {}), headers: send ? { ...UA, 'content-type': 'application/json' } : UA, signal: signal ?? AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered with error ${r.status}`);
  return JSON.parse(await r.text()) as T;
}
const RAD = Math.PI / 180;
/** Between two places, in km, over the round of the earth. */
export function apart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const round = (n: number, to = 10): number => Math.round(n / to) * to;
const ago = (t: number, now = Date.now()): string => {
  const m = Math.max(0, Math.round((now - t) / 60000));
  return m < 2 ? 'just now' : m < 90 ? `${m} minutes ago` : m < 48 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};

// ------------------------------------------------------------------ planes

interface Plane {
  hex: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  alt_baro?: number | 'ground';
  gs?: number;
  track?: number;
  baro_rate?: number;
  lat?: number;
  lon?: number;
  seen_pos?: number;
}
export function planeOf(p: Plane, layer: 'flights' | 'military' = 'flights'): Mark | undefined {
  if (typeof p.lat !== 'number' || typeof p.lon !== 'number') return undefined;
  const call = p.flight?.trim() || undefined;
  const name = call || p.r || p.hex.toUpperCase();
  const ground = p.alt_baro === 'ground';
  const ft = ground ? 0 : Number(p.alt_baro) || 0;
  const kmh = round((p.gs ?? 0) * 1.852);
  const rate = p.baro_rate ?? 0;
  return {
    id: `f:${p.hex}`,
    layer,
    name,
    call,
    lat: p.lat,
    lon: p.lon,
    at: Date.now() - Math.min(60, p.seen_pos ?? 0) * 1000,
    up: (ft * 0.3048) / 1000,
    way: p.track ?? 0,
    fast: ground ? 0 : kmh,
    size: 0.5,
    info: `${name}${p.desc || p.t ? `, ${/^[AEIOU8]/.test(String(p.desc ?? p.t)) ? 'an' : 'a'} ${p.desc ?? p.t}` : ''}${p.r && p.r !== name ? ` (${p.r})` : ''}. ${ground ? 'It is on the ground.' : `${round(ft, 100).toLocaleString('en-US')} feet up, ${kmh} kilometres an hour${rate > 400 ? ', climbing' : rate < -400 ? ', coming down' : ''}.`}`
  };
}
const NM = 1.852;
/** Asked every few seconds, a service that has had enough is left alone for a while. */
let lolRests = 0;
async function planes(get: Get, a: Ask): Promise<Layer> {
  if (!a.places.length) return { items: [], note: 'Say over which city, or come closer to a place.', from: 'adsb.lol' };
  const each = Math.max(12, Math.floor(a.most / a.places.length));
  const problems: string[] = [];
  const all = await Promise.all(
    a.places.slice(0, 6).map(async (p) => {
      const dist = Math.round(Math.min(250, Math.max(15, a.km / NM)));
      const at = `${p.lat.toFixed(3)}/lon/${p.lon.toFixed(3)}/dist/${dist}`;
      const list = await (Date.now() < lolRests ? Promise.reject(new Error('It rests')) : json<{ ac?: Plane[] }>(get, `https://api.adsb.lol/v2/lat/${at}`, AbortSignal.timeout(8000)))
        .then((r) => r.ac ?? [])
        .catch((e) => {
          if (Date.now() > lolRests) lolRests = Date.now() + 30_000;
          throw e;
        })
        // The same answer from another network of volunteers.
        .catch(() => json<{ aircraft?: Plane[]; ac?: Plane[] }>(get, `https://opendata.adsb.fi/api/v2/lat/${at}`).then((r) => r.aircraft ?? r.ac ?? []))
        .catch((e: Error) => (problems.push(e.message), []));
      return list
        .flatMap((x) => planeOf(x) ?? [])
        .sort((x, y) => Number(!!y.call) - Number(!!x.call) || (y.up ?? 0) - (x.up ?? 0) || apart(p, x) - apart(p, y))
        .slice(0, each);
    })
  );
  const seen = new Set<string>();
  const items = all.flat().filter((m) => !seen.has(m.id) && seen.add(m.id));
  return { items, from: 'adsb.lol', note: items.length ? undefined : problems.length ? `The flight service did not answer: ${problems[0]}` : 'No plane is heard there right now. The network lives on volunteers with receivers, and there are few in some places.' };
}

export interface Route {
  call: string;
  airline?: string;
  from?: Port;
  to?: Port;
}
/** The routes of up to a hundred planes in one question. Without those that cannot be true where the plane is. */
export async function routesOf(get: Get, planes: { call: string; lat: number; lon: number }[]): Promise<Map<string, Route>> {
  type Airport = { name: string; iata: string; icao: string; location: string; countryiso2: string; lat: number; lon: number };
  const r = await json<{ callsign: string; plausible?: boolean | number; _airports?: Airport[] }[]>(get, 'https://api.adsb.lol/api/0/routeset', AbortSignal.timeout(9000), { planes: planes.slice(0, 100).map((p) => ({ callsign: p.call, lat: p.lat, lng: p.lon })) });
  const port = (a: Airport): Port => ({ code: a.iata || a.icao, name: a.location || a.name, lat: a.lat, lon: a.lon, country: a.countryiso2 });
  return new Map((Array.isArray(r) ? r : []).flatMap((x): [string, Route][] => {
    const l = x._airports ?? [];
    return x.plausible === false || x.plausible === 0 || l.length < 2 ? [] : [[x.callsign, { call: x.callsign, from: port(l[0]!), to: port(l.at(-1)!) }]];
  }));
}
/** Which airline a flight number belongs to, and from where to where it goes. */
export async function routeOf(get: Get, call: string, signal?: AbortSignal): Promise<Route | undefined> {
  type Airport = { iata_code: string; latitude: number; longitude: number; municipality: string; name: string; country_name: string };
  const r = await json<{ response: { flightroute?: { callsign_icao?: string; callsign: string; airline?: { name: string } | null; origin: Airport; destination: Airport } } | string }>(get, `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(call.replace(/\s+/g, '').toUpperCase())}`, signal).catch(() => undefined);
  const f = typeof r?.response === 'object' ? r.response.flightroute : undefined;
  if (!f) return undefined;
  const port = (p: Airport) => ({ code: p.iata_code, name: p.municipality || p.name, lat: p.latitude, lon: p.longitude, country: p.country_name });
  return { call: f.callsign_icao ?? f.callsign, airline: f.airline?.name, from: port(f.origin), to: port(f.destination) };
}
/** One flight, wherever it is. */
export async function planeCalled(get: Get, call: string, signal?: AbortSignal): Promise<Mark | undefined> {
  const r = await json<{ ac?: Plane[] }>(get, `https://api.adsb.lol/v2/callsign/${encodeURIComponent(call.replace(/\s+/g, '').toUpperCase())}`, signal);
  return r.ac?.map((p) => planeOf(p)).find(Boolean);
}

// ------------------------------------------------------------------ the earth

interface Eonet {
  events: { id: string; title: string; link: string; categories: { id: string }[]; geometry: { magnitudeValue?: number | null; magnitudeUnit?: string | null; date: string; type: string; coordinates: number[] | number[][][] }[] }[];
}
let events: { at: number; all: Promise<Eonet> } | undefined;
async function eonet(get: Get, layer: 'storms' | 'fires' | 'volcanoes'): Promise<Layer> {
  // Storms, fires and volcanoes come in one answer, so it is asked for once.
  if (!events || Date.now() - events.at > 1700_000) events = { at: Date.now(), all: json<Eonet>(get, 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=20&limit=400') };
  const all = await events.all.catch((e: Error) => ((events = undefined), Promise.reject(e)));
  const kind = { storms: 'severeStorms', fires: 'wildfires', volcanoes: 'volcanoes' }[layer];
  const items = all.events
    .filter((e) => e.categories.some((c) => c.id === kind))
    .flatMap((e): Mark[] => {
      const spots = e.geometry.filter((g) => g.type === 'Point') as { magnitudeValue?: number; magnitudeUnit?: string; date: string; coordinates: number[] }[];
      const last = spots.at(-1);
      if (!last) return [];
      const m = last.magnitudeValue ?? undefined;
      const kmh = layer === 'storms' && m ? round(m * NM) : undefined;
      return [{ id: `e:${e.id}`, layer, name: e.title, lat: last.coordinates[1]!, lon: last.coordinates[0]!, at: Date.parse(last.date), size: layer === 'storms' ? Math.min(1, (m ?? 40) / 140) : 0.4, tone: 1, link: e.link, path: layer === 'storms' ? spots.map((s) => [s.coordinates[1]!, s.coordinates[0]!]) : undefined, info: `${e.title}. ${kmh ? `Winds of about ${kmh} kilometres an hour, as of ${ago(Date.parse(last.date))}.` : `Last seen ${ago(Date.parse(last.date))}.`}` }];
    });
  return { items, from: 'NASA EONET', note: items.length ? undefined : 'NASA lists none right now.' };
}

async function quakes(get: Get): Promise<Layer> {
  const r = await json<{ features: { id: string; properties: { mag: number; place: string; time: number; url: string; tsunami: number }; geometry: { coordinates: [number, number, number] } }[] }>(get, 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
  return {
    from: 'USGS',
    items: r.features.map((f) => ({ id: `q:${f.id}`, layer: 'quakes' as const, name: `Magnitude ${f.properties.mag.toFixed(1)}`, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], size: Math.min(1, Math.max(0.1, (f.properties.mag - 2) / 6)), tone: Math.min(1, Math.max(0, (f.properties.mag - 3) / 4)), at: f.properties.time, link: f.properties.url, info: `An earthquake of magnitude ${f.properties.mag.toFixed(1)}, ${f.properties.place}, ${ago(f.properties.time)}, ${Math.round(f.geometry.coordinates[2])} kilometres deep.${f.properties.tsunami ? ' There may be a tsunami notice for it: check the official warnings.' : ''}` }))
  };
}

async function rain(get: Get): Promise<Layer> {
  const m = await json<{ host: string; radar: { past: { time: number; path: string }[] } }>(get, 'https://api.rainviewer.com/public/weather-maps.json');
  const last = m.radar.past.at(-1);
  if (!last || !/^https:\/\/[\w.-]+\.rainviewer\.com$/.test(m.host)) throw new Error('RainViewer has no picture right now');
  // The whole world in one picture is all a globe needs.
  const r = await get(`${m.host}${last.path}/512/0/0/0/4/1_1.png`, { headers: UA, signal: AbortSignal.timeout(20_000) });
  if (!r.ok || !r.arrayBuffer) throw new Error(`RainViewer answered with error ${r.status}`);
  return { items: [], picture: `data:image/png;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`, from: 'RainViewer', note: `As of ${ago(last.time * 1000)}. Oceans and some countries have no radar.` };
}

const AIR: [number, string][] = [[50, 'good'], [100, 'fair'], [150, 'unhealthy for people who are sensitive'], [200, 'unhealthy'], [300, 'very unhealthy'], [Infinity, 'dangerous']];
export const airWord = (aqi: number): string => AIR.find(([m]) => aqi <= m)![1];
export async function airAt(get: Get, places: Place[]): Promise<{ aqi: number; pm: number }[]> {
  type A = { current: { us_aqi: number | null; pm2_5: number | null } };
  const r = await json<A | A[]>(get, `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${places.map((p) => p.lat.toFixed(2)).join()}&longitude=${places.map((p) => p.lon.toFixed(2)).join()}&current=us_aqi,pm2_5`);
  return (Array.isArray(r) ? r : [r]).map((x) => ({ aqi: Math.round(x.current.us_aqi ?? 0), pm: Math.round(x.current.pm2_5 ?? 0) }));
}
const around = (a: Ask): Place[] => {
  const own = a.places.filter((p) => !CITIES.some((c) => apart(c, p) < 25));
  return [...own, ...CITIES].slice(0, 120);
};
async function air(get: Get, a: Ask): Promise<Layer> {
  const all = around(a);
  const r = await airAt(get, all);
  return { from: 'Open-Meteo, CAMS', items: all.map((c, i) => ({ id: `a:${c.name}`, layer: 'air', name: c.name, lat: c.lat, lon: c.lon, label: String(r[i]!.aqi), size: 0.5, tone: Math.min(1, r[i]!.aqi / 200), info: `The air in ${c.name} is ${airWord(r[i]!.aqi)}: ${r[i]!.aqi} on the US index, with ${r[i]!.pm} micrograms of fine dust.` })) };
}
async function weather(get: Get, a: Ask, sky: (code: number) => string): Promise<Layer> {
  const all = around(a);
  type W = { current: { temperature_2m: number; weather_code: number } };
  const r = await json<W | W[]>(get, `https://api.open-meteo.com/v1/forecast?latitude=${all.map((p) => p.lat.toFixed(2)).join()}&longitude=${all.map((p) => p.lon.toFixed(2)).join()}&current=temperature_2m,weather_code`);
  const l = Array.isArray(r) ? r : [r];
  return { from: 'Open-Meteo', items: all.map((c, i) => ({ id: `w:${c.name}`, layer: 'weather', name: c.name, lat: c.lat, lon: c.lon, label: `${Math.round(l[i]!.current.temperature_2m)}°`, size: 0.4, tone: Math.min(1, Math.max(0, (l[i]!.current.temperature_2m + 5) / 45)), info: `${Math.round(l[i]!.current.temperature_2m)} degrees and ${sky(l[i]!.current.weather_code)} in ${c.name}.` })) };
}

// ------------------------------------------------------------------ sky and sea, eyes and ears

async function satellites(get: Get): Promise<Layer> {
  const group = (g: string) => json<Orbit[]>(get, `https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=json`);
  const [st, bright] = await Promise.all([group('stations'), group('visual').catch(() => [] as Orbit[])]);
  const seen = new Set<string>();
  // Of a station's parts and visitors only the station itself.
  const orbits = [...st.filter((o) => /ISS \(ZARYA\)|CSS \(TIANHE\)/.test(String(o.OBJECT_NAME))), ...bright].filter((o) => !seen.has(String(o.NORAD_CAT_ID)) && seen.add(String(o.NORAD_CAT_ID)));
  return { items: [], orbits: orbits.map((o) => ({ ...o, OBJECT_NAME: nameOf(o) })), from: 'CelesTrak' };
}

async function launches(get: Get): Promise<Layer> {
  const r = await json<{ results: { id: string; name: string; net: string; status: { abbrev: string }; mission?: { description?: string } | null; pad: { name: string; latitude: number | string; longitude: number | string; location?: { name: string } } }[] }>(get, 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=16&mode=normal');
  const now = Date.now();
  return {
    from: 'The Space Devs',
    items: r.results
      .filter((l) => Date.parse(l.net) > now - 3600_000 && Number.isFinite(Number(l.pad.latitude)))
      .map((l) => {
        const t = Date.parse(l.net);
        const h = (t - now) / 3600_000;
        const when = h < 0 ? 'about now' : h < 48 ? `in ${Math.max(1, Math.round(h))} hours` : `in ${Math.round(h / 24)} days`;
        return { id: `l:${l.id}`, layer: 'launches' as const, name: l.name.replace(' | ', ', '), lat: Number(l.pad.latitude), lon: Number(l.pad.longitude), at: t, size: 0.5, label: when, info: `${l.name.replace(' | ', ' with ')} lifts off ${when} from ${l.pad.location?.name ?? l.pad.name}${l.status.abbrev === 'TBD' || l.status.abbrev === 'TBC' ? ', but the time is not certain yet' : ''}.` };
      })
  };
}

async function cameras(get: Get, a: Ask): Promise<Layer> {
  type Tfl = { id: string; commonName: string; lat: number; lon: number; additionalProperties: { key: string; value: string }[] };
  type Sg = { items: { cameras: { camera_id: string; image: string; location: { latitude: number; longitude: number } }[] }[] };
  type Fi = { features: { id: string; geometry: { coordinates: number[] }; properties: { name: string; presets: { id: string; inCollection: boolean }[] } }[] };
  type La = { data: { cctv: { location: { locationName: string; nearbyPlace: string; longitude: string; latitude: string }; inService: string; imageData: { static: { currentImageURL: string } } } }[] };
  const mark = (id: string, name: string, city: string, lat: number, lon: number, picture: string): Mark => ({ id: `c:${id}`, layer: 'cameras', name, lat, lon, picture, size: 0.3, info: `A public traffic camera in ${city}: ${name}.` });
  const lists: { near: Place; get: () => Promise<Mark[]> }[] = [
    { near: { name: 'London', lat: 51.51, lon: -0.13 }, get: async () => (await json<Tfl[]>(get, 'https://api.tfl.gov.uk/Place/Type/JamCam')).flatMap((c) => ((p) => (p ? [mark(c.id, c.commonName, 'London', c.lat, c.lon, p)] : []))(c.additionalProperties.find((x) => x.key === 'imageUrl')?.value)) },
    { near: { name: 'Singapore', lat: 1.35, lon: 103.82 }, get: async () => ((await json<Sg>(get, 'https://api.data.gov.sg/v1/transport/traffic-images')).items[0]?.cameras ?? []).map((c) => mark(`sg${c.camera_id}`, `Camera ${c.camera_id}`, 'Singapore', c.location.latitude, c.location.longitude, c.image)) },
    { near: { name: 'Finland', lat: 62.5, lon: 25.5 }, get: async () => (await json<Fi>(get, 'https://tie.digitraffic.fi/api/weathercam/v1/stations')).features.flatMap((f) => ((p) => (p ? [mark(f.id, f.properties.name.replace(/^\w+_/, '').replace(/_/g, ' '), 'Finland', f.geometry.coordinates[1]!, f.geometry.coordinates[0]!, `https://weathercam.digitraffic.fi/${p.id}.jpg`)] : []))(f.properties.presets.find((x) => x.inCollection))) },
    { near: { name: 'Los Angeles', lat: 34.05, lon: -118.24 }, get: async () => (await json<La>(get, 'https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json')).data.flatMap(({ cctv: c }, i) => (c.inService === 'true' && c.imageData?.static?.currentImageURL ? [mark(`la${i}`, c.location.locationName, c.location.nearbyPlace || 'Los Angeles', Number(c.location.latitude), Number(c.location.longitude), c.imageData.static.currentImageURL)] : [])) }
  ];
  const wanted = a.places.length ? lists.filter((l) => a.places.some((p) => apart(p, l.near) < (l.near.name === 'Finland' ? 700 : 200))) : lists;
  if (!wanted.length) return { items: [], from: '', note: 'There are open cameras in London, Singapore, Los Angeles and Finland. Other cities do not share theirs freely.' };
  const each = Math.ceil(a.most / wanted.length);
  const got = await Promise.all(wanted.map((l) => l.get().catch(() => [] as Mark[])));
  // Spread over the city instead of the first ones on the list.
  const items = got.flatMap((g) => (g.length <= each ? g : Array.from({ length: each }, (_, i) => g[Math.floor((i * g.length) / each)]!)));
  return { items, from: 'TfL, LTA Singapore, Fintraffic, Caltrans', note: items.length ? 'London, Singapore, Los Angeles and Finland share their cameras.' : 'None of the cities answered.' };
}

async function radio(get: Get, a: Ask): Promise<Layer> {
  const r = await json<{ stationuuid: string; name: string; url_resolved: string; country: string; geo_lat: number | null; geo_long: number | null; tags: string }[]>(get, `https://de1.api.radio-browser.info/json/stations/search?has_geo_info=true&hidebroken=true&is_https=true&limit=${Math.min(300, a.most * 2)}&order=clickcount&reverse=true`);
  return { from: 'Radio Browser', items: r.filter((s) => s.geo_lat && s.geo_long && /^https:\/\//.test(s.url_resolved)).map((s) => ({ id: `r:${s.stationuuid}`, layer: 'radio' as const, name: s.name.trim().slice(0, 60), lat: s.geo_lat!, lon: s.geo_long!, sound: s.url_resolved, size: 0.3, info: `${s.name.trim().slice(0, 60)}, a radio station in ${s.country}${s.tags ? `: ${s.tags.split(',').slice(0, 3).join(', ')}` : ''}.` })) };
}

async function news(get: Get): Promise<Layer> {
  type A = { url: string; title: string; domain: string; more?: string };
  // GDELT lets few in at a time. Then the headlines of the BBC, in the feed it publishes for this.
  const bbc = async (): Promise<{ articles: A[] }> => {
    const x = await get('https://feeds.bbci.co.uk/news/world/rss.xml', { headers: UA, signal: AbortSignal.timeout(15_000) });
    if (!x.ok) throw new Error('The news services do not answer right now');
    const part = (i: string, t: string) => (new RegExp(`<${t}>(?:<!\\[CDATA\\[)?([^]*?)(?:\\]\\]>)?</${t}>`).exec(i)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();
    return { articles: [...(await x.text()).matchAll(/<item>([^]*?)<\/item>/g)].map((m) => ({ title: part(m[1]!, 'title'), url: part(m[1]!, 'link'), more: part(m[1]!, 'description'), domain: 'the BBC' })).filter((a) => a.title && /^https:\/\//.test(a.url)) };
  };
  /** A headline stands where the city in it is, or in the biggest city of the country in it. */
  const place = (all: A[]): Mark[] => {
    const by = new Map<string, Mark>();
    for (const x of all) {
      const words = `${x.title} ${x.more ?? ''}`;
      const c = CITIES.find((c) => new RegExp(`\\b${c.name}\\b`, 'i').test(words)) ?? CITIES.find((c) => new RegExp(`\\b${c.country}\\b`, 'i').test(words));
      if (c && !by.has(c.name)) by.set(c.name, { id: `n:${x.url}`, layer: 'news', name: x.title.trim().slice(0, 120), lat: c.lat, lon: c.lon, link: x.url, size: 0.4, info: `From ${x.domain}: ${x.title.trim()}.` });
    }
    return [...by.values()];
  };
  const first = await json<{ articles?: A[] }>(get, 'https://api.gdeltproject.org/api/v2/doc/doc?query=(breaking%20OR%20live)%20sourcelang:english&mode=artlist&maxrecords=75&format=json&timespan=6h&sort=hybridrel').then((r) => place(r.articles ?? []), () => []);
  if (first.length) return { from: 'GDELT', items: first };
  const items = place((await bbc()).articles);
  return { from: 'BBC News', items, note: items.length ? undefined : 'No headline with a place in it right now.' };
}

async function ships(get: Get, a: Ask, own: (a: Ask) => Promise<Mark[]> | undefined): Promise<Layer> {
  const mine = own(a);
  if (mine) {
    const items = await mine;
    return { items: items.slice(0, a.most), from: 'AISStream', note: items.length ? undefined : 'No ship has been heard there yet. They come in over the next minute.' };
  }
  // Without a key: the Baltic, which Finland shares with everybody.
  const r = await json<{ features: { mmsi: number; geometry: { coordinates: [number, number] }; properties: { sog: number; cog: number; navStat: number; timestampExternal: number } }[] }>(get, 'https://meri.digitraffic.fi/api/ais/v1/locations');
  const items = r.features
    .filter((f) => Date.now() - f.properties.timestampExternal < 30 * 60_000)
    .sort((x, y) => y.properties.sog - x.properties.sog)
    .slice(0, a.most)
    .map((f) => ({ id: `s:${f.mmsi}`, layer: 'ships' as const, name: `Ship ${f.mmsi}`, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], way: f.properties.cog, fast: f.properties.sog * NM, size: 0.4, info: `A ship with the number ${f.mmsi}, ${f.properties.sog > 0.5 ? `going ${Math.round(f.properties.sog * NM)} kilometres an hour` : 'lying still'}.` }));
  return { items, from: 'Fintraffic', note: 'Without a key only the Baltic Sea. A free key from aisstream.io brings the rest of the world.' };
}

export interface Extra {
  sky: (code: number) => string;
  ships(a: Ask): Promise<Mark[]> | undefined;
}
export function fetchLayer(id: LayerId, get: Get, a: Ask, x: Extra): Promise<Layer> {
  switch (id) {
    case 'flights':
      return planes(get, a);
    case 'military':
      return json<{ ac: Plane[] }>(get, 'https://api.adsb.lol/v2/mil').then((r) => ({ from: 'adsb.lol', items: r.ac.flatMap((p) => planeOf(p, 'military') ?? []).slice(0, a.most) }));
    case 'satellites':
      return satellites(get);
    case 'quakes':
      return quakes(get);
    case 'storms':
    case 'fires':
    case 'volcanoes':
      return eonet(get, id);
    case 'rain':
      return rain(get);
    case 'air':
      return air(get, a);
    case 'weather':
      return weather(get, a, x.sky);
    case 'launches':
      return launches(get);
    case 'ships':
      return ships(get, a, x.ships);
    case 'cameras':
      return cameras(get, a);
    case 'radio':
      return radio(get, a);
    case 'news':
      return news(get);
    default:
      return Promise.resolve({ items: [], from: '' });
  }
}
/** For tests: what was fetched together is forgotten. */
export const forget = (): void => void (events = undefined);
