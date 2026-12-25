import { CITIES, cityOf } from './globe-cities.js';
import { apart, json, type Get, type Place } from './globe-layers.js';

/**
 * Finds any place by its name: a landmark, a street, a lake, a village, or a point given in degrees.
 *
 * How a hit is picked and framed is taken from God's Eye View by Bilawal Sidhu (src/keylessGeocoder.js, src/locations.js
 * and src/data/placeNames.js, commit 77cdafc; MIT, Copyright (c) 2026 Bilawal Sidhu), carried over to TypeScript and cut
 * down. Its rules were made against the live service, and each of them is there because something went wrong without it.
 * The service is Photon by komoot, on data of OpenStreetMap.
 */
export interface Hit extends Place {
  /** With what it lies in: "Charminar, Hyderabad, Telangana, India". */
  label: string;
  /** What kind of thing it is, for a person. */
  what: string;
  /** How much one should see across, in km. */
  km: number;
  /** Its name is what was asked for, not merely something like it. */
  sure: boolean;
  /** A shop, an office or a single house. Nobody means those by "show me ..." alone. */
  small: boolean;
  /** Others by that name, for when the wrong one was meant. */
  others?: string[];
}
interface Feature {
  geometry?: { type: string; coordinates: [number, number] };
  properties: { name?: string; street?: string; housenumber?: string; district?: string; city?: string; county?: string; state?: string; country?: string; countrycode?: string; osm_key?: string; osm_value?: string; type?: string; extent?: number[] };
}
type Kind = 'country' | 'region' | 'city' | 'part' | 'street' | 'area' | 'spot';

const FOLD: Record<string, string> = { ß: 'ss', ø: 'o', æ: 'ae', ł: 'l', đ: 'd', ı: 'i', œ: 'oe', þ: 'th' };
/** Without case, Latin accents and signs. Other scripts keep their marks: "कुल" is not "काली". */
export const fold = (s: unknown): string =>
  String(s ?? '').toLowerCase().replace(/[ßøæłđıœþ]/g, (c) => FOLD[c]!).normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const bare = (s: unknown): string => fold(s).replace(/^the /, '');

const TYPES: Record<string, Kind> = { country: 'country', state: 'region', county: 'region', city: 'city', district: 'part', locality: 'city', street: 'street' };
/** A town square counts as "locality" there, and would be shown as if it were a city. */
const TAGS: Record<string, Kind> = {
  'leisure=park': 'area', 'leisure=nature_reserve': 'area', 'leisure=garden': 'area', 'leisure=stadium': 'area', 'boundary=national_park': 'area', 'boundary=protected_area': 'area', 'tourism=zoo': 'area', 'tourism=theme_park': 'area', 'amenity=university': 'area', 'amenity=college': 'area',
  'amenity=grave_yard': 'area', 'aeroway=aerodrome': 'area', 'shop=mall': 'area', 'place=city': 'city', 'place=town': 'city', 'place=village': 'city', 'place=island': 'area', 'place=region': 'region', 'place=suburb': 'part', 'place=neighbourhood': 'part', 'place=quarter': 'part', 'place=borough': 'part', 'place=square': 'spot'
};
const AREAS = new Set(['natural', 'water', 'waterway', 'landuse']);
/** From top to bottom, in km, when the size is not known. */
const SEEN: Record<Kind, number> = { country: 2600, region: 500, city: 32, part: 7, street: 1.8, area: 5, spot: 1.1 };
const WORD: Record<Kind, string> = { country: 'country', region: 'region', city: 'town', part: 'part of town', street: 'street', area: 'area', spot: 'place' };
/** What stands in for the place itself is a settlement: "Paris, France" is the city, not a café by that name in Lyon. */
const SETTLED = new Set(['place', 'boundary']);
const SHORT: Record<string, string> = { US: 'usa', GB: 'uk', AE: 'uae' };

