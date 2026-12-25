import { apart, json, type Get } from './globe-layers.js';
import { isPrivateUrl } from './tools/builtin.js';

/**
 * Photos taken on the street, nearest first, and the next one along the drive. From Panoramax and KartaView, which are
 * free, need no key, and may be shown with the name of who took them.
 *
 * How the two services are asked and their answers are read is taken from God's Eye View by Bilawal Sidhu
 * (src/layers/streetLevel/providers/panoramax and kartaview, commit 77cdafc; MIT, Copyright (c) 2026 Bilawal Sidhu),
 * carried over to TypeScript and cut down.
 */
export interface Photo {
  id: string;
  from: 'Panoramax' | 'KartaView';
  lat: number;
  lon: number;
  /** Where the camera looked, in degrees from north. */
  way?: number;
  /** All around, to look about in. */
  round: boolean;
  /** Milliseconds since 1970. */
  taken?: number;
  by?: string;
  licence: string;
  link: string;
  /** Metres from where was asked. */
  far?: number;
}
interface Known extends Photo {
  /** The picture, best first. */
  files: string[];
  drive?: string;
  index?: number;
  prev?: string;
  next?: string;
}

const PANORAMAX = 'https://api.panoramax.xyz/api';
const KARTAVIEW = 'https://api.kartaview.org/2.0';
const PAGE = 100;
const degree = (v: unknown): number | undefined => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : ((Number(v) % 360) + 360) % 360);
const time = (v: unknown): number | undefined => {
  const t = Date.parse(String(v ?? '').replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(?:\.\d+)?$/, '$1T$2Z'));
  return t > Date.UTC(1990, 0, 1) ? t : undefined;
};
/** Federated instances name these hosts themselves, so only what is out on the open internet counts. */
const open = (u: unknown): string | undefined => {
  try {
    const x = new URL(String(u));
    return x.protocol === 'https:' && !isPrivateUrl(x.href) ? x.href : undefined;
  } catch {
    return undefined;
  }
};

