import { apart, type Get, type Mark, type Place } from './globe-layers.js';

/**
 * Cameras that send moving pictures. Three kinds: streams on YouTube, which are found by the name of the place; the road
 * cameras of California, whose list says where each stream is (globe-cameras.ts); and the webcams of Windy, for whoever
 * has a free key. Most of Windy's show the last day in a minute, and only some are live, so each says which it is.
 */
export interface Film {
  kind: 'hls' | 'youtube' | 'windy';
  /** The stream, the id of the video, or the page with the player. */
  src: string;
  live: boolean;
}
const YOU = 'https://www.youtube.com';
/** `sp`: only what is live now. */
export const liveSearch = (q: string): string => `${YOU}/results?search_query=${encodeURIComponent(q)}&sp=EgJAAQ%253D%253D&hl=en`;
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.2)', 'accept-language': 'en', cookie: 'SOCS=CAI' };

export interface Stream {
  id: string;
  title: string;
  by: string;
}
const said = (v: unknown): string => {
  const t = v as { simpleText?: string; content?: string; runs?: { text: string }[] } | undefined;
  return t?.simpleText ?? t?.content ?? t?.runs?.map((r) => r.text).join('') ?? '';
};
interface Lockup {
  title?: unknown;
  metadata?: { contentMetadataViewModel?: { metadataRows?: { metadataParts?: { text?: unknown }[] }[] } };
}
/** What is live, out of a page of results. YouTube has an older and a newer way of writing them. */
export function readStreams(html: string): Stream[] {
  const at = html.indexOf('ytInitialData = ');
  const from = html.indexOf('{', at);
  if (at < 0 || from < 0) return [];
  const to = html.indexOf(';</script>', from);
  let data: unknown;
  try {
    data = JSON.parse(html.slice(from, to < 0 ? undefined : to));
  } catch {
    return [];
  }
  const out = new Map<string, Stream>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object' || out.size >= 30) return;
    const { videoRenderer: r, lockupViewModel: l } = v as Record<string, Record<string, unknown> | undefined>;
    if (r && /^[\w-]{11}$/.test(String(r.videoId))) {
      // What has a length is over.
      if (!r.lengthText && /LIVE/.test(JSON.stringify([r.badges, r.thumbnailOverlays]))) out.set(String(r.videoId), { id: String(r.videoId), title: said(r.title), by: said(r.ownerText ?? r.longBylineText) });
    } else if (l && /^[\w-]{11}$/.test(String(l.contentId))) {
      const m = (l.metadata as { lockupMetadataViewModel?: Lockup } | undefined)?.lockupMetadataViewModel;
      if (/LIVE/.test(JSON.stringify(l.contentImage ?? ''))) out.set(String(l.contentId), { id: String(l.contentId), title: said(m?.title), by: said(m?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text) });
    } else for (const x of Object.values(v)) walk(x);
  };
  walk(data);
  return [...out.values()];
}
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const CAM = /\b(?:live ?-?cams?|web ?-?cams?|cams?|cameras?|cctv|live ?view|skyline|street ?view|city ?view|panorama|crossing|skycam|ptz)\b|ライブカメラ|定点/i;
const NOT = /\b(?:news|noticias|radio|music|lo-?fi|jazz|beats|gta|roblox|minecraft|simulator|game ?play|asmr|podcast|election|breaking|sermon|mass|debate|trading|crypto|bitcoin|cricket|football|match|walk(?:ing)?|driving|cab ?view|irl|tarot|slots?|casino|police scanner|sleep|study|relax(?:ing)?|replay|archive|departures|arrivals|radar)\b/i;
const LOOSE = new Set(['the', 'city', 'crossing', 'square', 'beach']);
/** Whether a stream is a camera that looks at this place, and how surely. */
export function fits(s: Stream, place: string): number {
  const t = plain(`${s.title} ${s.by}`);
  const all = plain(place.split(',')[0]!).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
  const words = all.filter((w) => !LOOSE.has(w));
  if (!words.length || !words.every((w) => t.includes(w)) || NOT.test(s.title)) return 0;
  // Venice Beach is not Venice.
  const other = !/beach/i.test(place) && words.some((w) => t.includes(`${w} beach`)) ? 2 : 0;
  return (CAM.test(s.title) ? 2 : 0) - other + (CAM.test(s.by) ? 1 : 0) + (all.every((w) => t.includes(w)) ? 0.5 : 0) + (/24 ?[/x] ?7|4k/i.test(s.title) ? 0.5 : 0);
}
const clean = (s: string): string => s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F]/gu, '').replace(/[【】[\]|｜]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** Streams from cameras at a place: those that may be shown outside YouTube. */
export async function streamsAt(get: Get, place: Place, most = 4): Promise<Mark[]> {
  const name = place.name.split(',')[0]!.trim();
  const r = await get(liveSearch(`${name} live cam`), { headers: HEAD, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`YouTube answered with error ${r.status}`);
  const found = readStreams(await r.text()).map((s) => ({ s, f: fits(s, name) })).filter((x) => x.f >= 1).sort((a, b) => b.f - a.f);
  // Not five times the same camera.
  const seen = new Set<string>();
  const one = found.map((x) => x.s).filter((s) => ((k) => !seen.has(k) && !!seen.add(k))(plain(clean(s.title)).slice(0, 40))).slice(0, most + 3);
  const may = await Promise.all(one.map((s) => get(`${YOU}/oembed?format=json&url=${encodeURIComponent(`${YOU}/watch?v=${s.id}`)}`, { signal: AbortSignal.timeout(6000) }).then((o) => o.ok, () => false)));
  return one.filter((_, i) => may[i]).slice(0, most).map((s, i) => stream(s, { ...place, name }, i));
}
/** As something on the globe. Nobody says where exactly each camera hangs, so they stand around the place. */
export const stream = (s: Stream, place: Place, i = 0): Mark => ({
  id: `c:yt${s.id}`, layer: 'cameras', name: clean(s.title) || place.name, lat: place.lat + (i ? 0.004 * Math.sin(i * 1.7) : 0), lon: place.lon + (i ? 0.004 * Math.cos(i * 1.7) : 0), size: 0.5,
  info: `A live camera in ${place.name}, by ${clean(s.by) || 'someone'} on YouTube.`, link: `${YOU}/watch?v=${s.id}`, film: { kind: 'youtube', src: s.id, live: true }
});

/** Whether a stream sends something now. Many cameras along the road are switched off, and their list does not say so. */
export async function runs(get: Get, src: string): Promise<boolean> {
  const read = async (u: string): Promise<string> => ((r) => (r.ok ? r.text() : ''))(await get(u, { signal: AbortSignal.timeout(3500) }));
  try {
    const all = await read(src);
    if (all.includes('#EXTINF')) return true;
    const next = all.startsWith('#EXTM3U') && all.split('\n').find((l) => l.trim() && !l.startsWith('#'));
    return !!next && (await read(new URL(next.trim(), src).href)).includes('#EXTINF');
  } catch {
    return false;
  }
}
/** The first few that are really there, in their order. */
export async function running(get: Get, marks: Mark[], most: number): Promise<Mark[]> {
  const on = await Promise.all(marks.map((m) => (m.film?.kind === 'hls' ? runs(get, m.film.src) : true)));
  return marks.filter((_, i) => on[i]).slice(0, most);
}

interface Windy {
  webcams?: { webcamId: number; title?: string; status?: string; location?: { latitude: number; longitude: number; city?: string }; player?: Record<string, unknown>; urls?: { detail?: string } }[];
}
const page = (v: unknown): string | undefined => {
  const o = v as { embed?: string; link?: string } | string | undefined;
  const u = typeof o === 'string' ? o : (o?.embed ?? o?.link ?? '');
  return /^https:\/\/webcams\.windy\.com\/[\w./?=&-]+$/.test(u) ? u : undefined;
};
export async function windyAt(get: Get, key: string, place: Place, most = 4): Promise<Mark[]> {
  const r = await get(`https://api.windy.com/webcams/api/v3/webcams?lang=en&limit=20&nearby=${place.lat.toFixed(4)},${place.lon.toFixed(4)},40&include=location,player,urls`, { headers: { 'x-windy-api-key': key }, signal: AbortSignal.timeout(10_000) });
  if (r.status === 401 || r.status === 403) throw new Error('Windy does not take this key');
  if (!r.ok) throw new Error(`Windy answered with error ${r.status}`);
  return ((JSON.parse(await r.text()) as Windy).webcams ?? [])
    .flatMap((c): Mark[] => {
      const live = page(c.player?.live);
      const src = live ?? page(c.player?.day);
      if (!src || !c.location || (c.status && c.status !== 'active')) return [];
      const detail = String(c.urls?.detail ?? '');
      return [{ id: `c:wy${c.webcamId}`, layer: 'cameras', name: String(c.title ?? '').slice(0, 80) || `Webcam ${c.webcamId}`, lat: c.location.latitude, lon: c.location.longitude, size: 0.4, info: `A webcam near ${c.location.city ?? place.name}, provided by windy.com. ${live ? 'It is live.' : 'It shows the last day in short.'}`, ...(/^https:\/\/www\.windy\.com\//.test(detail) && { link: detail }), film: { kind: 'windy', src, live: !!live } }];
    })
    .sort((a, b) => Number(b.film!.live) - Number(a.film!.live) || apart(place, a) - apart(place, b))
    .slice(0, most);
}

const kept = new WeakMap<Get, Map<string, { at: number; got: Promise<Mark[]> }>>();
/** Moving pictures from a place, wherever they come from. What was found is good for a quarter of an hour. */
export function filmsAt(get: Get, place: Place, windy?: string): Promise<Mark[]> {
  let k = kept.get(get);
  if (!k) kept.set(get, (k = new Map()));
  const id = `${place.name}|${place.lat.toFixed(2)}|${place.lon.toFixed(2)}|${windy ?? ''}`;
  const old = k.get(id);
  if (old && Date.now() - old.at < 15 * 60_000) return old.got;
  const got = Promise.all([streamsAt(get, place).catch(() => [] as Mark[]), windy ? windyAt(get, windy, place).catch(() => [] as Mark[]) : []]).then(([a, b]) => {
    // Nothing now may be something in a minute.
    if (!a.length && !b.length) k.delete(id);
    return [...a, ...b];
  });
  k.set(id, { at: Date.now(), got });
  return got;
}
/** Where one looks when no place was said. */
export const FAMOUS: Place[] = [
  { name: 'Shibuya', lat: 35.6595, lon: 139.7005 },
  { name: 'Times Square', lat: 40.758, lon: -73.9855 },
  { name: 'Venice', lat: 45.4371, lon: 12.3326 },
  { name: 'Los Angeles', lat: 34.05, lon: -118.24 }
];