function kindOf(p: Feature['properties']): Kind {
  const tag = TAGS[`${p.osm_key}=${p.osm_value}`];
  if (tag) return tag;
  if (AREAS.has(p.osm_key ?? '')) return 'area';
  if (p.osm_key === 'highway') return 'street';
  return TYPES[p.type ?? ''] ?? 'spot';
}
/** Photon gives west, north, east, south. */
function span(p: Feature['properties'], at: { lat: number; lon: number }, kind: Kind): number | undefined {
  const [w, n, e, s] = p.extent ?? [];
  if (![w, n, e, s].every((x) => typeof x === 'number' && Number.isFinite(x)) || w! > e!) return undefined;
  const [tall, wide] = [apart({ lat: s!, lon: at.lon }, { lat: n!, lon: at.lon }), apart({ lat: at.lat, lon: w! }, { lat: at.lat, lon: e! })];
  const across = Math.hypot(tall, wide);
  // The box of Tokyo reaches a thousand km out into the sea, because islands belong to it. Then the place is not in its middle.
  const off = apart(at, { lat: (n! + s!) / 2, lon: (w! + e!) / 2 });
  if (kind !== 'country' && across > 300 && off > across * 0.15) return 40;
  // A river is longer than anybody wants to see at once.
  if (p.osm_key === 'waterway') return 60;
  return Math.max(tall * 1.35, wide * 0.95);
}
function labelOf(p: Feature['properties']): string {
  const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ');
  const out = [name];
  for (const x of [p.district, p.city, p.state, p.country]) if (x && !out.includes(x)) out.push(x);
  return out.filter(Boolean).join(', ');
}
const near = (p: { lat: number; lon: number }, country?: string) => {
  const all = CITIES.filter((c) => !country || c.country === country);
  return (all.length ? all : CITIES).reduce((a, b) => (apart(p, b) < apart(p, a) ? b : a));
};
function hitOf(f: Feature | undefined, asked: string, others: Feature[] = []): Hit | undefined {
  const c = f?.geometry?.type === 'Point' ? f.geometry.coordinates : undefined;
  if (!f || !c || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[1]) > 90 || Math.abs(c[0]) > 180) return undefined;
  const p = f.properties;
  const kind = kindOf(p);
  const at = { lat: c[1], lon: c[0] };
  const label = labelOf(p);
  const name = p.name || label.split(', ')[0] || asked;
  const [mine, head] = [bare(name), bare(asked.split(',')[0])];
  const least = { country: 200, region: 40, city: 9, part: 2.5, street: 0.8, area: 1.2, spot: 1.1 }[kind];
  const size = span(p, at, kind);
  const small = kind === 'spot' && /^(shop|office|craft|building|amenity|highway|leisure|club|healthcare)$/.test(p.osm_key ?? '');
  return {
    name, ...at, country: p.country, tz: near(at, p.country).tz, label, small,
    what: kind === 'spot' || kind === 'area' ? (p.osm_value && p.osm_value !== 'yes' ? p.osm_value.replace(/_/g, ' ') : 'place') : WORD[kind],
    km: Math.min(6000, Math.max(least, size ?? SEEN[kind])),
    sure: mine === head || mine.startsWith(`${head} `) || head.startsWith(`${mine} `) || [name, p.city, p.state, p.country].map(bare).join(' ').includes(head),
    others: others.filter((o) => o !== f).map((o) => labelOf(o.properties)).filter((l, i, a) => l && l !== label && a.indexOf(l) === i).slice(0, 3)
  };
}

/** The one whose name leads with what was asked: "Hue" is Huế, not Nguyen Hue Road. */
function lead(all: Feature[], target: string, loose = false): Feature | undefined {
  if (!target) return undefined;
  const names = all.map((f) => [f, bare(f.properties.name)] as const);
  return names.find(([, n]) => n === target)?.[0] ?? names.find(([, n]) => n.startsWith(`${target} `))?.[0] ?? (loose ? names.find(([, n]) => n.includes(target))?.[0] : undefined);
}
/** "Paris, Texas" is also what a pub in Budapest is called. So where each one lies is looked at, not only its name. */
function inside(all: Feature[], query: string): Feature | undefined {
  const [head, ...rest] = query.split(',');
  const [name, region] = [bare(head), fold(rest.join(' '))];
  if (!name || !region) return undefined;
  const fits = all.filter(({ properties: p }) => {
    const n = bare(p.name);
    if (n !== name && !n.startsWith(`${name} `)) return false;
    const where = ` ${fold([p.district, p.city, p.county, p.state, p.country, p.countrycode, SHORT[(p.countrycode ?? '').toUpperCase()]].join(' '))} `;
    return region.split(' ').every((w) => where.includes(` ${w} `));
  });
  const exact = fits.filter((f) => bare(f.properties.name) === name);
  return exact.find((f) => SETTLED.has(f.properties.osm_key ?? '')) ?? exact[0] ?? fits[0];
}