interface Item {
  id: string;
  collection?: string;
  geometry?: { coordinates?: unknown[] };
  properties?: Record<string, unknown> & { 'pers:interior_orientation'?: { field_of_view?: number } };
  assets?: Record<string, { href?: string }>;
  links?: { rel?: string; href?: string }[];
  providers?: { name?: string; roles?: string[] }[];
}
const LICENCES: Record<string, string> = { 'CC-BY-SA-4.0': 'CC BY-SA 4.0', 'CC-BY-4.0': 'CC BY 4.0', 'CC0-1.0': 'CC0', 'etalab-2.0': 'Licence Ouverte 2.0' };
export function fromPanoramax(i: Item): Known | undefined {
  const [lon, lat] = i.geometry?.coordinates ?? [];
  const p = i.properties ?? {};
  const files = [open(i.assets?.sd?.href)].filter((x): x is string => !!x);
  if (!i.id || typeof lat !== 'number' || typeof lon !== 'number' || !files.length) return undefined;
  const to = (rel: string) => i.links?.find((l) => l.rel === rel)?.href?.split(/[?#]/)[0]!.split('/').filter(Boolean).pop();
  // Some accounts are named by an e-mail address. That is not repeated.
  const by = [p['geovisio:producer'], ...(i.providers ?? []).filter((x) => x.roles?.includes('producer')).map((x) => x.name)].find((n): n is string => typeof n === 'string' && !!n.trim() && !/@/.test(n));
  const licence = String(p.license ?? '');
  return {
    id: `p:${i.id}`, from: 'Panoramax', lat, lon, way: degree(p['view:azimuth']), round: Number(p['pers:interior_orientation']?.field_of_view) >= 360, taken: time(p.datetime), by: by?.trim().slice(0, 60),
    licence: LICENCES[licence] ?? (/^(|proprietary|other)$/.test(licence) ? 'licence at the source' : licence.slice(0, 40)), link: `https://api.panoramax.xyz/#focus=pic&pic=${encodeURIComponent(i.id)}`, files, drive: i.collection, prev: to('prev'), next: to('next')
  };
}

type Record_ = Record<string, unknown>;
/** KartaView's own picture service, which also makes them smaller. Its storage cannot be reached directly. */
const small = (url: string, w: number, h: number): string => `https://cdn.kartaview.org/pr:sharp/rs:fit:${w}:${h}/${Buffer.from(url).toString('base64url')}`;
export function fromKartaView(r: Record_): Known | undefined {
  const [ml, mo] = [Number(r.matchLat), Number(r.matchLng)];
  const [lat, lon] = ml || mo ? [ml, mo] : [Number(r.lat), Number(r.lng)];
  if (!r.id || !Number.isFinite(lat) || !Number.isFinite(lon) || (!lat && !lon)) return undefined;
  const file = (path: string, url: string): string | undefined => {
    const u = /^storage\d+$/.test(String(r.storage ?? '')) && r[path] ? `https://${String(r.storage)}.openstreetcam.org/files/photo/${String(r[path])}` : String(r[url] ?? '');
    return /^https:\/\/storage\d+\.openstreetcam\.org\//.test(u) && !u.includes('{{') ? u : undefined;
  };
  const [full, view] = [file('filepathProc', 'fileurlProc'), file('filepathLTh', 'fileurlLTh')];
  // Of a round picture there is an unrolled one, or else only its front.
  const all = (r.projection === 'SPHERE' || Number(r.fieldOfView) >= 360) && /wrapped/.test(full ?? '');
  const files = [full, view].filter((x): x is string => !!x).map((u, i) => (all && !i ? small(u, 2048, 1024) : small(u, 1600, 1600)));
  if (!files.length) return undefined;
  const index = Number(r.sequenceIndex);
  return { id: `k:${String(r.id)}`, from: 'KartaView', lat, lon, way: degree(r.heading) || undefined, round: all, taken: time(r.shotDate) ?? time(r.dateAdded), licence: 'CC BY-SA 4.0', link: files[0]!.replace(/rs:fit:\d+:\d+\//, ''), files, drive: r.sequenceId === undefined || r.sequenceId === null ? undefined : String(r.sequenceId), index: Number.isFinite(index) ? index : undefined };
}

export class Street {
  private readonly known = new Map<string, Known>();
  private readonly pictures = new Map<string, string>();
  private readonly drives = new Map<string, Known[]>();
  constructor(private readonly get: Get) {}

  private ask<T>(url: string): Promise<T> {
    return json<T>(this.get, url, AbortSignal.timeout(12_000));
  }
  private async panoramax(p: { lat: number; lon: number }, m: number): Promise<Known[]> {
    const [dy, dx] = [m / 111_000, m / 111_000 / Math.max(0.1, Math.cos((p.lat * Math.PI) / 180))];
    const at = `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
    const box = [p.lon - dx, p.lat - dy, p.lon + dx, p.lat + dy].map((x) => x.toFixed(6)).join(',');
    // The first leaves out what looks away from the place, the second does not say which one is nearest. Together they do.
    const all = await Promise.allSettled([`place_position=${at}&place_distance=0-${m}&place_fov_tolerance=180&limit=10`, `bbox=${box}&limit=20`].map((q) => this.ask<{ features?: Item[] }>(`${PANORAMAX}/search?${q}`)));
    if (all.every((x) => x.status === 'rejected')) throw (all[0] as PromiseRejectedResult).reason;
    return all.flatMap((x) => (x.status === 'fulfilled' ? (x.value.features ?? []) : [])).flatMap((i) => fromPanoramax(i) ?? []);
  }
  private async kartaview(p: { lat: number; lon: number }, m: number): Promise<Known[]> {
    const r = await this.ask<{ result?: { data?: Record_[] } }>(`${KARTAVIEW}/photo/?lat=${p.lat.toFixed(6)}&lng=${p.lon.toFixed(6)}&zoomLevel=18&itemsPerPage=20&radius=${Math.min(500, m)}`);
    return (Array.isArray(r.result?.data) ? r.result.data : []).flatMap((x) => fromKartaView(x) ?? []);
  }
  private keep(k: Known): void {
    this.known.set(k.id, k);
    if (this.known.size > 600) this.known.delete(this.known.keys().next().value!);
  }

  /** The best photo around a spot whose file is really there: near, all around if there is one, and not too old. */
  async at(p: { lat: number; lon: number }, m = 400): Promise<Photo | undefined> {
    const got = await Promise.allSettled([this.panoramax(p, m), this.kartaview(p, m)]);
    if (got.every((x) => x.status === 'rejected')) throw new Error('The street photo services do not answer right now');
    const seen = new Set<string>();
    const all = got
      .flatMap((x) => (x.status === 'fulfilled' ? x.value : []))
      .filter((k) => !seen.has(k.id) && seen.add(k.id))
      .map((k) => ({ ...k, far: Math.round(apart(p, k) * 1000) }))
      .filter((k) => k.far <= m * 1.5)
      .sort((a, b) => a.far - (a.round ? 40 : 0) - (a.taken ?? 0) / 3e10 - (b.far - (b.round ? 40 : 0) - (b.taken ?? 0) / 3e10));
    for (const k of all.slice(0, 5)) {
      this.keep(k);
      if (await this.picture(k.id).catch(() => undefined)) return this.plain(k);
    }
    return undefined;
  }
  /** The one before or after it on the same drive. */
  async step(id: string, by: 1 | -1): Promise<Photo | undefined> {
    const k = this.known.get(id);
    if (!k) return undefined;
    const next = k.from === 'Panoramax' ? await this.item(by > 0 ? k.next : k.prev) : await this.along(k, by);
    if (!next) return undefined;
    this.keep(next);
    await this.picture(next.id);
    // KartaView's compass often says nothing. On a drive, one looks where one goes.
    if (k.from === 'KartaView' && next.way === undefined) next.way = bearing(by > 0 ? k : next, by > 0 ? next : k);
    return this.plain(next);
  }
  private async item(id?: string): Promise<Known | undefined> {
    if (!id) return undefined;
    const old = this.known.get(`p:${id}`);
    if (old) return old;
    const i = (await this.ask<{ features?: Item[] }>(`${PANORAMAX}/search?ids=${encodeURIComponent(id)}&limit=1`)).features?.[0];
    return i && fromPanoramax(i);
  }
  private async along(k: Known, by: 1 | -1): Promise<Known | undefined> {
    if (!k.drive || k.index === undefined) return undefined;
    const want = (l?: Known[]) => l?.filter((x) => (x.index! - k.index!) * by > 0).sort((a, b) => (a.index! - b.index!) * by)[0];
    const near = Math.floor(k.index / PAGE) + 1;
    for (const page of [near, near + by]) {
      if (page < 1) continue;
      const key = `${k.drive} ${page}`;
      let l = this.drives.get(key);
      if (!l) {
        const r = await this.ask<{ result?: { data?: Record_[] } }>(`${KARTAVIEW}/sequence/${encodeURIComponent(k.drive)}/photos?page=${page}&itemsPerPage=${PAGE}`);
        l = (Array.isArray(r.result?.data) ? r.result.data : []).flatMap((x) => fromKartaView({ sequenceId: k.drive, ...x }) ?? []).filter((x) => x.index !== undefined);
        this.drives.set(key, l);
        if (this.drives.size > 12) this.drives.delete(this.drives.keys().next().value!);
      }
      const x = want(l);
      if (x) return x;
    }
    return undefined;
  }
  /** The picture itself, for a photo that was found here. */
  async picture(id: string): Promise<string> {
    const had = this.pictures.get(id);
    if (had) return had;
    for (const u of this.known.get(id)?.files ?? []) {
      const r = await this.get(u, { headers: { 'user-agent': 'Jini/0.2 (https://github.com/SVJSimplify/JINI-fresh)' }, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
      if (!r?.ok || !r.arrayBuffer) continue;
      const b = Buffer.from(await r.arrayBuffer());
      const kind = b[0] === 0xff && b[1] === 0xd8 ? 'jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : '';
      if (!kind || b.length > 8_000_000) continue;
      const out = `data:image/${kind};base64,${b.toString('base64')}`;
      this.pictures.set(id, out);
      if (this.pictures.size > 10) this.pictures.delete(this.pictures.keys().next().value!);
      return out;
    }
    throw new Error('That photo is not there any more');
  }
  private plain({ files: _f, drive: _d, index: _i, prev: _p, next: _n, ...k }: Known): Photo {
    return k;
  }
}
const RAD = Math.PI / 180;
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const d = (b.lon - a.lon) * RAD;
  return (Math.atan2(Math.sin(d) * Math.cos(b.lat * RAD), Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(d)) / RAD + 360) % 360;
}
/** Google's own Street View, on Google's own page: free, without a key, and nothing of it in Jini. */
export const googleStreet = (p: { lat: number; lon: number; way?: number }): string => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat.toFixed(6)}%2C${p.lon.toFixed(6)}${p.way === undefined ? '' : `&heading=${Math.round(p.way > 180 ? p.way - 360 : p.way)}`}`;
