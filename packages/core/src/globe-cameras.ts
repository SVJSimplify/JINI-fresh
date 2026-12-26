import { apart, json, type Get, type Mark, type Place } from './globe-layers.js';

/**
 * Public road cameras, from those who publish them for everybody, without a key and under an open licence. Which lists
 * there are and how each is read is taken from God's Eye View by Bilawal Sidhu (server/providers/cctv, commit 77cdafc; MIT,
 * Copyright (c) 2026 Bilawal Sidhu), cut down to what a picture on the globe needs.
 */
interface City {
  near: Place;
  /** How far around, in km, somebody still means this list. */
  far: number;
  /** Where the pictures may come from, and nowhere else. */
  host: RegExp;
  credit: string;
  get(get: Get): Promise<Mark[]>;
}
const mark = (id: string, name: unknown, city: string, lat: unknown, lon: unknown, picture: string): Mark[] => {
  const [la, lo] = [Number(lat), Number(lon)];
  const n = String(name ?? '').replace(/&(gt|lt|amp|quot|apos|#39);/g, (_, e: string) => ({ gt: '>', lt: '<', amp: '&', quot: '"' })[e] ?? "'").replace(/\s+/g, ' ').trim().slice(0, 90) || `Camera ${id}`;
  return Number.isFinite(la) && Number.isFinite(lo) && (la || lo) ? [{ id: `c:${id}`, layer: 'cameras', name: n, lat: la, lon: lo, picture, size: 0.3, info: `A public road camera in ${city}: ${n}.` }] : [];
};
const text = async (get: Get, url: string): Promise<string> => {
  const r = await get(url, { headers: { 'user-agent': 'Jini/0.2 (https://github.com/SVJSimplify/JINI-fresh)' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered with error ${r.status}`);
  return r.text();
};
/** The road cameras of California send live pictures from here. */
const STREAM = /^https:\/\/wzmedia\.dot\.ca\.gov\/[\w./:-]+\.m3u8$/i;
const caltrans = (d: number, name: string, lat: number, lon: number): City => ({
  near: { name, lat, lon }, far: 160, host: /^https:\/\/cwwp2\.dot\.ca\.gov\//, credit: 'Caltrans',
  get: async (get) => {
    type C = { data: { cctv: { location: { locationName: string; nearbyPlace: string; longitude: string; latitude: string }; inService: string; imageData: { streamingVideoURL?: string; static: { currentImageURL: string } } } }[] };
    return (await json<C>(get, `https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${String(d).padStart(2, '0')}.json`)).data.flatMap(({ cctv: c }, i) => (c.inService === 'true' && c.imageData?.static?.currentImageURL ? mark(`ca${d}-${i}`, c.location.locationName, c.location.nearbyPlace || name, c.location.latitude, c.location.longitude, c.imageData.static.currentImageURL).map((m) => ((v) => (STREAM.test(v) ? { ...m, info: m.info.replace('A public', 'A live public'), film: { kind: 'hls' as const, src: v, live: true } } : m))(String(c.imageData.streamingVideoURL ?? '').replace(/^http:/, 'https:'))) : []));
  }
});
export const CAMERA_CITIES: City[] = [
  {
    near: { name: 'London', lat: 51.51, lon: -0.13 }, far: 200, host: /^https:\/\/s3-eu-west-1\.amazonaws\.com\/jamcams\.tfl\.gov\.uk\//, credit: 'TfL',
    get: async (get) => (await json<{ id: string; commonName: string; lat: number; lon: number; additionalProperties: { key: string; value: string }[] }[]>(get, 'https://api.tfl.gov.uk/Place/Type/JamCam')).flatMap((c) => ((p) => (p ? mark(c.id, c.commonName, 'London', c.lat, c.lon, p) : []))(c.additionalProperties.find((x) => x.key === 'imageUrl')?.value))
  },
  {
    near: { name: 'Singapore', lat: 1.35, lon: 103.82 }, far: 200, host: /^https:\/\/images\.data\.gov\.sg\//, credit: 'LTA Singapore',
    get: async (get) => ((await json<{ items: { cameras: { camera_id: string; image: string; location: { latitude: number; longitude: number } }[] }[] }>(get, 'https://api.data.gov.sg/v1/transport/traffic-images')).items[0]?.cameras ?? []).flatMap((c) => mark(`sg${c.camera_id}`, `Camera ${c.camera_id}`, 'Singapore', c.location.latitude, c.location.longitude, c.image))
  },
  {
    near: { name: 'Hong Kong', lat: 22.32, lon: 114.17 }, far: 120, host: /^https:\/\/tdcctv\.data\.one\.gov\.hk\//, credit: 'Hong Kong Transport Department / DATA.GOV.HK',
    get: async (get) => {
      const x = await text(get, 'https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml');
      const tag = (b: string, t: string) => new RegExp(`<${t}>\\s*([^<]*?)\\s*</${t}>`, 'i').exec(b)?.[1] ?? '';
      return [...x.matchAll(/<image>([^]*?)<\/image>/gi)].flatMap(([, b]) => ((key) => (/^[A-Z0-9]{1,32}$/.test(key) ? mark(`hk${key}`, tag(b!, 'description').replace(/\s*\[[A-Z0-9]+\]\s*$/, ''), 'Hong Kong', tag(b!, 'latitude'), tag(b!, 'longitude'), `https://tdcctv.data.one.gov.hk/${key}.JPG`) : []))(tag(b!, 'key').toUpperCase()));
    }
  },
  {
    near: { name: 'Toronto', lat: 43.67, lon: -79.39 }, far: 90, host: /^https:\/\/opendata\.toronto\.ca\/transportation\/tmc\/rescucameraimages\/CameraImages\//, credit: 'City of Toronto (Open Government Licence)',
    get: async (get) => {
      const t = (await text(get, 'https://opendata.toronto.ca/transportation/tmc/rescucameraimages/Data/tmcearthcameras.json')).trim();
      const r = JSON.parse(/^\w+\(([^]*)\)\s*;?$/.exec(t)?.[1] ?? t) as { Data?: Record<string, unknown>[] };
      return (r.Data ?? []).flatMap((c) => (/^\d{1,6}$/.test(String(c.Number)) ? mark(`to${String(c.Number)}`, c.Name, 'Toronto', c.Latitude, c.Longitude, `https://opendata.toronto.ca/transportation/tmc/rescucameraimages/CameraImages/loc${String(c.Number)}.jpg`) : []));
    }
  },
  {
    near: { name: 'Vancouver', lat: 49.26, lon: -123.0 }, far: 500, host: /^https:\/\/www\.drivebc\.ca\/images\//, credit: 'DriveBC (Open Government Licence)',
    get: async (get) => (await json<{ id: number; name: string; is_on: boolean; should_appear: boolean; location?: { coordinates?: number[] } }[]>(get, 'https://www.drivebc.ca/api/webcams/')).flatMap((c) => (c.is_on && c.should_appear && Number.isSafeInteger(c.id) ? mark(`bc${c.id}`, c.name, 'British Columbia', c.location?.coordinates?.[1], c.location?.coordinates?.[0], `https://www.drivebc.ca/images/${c.id}.jpg`) : []))
  },
  {
    near: { name: 'Calgary', lat: 51.05, lon: -114.07 }, far: 90, host: /^https:\/\/trafficcam\.calgary\.ca\//, credit: 'City of Calgary (Open Government Licence)',
    get: async (get) => (await json<{ camera_location?: string; camera_url?: { url?: string }; point?: { coordinates?: number[] } }[]>(get, 'https://data.calgary.ca/resource/k7p9-kppz.json?$limit=500')).flatMap((c) => ((u) => (/^https:\/\/trafficcam\.calgary\.ca\/[\w./-]+\.jpg$/i.test(u) ? mark(`cg${/([\w-]+)\.jpg$/i.exec(u)![1]}`, c.camera_location, 'Calgary', c.point?.coordinates?.[1], c.point?.coordinates?.[0], u) : []))(String(c.camera_url?.url ?? '').replace(/^http:/, 'https:')))
  },
  {
    near: { name: 'Norway', lat: 61.5, lon: 9.5 }, far: 1100, host: /^https:\/\/kamera\.atlas\.vegvesen\.no\/api\/images\//, credit: 'Statens vegvesen (NLOD)',
    get: async (get) => (await json<{ features: { geometry?: { coordinates?: number[] }; properties: Record<string, unknown> }[] }>(get, 'https://ogckart-sn1.atlas.vegvesen.no/ogc/features/v1/collections/datex_3_1:CctvSimple/items?f=application/geo%2Bjson&limit=5000')).features.flatMap(({ geometry: g, properties: p }) => {
      const id = String(p.cameraId ?? '');
      const works = String(p['status.stillImageAvailability'] ?? 'videoOrImagesAvailable') === 'videoOrImagesAvailable';
      return works && /^[\w-]{1,40}$/.test(id) ? mark(`no${id}`, [p.roadNumber, p.description].filter(Boolean).join(' '), 'Norway', g?.coordinates?.[1], g?.coordinates?.[0], `https://kamera.atlas.vegvesen.no/api/images/${id}`) : [];
    })
  },
  {
    near: { name: 'Iceland', lat: 64.9, lon: -18.6 }, far: 400, host: /^https:\/\/www\.vegagerdin\.is\/vgdata\/vefmyndavelar\//, credit: 'Vegagerðin (CC BY 4.0)',
    get: async (get) => (await json<{ Slod?: string; Breidd?: number; Lengd?: number; Myndavel?: string }[]>(get, 'https://gagnaveita.vegagerdin.is/api/vefmyndavelar2014_1')).flatMap((c) => ((u) => (/^https:\/\/www\.vegagerdin\.is\/vgdata\/vefmyndavelar\/[\w-]+\.jpe?g$/i.test(u) ? mark(`is${/([\w-]+)\.jpe?g$/i.exec(u)![1]}`, c.Myndavel, 'Iceland', c.Breidd, c.Lengd, u) : []))(String(c.Slod ?? '').replace(/^http:/, 'https:')))
  },
  {
    near: { name: 'Finland', lat: 62.5, lon: 25.5 }, far: 700, host: /^https:\/\/weathercam\.digitraffic\.fi\//, credit: 'Fintraffic',
    get: async (get) => (await json<{ features: { id: string; geometry: { coordinates: number[] }; properties: { name: string; presets: { id: string; inCollection: boolean }[] } }[] }>(get, 'https://tie.digitraffic.fi/api/weathercam/v1/stations')).features.flatMap((f) => ((p) => (p ? mark(f.id, f.properties.name.replace(/^[a-z]+\d*_/i, '').replace(/_/g, ' '), 'Finland', f.geometry.coordinates[1], f.geometry.coordinates[0], `https://weathercam.digitraffic.fi/${p.id}.jpg`) : []))(f.properties.presets.find((x) => x.inCollection)))
  },
  caltrans(7, 'Los Angeles', 34.05, -118.24),
  caltrans(4, 'San Francisco', 37.77, -122.42),
  caltrans(11, 'San Diego', 32.72, -117.16),
  caltrans(3, 'Sacramento', 38.58, -121.49),
  caltrans(12, 'Orange County', 33.72, -117.83),
  caltrans(8, 'San Bernardino', 34.11, -117.29),
  caltrans(6, 'Fresno', 36.74, -119.79),
  caltrans(10, 'Stockton', 37.96, -121.29)
];
export const CAMERA_NAMES = CAMERA_CITIES.map((c) => c.near.name);
/** Only a picture from one of these is ever fetched as a camera. */
export const isCamera = (url: string): boolean => CAMERA_CITIES.some((c) => c.host.test(url));

const lists = new WeakMap<Get, Map<string, { at: number; all: Promise<Mark[]> }>>();
/** The list of a city changes seldom, its pictures often. So the list is kept for half a day. */
function listOf(get: Get, c: City): Promise<Mark[]> {
  let l = lists.get(get);
  if (!l) lists.set(get, (l = new Map()));
  const old = l.get(c.near.name);
  if (old && Date.now() - old.at < 12 * 3600_000) return old.all;
  const all = c.get(get).then((m) => m.filter((x) => c.host.test(x.picture!)));
  l.set(c.near.name, { at: Date.now(), all });
  all.catch(() => l.delete(c.near.name));
  return all;
}
/** Cameras around these places, or some of every city. `spread`: over the whole city, and not the nearest ones. `films`: only those with moving pictures. */
export async function camerasAt(get: Get, places: Place[], most: number, spread = true, films = false): Promise<{ items: Mark[]; from: string }> {
  const wanted = places.length ? CAMERA_CITIES.filter((c) => places.some((p) => apart(p, c.near) < c.far)) : CAMERA_CITIES;
  const each = Math.ceil(most / Math.max(1, wanted.length));
  const got = (await Promise.all(wanted.map((c) => listOf(get, c).catch(() => [] as Mark[])))).map((g) => (films ? g.filter((m) => m.film) : g));
  const near = (m: Mark): number => Math.min(...places.map((p) => apart(p, m)));
  // The nearest ones, from whichever list.
  if (!spread && places.length) return { items: got.flat().map((m) => ({ m, d: near(m) })).sort((a, b) => a.d - b.d).slice(0, most).map((x) => x.m), from: wanted.filter((_, i) => got[i]!.length).map((c) => c.credit).join(', ') };
  const items = got.flatMap((g) => {
    if (g.length <= each) return g;
    return Array.from({ length: each }, (_, i) => g[Math.floor((i * g.length) / each)]!);
  });
  return { items, from: wanted.filter((_, i) => got[i]!.length).map((c) => c.credit).join(', ') };
}