const PHOTON = 'https://photon.komoot.io';
/** When it did not answer a moment ago, nobody waits long for it again. */
const silent = new WeakMap<Get, number>();
async function ask(get: Get, path: string, p: Record<string, string | number>): Promise<Feature[]> {
  const q = new URLSearchParams(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])));
  const r = await json<{ features?: Feature[] }>(get, `${PHOTON}/${path}?${q}`, AbortSignal.timeout(Date.now() < (silent.get(get) ?? 0) ? 2500 : 6000)).catch((e: unknown) => {
    silent.set(get, Date.now() + 60_000);
    throw e;
  });
  silent.delete(get);
  return (r.features ?? []).filter((f) => f?.geometry && f.properties);
}

/** "17.3616, 78.4747", also with N and E, or with degrees. */
export function degrees(s: string): { lat: number; lon: number } | undefined {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*°?\s*(?:degrees\s*)?(n(?:orth)?|s(?:outh)?)?[\s,;]+(-?\d{1,3}(?:\.\d+)?)\s*°?\s*(?:degrees\s*)?(e(?:ast)?|w(?:est)?)?\s*$/i.exec(s);
  if (!m || (!m[2] && !m[1]!.includes('.') && !m[3]!.includes('.'))) return undefined;
  const [lat, lon] = [Number(m[1]) * (/^s/i.test(m[2] ?? '') ? -1 : 1), Number(m[3]) * (/^w/i.test(m[4] ?? '') ? -1 : 1)];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : undefined;
}

const airports = (tag: string) => tag.startsWith('aeroway:');
/** Only what a town has one or a few of. "Hyde Park" is a name, and no park of Hyde. */
const kindOfPlace = (q: string) => KINDS.find(([r, tag]) => /^(?:railway|aeroway):/.test(tag) && r.test(fold(q)));
/** "Hyderabad railway station" is no name: it is the station of Hyderabad, whatever it is called, and not one in Pakistan that is. */
async function oneOf(get: Get, q: string, by?: { lat: number; lon: number }): Promise<Hit | undefined> {
  const kind = kindOfPlace(q);
  const word = kind && `(?:international |domestic |main )?(?:${kind[0].source})`;
  const town = kind && bare(q.replace(/,/g, ' ')).replace(new RegExp(`^${word} | ${word}$`), '').trim();
  if (!kind || !town || town === bare(q)) return undefined;
  // The town first. An airport is seldom in it by address, but it is always near it.
  const known = cityOf(town);
  const t = known && (!by || apart(by, known) < 800) ? known : await findPlace(get, town, by);
  if (!t) return undefined;
  const near = (f: Feature) => apart(t, { lat: f.geometry!.coordinates![1]!, lon: f.geometry!.coordinates![0]! }) < 70;
  // In plain words, and picked here. Narrowed down by the service itself, "Tokyo" and "stations" was so much work that it stopped answering.
  const what = airports(kind[1]) ? 'airport' : 'station';
  const look = async (q: string) => (await ask(get, 'api/', { q, limit: 30, lang: 'en', lat: t.lat.toFixed(3), lon: t.lon.toFixed(3) })).filter((f) => near(f) && f.properties.osm_key === kind[1].split(':')[0] && f.properties.osm_value === kind[1].split(':')[1]);
  const named = (all: Feature[]) => all.find((x) => bare(x.properties.name) === town) ?? all.find((x) => bare(x.properties.name).startsWith(`${town} `));
  let its = await look(`${town} ${what}`);
  let f = named(its);
  if (!f && what === 'station') f = named((its = await ask(get, 'reverse', { lat: t.lat.toFixed(5), lon: t.lon.toFixed(5), radius: 8, limit: 30, lang: 'en', osm_tag: kind[1] })));
  // An airport may be called after anybody. The one near the town is meant, and of several the international one.
  if (!f && what === 'airport') f = (its = [...its, ...(await look('international airport'))]).find((x) => /\binternational\b/i.test(x.properties.name ?? '')) ?? its.find((x) => x.properties.name);
  const h = hitOf(f, q, its);
  return h && { ...h, sure: true };
}

/** `by`: where one is looking. It decides which one of several is meant, never what counts as a hit. */
export async function findPlace(get: Get, said: string, by?: { lat: number; lon: number }): Promise<Hit | undefined> {
  const at = degrees(said);
  if (at) return (await whatIsAt(get, at).catch(() => undefined)) ?? { ...at, name: `${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}`, label: `${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}`, what: 'place', km: 1.5, sure: true, small: false, tz: near(at).tz };
  // "The Eiffel Tower in Paris" is said, "Eiffel Tower, Paris" is found.
  const q = said.trim().replace(/^the\s+/i, '').replace(/\s+(?:in|at|near)\s+(?=\S+(?:\s+\S+){0,3}$)/i, ', ');
  const whole = bare(q);
  if (!whole) return undefined;
  const base = { q, limit: 8, lang: 'en' };
  if (by) {
    const here = await ask(get, 'api/', { ...base, lat: by.lat.toFixed(3), lon: by.lon.toFixed(3) }).catch(() => []);
    const f = q.includes(',') ? inside(here, q) : lead(here, whole);
    const h = hitOf(f, q, here);
    if (h && (!kindOfPlace(q) || (h.sure && apart(by, h) < 300 && f!.properties.osm_key !== 'highway'))) return h;
  }
  const own = await oneOf(get, q, by).catch(() => undefined);
  if (own) return own;
  const all = await ask(get, 'api/', base);
  const head = bare(q.split(',')[0]);
  const f = inside(all, q) ?? lead(all, head, true);
  if (f) return hitOf(f, q, all);
  const words = bare(q.replace(/,/g, ' ')).split(' ');
  const first = hitOf(all[0], q, all);
  if (first && ` ${bare(first.label)} `.includes(` ${words[0]} `)) return first;
  // One says more than the map knows, or speech writes the end down wrong: "Charminar Hyderabad old city" is no road in
  // the old city of Bidar. What it leads with has to be there, so the first words are asked for alone.
  for (let n = words.length - 1; n >= Math.max(1, words.length - 3); n--) {
    const less = await ask(get, 'api/', { ...base, q: words.slice(0, n).join(' ') }).catch(() => []);
    const hit = less.find((x) => `${words.join(' ')} `.startsWith(`${bare(x.properties.name) || '-'} `)) ?? (first ? undefined : less[0]);
    const h = hitOf(hit, q, less);
    // Something else said has to fit too: the city of Huế is not the "Hue Mountain Lodge".
    const where = h && ` ${bare(h.label.slice(h.name.length))} `;
    if (h) return { ...h, sure: h.sure && words.slice(1).some((w) => where!.includes(` ${w} `)) };
  }
  return first;
}

/** What stands at a spot. */
export async function whatIsAt(get: Get, p: { lat: number; lon: number }): Promise<Hit | undefined> {
  const [f] = await ask(get, 'reverse', { lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), limit: 1, lang: 'en' });
  const h = hitOf(f, f?.properties.name ?? '');
  return h && { ...h, lat: p.lat, lon: p.lon, km: Math.min(h.km, 1.5), sure: true };
}

const KINDS: [RegExp, string, string][] = [
  [/coffee|caf[eé]s?/, 'amenity:cafe', 'cafes'], [/restaurants?|food|eat|dinner|lunch/, 'amenity:restaurant', 'restaurants'], [/hospitals?/, 'amenity:hospital', 'hospitals'], [/pharmac|medical (?:shop|store)|chemist/, 'amenity:pharmacy', 'pharmacies'], [/\batms?\b|cash ?machine/, 'amenity:atm', 'cash machines'], [/\bbanks?\b/, 'amenity:bank', 'banks'],
  [/petrol|gas station|fuel/, 'amenity:fuel', 'petrol stations'], [/charging|charger/, 'amenity:charging_station', 'charging stations'], [/hotels?/, 'tourism:hotel', 'hotels'], [/supermarkets?|grocer/, 'shop:supermarket', 'supermarkets'], [/malls?/, 'shop:mall', 'malls'], [/parks?\b(?!ing)/, 'leisure:park', 'parks'], [/parking/, 'amenity:parking', 'car parks'],
  [/(?:metro|train|railway|subway) ?stations?|stations?/, 'railway:station', 'stations'], [/bus ?stops?/, 'highway:bus_stop', 'bus stops'], [/airports?/, 'aeroway:aerodrome', 'airports'], [/museums?/, 'tourism:museum', 'museums'], [/cinemas?|movie theat/, 'amenity:cinema', 'cinemas'], [/gyms?/, 'leisure:fitness_centre', 'gyms'], [/schools?/, 'amenity:school', 'schools'], [/universit|colleges?/, 'amenity:university', 'universities'],
  [/police/, 'amenity:police', 'police stations'], [/temples?|mosques?|church(?:es)?|gurdwaras?/, 'amenity:place_of_worship', 'places of worship'], [/toilets?|restrooms?/, 'amenity:toilets', 'toilets'], [/beach(?:es)?/, 'natural:beach', 'beaches'], [/sights?|attractions?|tourist (?:places|spots)/, 'tourism:attraction', 'sights'], [/\bbars?\b|pubs?/, 'amenity:bar', 'bars']
];
export const kindWord = (what: string): string | undefined => KINDS.find(([r]) => r.test(what.toLowerCase()))?.[2];
/** Cafés, cash machines and the like around a place, the nearest first. As far as somebody has put them on OpenStreetMap. */
export async function around(get: Get, what: string, p: { lat: number; lon: number }, km = 6): Promise<(Hit & { far: number })[]> {
  const kind = KINDS.find(([r]) => r.test(what.toLowerCase()));
  const at = { lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), lang: 'en' };
  const wide = kind && airports(kind[1]);
  const all = wide ? await ask(get, 'api/', { ...at, q: 'airport', limit: 20, osm_tag: kind[1] }) : kind ? await ask(get, 'reverse', { ...at, radius: km, limit: 20, osm_tag: kind[1] }) : await ask(get, 'api/', { ...at, q: what, limit: 20 });
  const seen = new Set<string>();
  return all
    .flatMap((f) => (f.properties.name ? (hitOf(f, f.properties.name) ?? []) : []))
    .map((h) => ({ ...h, far: apart(p, h) }))
    .filter((h) => h.far < (wide ? 90 : km) && !seen.has(h.name) && seen.add(h.name))
    .sort((a, b) => a.far - b.far)
    .slice(0, 14);
}

export interface Way {
  path: [number, number][];
  km: number;
  minutes: number;
}
/** The way by car, along the streets. */
export async function wayBetween(get: Get, a: { lat: number; lon: number }, b: { lat: number; lon: number }): Promise<Way | undefined> {
  const r = await json<{ routes?: { duration: number; distance: number; geometry: { coordinates: [number, number][] } }[] }>(get, `https://router.project-osrm.org/route/v1/driving/${a.lon.toFixed(5)},${a.lat.toFixed(5)};${b.lon.toFixed(5)},${b.lat.toFixed(5)}?overview=simplified&geometries=geojson`, AbortSignal.timeout(12_000));
  const w = r.routes?.[0];
  if (!w?.geometry?.coordinates?.length) return undefined;
  const c = w.geometry.coordinates;
  const step = Math.max(1, Math.ceil(c.length / 700));
  return { path: c.filter((_, i) => i % step === 0 || i === c.length - 1).map(([x, y]) => [y, x]), km: w.distance / 1000, minutes: w.duration / 60 };
}
