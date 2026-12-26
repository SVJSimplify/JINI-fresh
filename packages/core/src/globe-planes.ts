import type { Get } from './globe-layers.js';

/**
 * Where the planes come from: four free networks that hear different parts of the world, each with its own limit. Two may be
 * asked every second and the other two only a few hundred times a day, which at one question every four seconds is gone in
 * half an hour. So a place is asked everywhere once, and then only where it is heard best: the open ones often, the measured
 * ones now and then. In between, the window lets every plane fly on by its own speed and heading.
 */
export interface Plane {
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
type NetId = 'live' | 'fi' | 'lol' | 'sky';
interface Net {
  id: NetId;
  /** So long between two questions, in ms. */
  gap: number;
  /** So many questions a day. */
  day?: number;
  near(lat: number, lon: number, nm: number): string;
  read(x: unknown): Plane[];
}
const UA = 'Jini/0.2 (https://github.com/SVJSimplify/JINI-fresh)';
const readsb = (x: unknown): Plane[] => ((o) => o.ac ?? o.aircraft ?? [])(x as { ac?: Plane[]; aircraft?: Plane[] });
/** OpenSky writes a plane as a row, in metres and metres a second. */
const rows = (x: unknown): Plane[] => {
  const s = x as { time?: number; states?: unknown[][] | null };
  return (s.states ?? []).flatMap((r) => {
    const [hex, call, , at, , lon, lat, alt, ground, fast, way, up] = r as [string, string | null, string, number | null, number, number | null, number | null, number | null, boolean, number | null, number | null, number | null];
    return typeof lat === 'number' && typeof lon === 'number' ? [{ hex, flight: call ?? undefined, lat, lon, alt_baro: ground ? ('ground' as const) : (alt ?? 0) / 0.3048, gs: (fast ?? 0) * 1.94384, track: way ?? 0, baro_rate: (up ?? 0) * 196.85, seen_pos: Math.max(0, (s.time ?? Date.now() / 1000) - (at ?? 0)) }] : [];
  });
};
const NETS: Record<NetId, Net> = {
  live: { id: 'live', gap: 1100, near: (a, o, n) => `https://api.airplanes.live/v2/point/${a}/${o}/${n}`, read: readsb },
  fi: { id: 'fi', gap: 1100, near: (a, o, n) => `https://opendata.adsb.fi/api/v3/lat/${a}/lon/${o}/dist/${n}`, read: readsb },
  lol: { id: 'lol', gap: 250, day: 480, near: (a, o, n) => `https://api.adsb.lol/v2/lat/${a}/lon/${o}/dist/${n}`, read: readsb },
  sky: {
    id: 'sky', gap: 5000, day: 380, read: rows,
    near: (a, o, n) => {
      const [h, w] = [n / 60, n / 60 / Math.max(0.2, Math.cos((a * Math.PI) / 180))];
      const f = (v: number) => v.toFixed(1);
      return `https://opensky-network.org/api/states/all?lamin=${f(Math.max(-90, a - h))}&lomin=${f(Math.max(-180, o - w))}&lamax=${f(Math.min(90, a + h))}&lomax=${f(Math.min(180, o + w))}`;
    }
  }
};
const IDS = Object.keys(NETS) as NetId[];
const FREE: NetId[] = ['live', 'fi'];

interface State {
  turn: Promise<void>;
  rest: number;
  wrong: number;
  used: number;
  day: string;
}
const fresh = (): State => ({ turn: Promise.resolve(), rest: 0, wrong: 0, used: 0, day: '' });
let nets = Object.fromEntries(IDS.map((i) => [i, fresh()])) as Record<NetId, State>;
let key = '';
/** A free key of the user's own for adsb.lol: twice as many questions a day. */
export function setFlightKey(k: string): void {
  key = k;
  Object.assign(nets.lol, { rest: 0, wrong: 0 });
}
const today = (): string => new Date().toISOString().slice(0, 10);
const most = (id: NetId): number => (id === 'lol' && key ? 960 : (NETS[id].day ?? Infinity));
function can(id: NetId): boolean {
  const s = nets[id];
  if (s.day !== today()) (s.day = today()), (s.used = 0);
  return Date.now() >= s.rest && s.used < most(id);
}
export const spent = (id: NetId): boolean => nets[id].used >= most(id) || nets[id].rest - Date.now() > 5 * 60_000;

/** One question, in its turn. A network that says "too many" is left alone, longer each time. */
async function ask(get: Get, id: NetId, url: string, ms = 9000): Promise<unknown> {
  const s = nets[id];
  if (!can(id)) throw new Error('It rests');
  s.used++;
  const mine = s.turn;
  let done = (): void => undefined;
  s.turn = new Promise((r) => (done = r));
  await mine;
  // The next one waits its gap, however this one goes.
  setTimeout(done, NETS[id].gap).unref?.();
  try {
    const r = await get(url, { headers: { 'user-agent': UA, 'accept-language': 'en', ...(id === 'lol' && key ? { 'x-api-key': key } : {}) }, signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw Object.assign(new Error(`${new URL(url).hostname} answered with error ${r.status}`), { status: r.status });
    const x = JSON.parse(await r.text()) as unknown;
    s.wrong = 0;
    return x;
  } catch (e) {
    const status = (e as { status?: number }).status ?? 0;
    const full = [401, 402, 403, 420, 429].includes(status);
    s.wrong++;
    // The measured ones say it when the day is used up, also by somebody else on the same connection.
    s.rest = Math.max(s.rest, Date.now() + (full ? (NETS[id].day ? 30 : 1) * 60_000 : 8000) * Math.min(8, 2 ** (s.wrong - 1)));
    throw e;
  }
}

interface Cell {
  /** What each network said last, and when. */
  got: Map<NetId, { at: number; list: Plane[] }>;
  asked: Map<NetId, number>;
  since: number;
  seen: number;
}
const cells = new Map<string, Cell>();
/** Older than this, nobody knows where a plane is. */
const KEEP = 150_000;
/** Forgets everything. For tests. */
export const forgetPlanes = (): void => {
  nets = Object.fromEntries(IDS.map((i) => [i, fresh()])) as Record<NetId, State>;
  key = '';
  cells.clear();
  lists.clear();
  lately.clear();
};

/** How long an answer of this network is good for at this place, in ms. */
function every(c: Cell, id: NetId): number {
  const n = (i: NetId): number => c.got.get(i)?.list.length ?? 0;
  const open = Math.max(n('live'), n('fi'));
  if (FREE.includes(id)) {
    const best = n('live') >= n('fi') ? 'live' : 'fi';
    if (open < 1) return 45_000;
    return id === best ? 4500 : n(id) > open * 0.7 ? 20_000 : 90_000;
  }
  const s = nets[id];
  // A measured one is worth its questions only where it hears clearly more than the open ones.
  const other = id === 'lol' ? open : Math.max(open, spent('lol') ? 0 : n('lol'));
  if (!n(id) && !other) return 60_000;
  if (n(id) <= other * 1.25 + (other ? 1 : 0)) return 10 * 60_000;
  const left = 1 - s.used / most(id);
  const first = Date.now() - c.since < 3 * 60_000;
  return (left > 0.5 ? (first ? 12 : 25) : left > 0.2 ? 40 : 90) * 1000;
}
function merged(c: Cell): Plane[] {
  const best = new Map<string, Plane>();
  for (const { at, list } of c.got.values()) {
    const old = (Date.now() - at) / 1000;
    for (const p of list) {
      const age = (p.seen_pos ?? 0) + old;
      if (age * 1000 > KEEP) continue;
      const id = p.hex.replace('~', '').toLowerCase();
      const was = best.get(id);
      // The newest place, and what only one of them knows: its type and its number.
      if (!was || age < was.seen_pos!) best.set(id, { ...was, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== '')), hex: id, seen_pos: age } as Plane);
      else best.set(id, { ...p, ...Object.fromEntries(Object.entries(was).filter(([, v]) => v !== undefined && v !== '')) } as Plane);
    }
  }
  return [...best.values()];
}

/** Nobody could be asked, or only those who hear nothing there. */
export class NoAnswer extends Error {
  constructor(readonly full: boolean) {
    super(full ? 'full' : 'busy');
  }
}
/** The planes around a place, from everybody who hears them. */
export async function planesNear(get: Get, lat: number, lon: number, nm: number): Promise<Plane[]> {
  // A little to the side makes no difference to a plane, and moving the globe a bit is then no new question.
  const [a, o] = [Number(lat.toFixed(1)), Number(lon.toFixed(1))];
  const n = Math.min(250, Math.ceil((nm + 5) / 10) * 10);
  const id = `${a} ${o} ${n}`;
  const now = Date.now();
  let c = cells.get(id);
  if (!c || now - c.seen > 10 * 60_000) c = { got: new Map(), asked: new Map(), since: now, seen: now };
  cells.delete(id);
  cells.set(id, c);
  if (cells.size > 24) cells.delete(cells.keys().next().value!);
  if (now - c.seen > 60_000) c.since = now;
  c.seen = now;
  const cell = c;
  const go = (i: NetId): Promise<number> => {
    cell.asked.set(i, Date.now());
    return ask(get, i, NETS[i].near(a, o, n)).then((x) => (cell.got.set(i, { at: Date.now(), list: NETS[i].read(x) }), cell.got.get(i)!.list.length), () => -1);
  };
  const due = IDS.filter((i) => i !== 'sky' && can(i) && now - (cell.asked.get(i) ?? 0) >= every(cell, i));
  const had = merged(cell).length > 0;
  const all = due.map(go);
  // What is on the screen goes on flying, so only an empty sky waits for everybody.
  if (all.length) await (had ? Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, 2500))]) : first(all));
  if (merged(cell).length < 3 && (spent('lol') || !can('lol')) && can('sky') && now - (cell.asked.get('sky') ?? 0) >= Math.max(20_000, cell.asked.has('sky') ? every(cell, 'sky') : 0)) await go('sky');
  const list = merged(cell);
  if (list.length) return list;
  // "None" is only true when the one was asked who hears the most places.
  if (cell.got.has('lol') && now - cell.got.get('lol')!.at < 11 * 60_000) return [];
  throw new NoAnswer(spent('lol'));
}
/** Until one of them has something, and then a moment more for the others. */
async function first(all: Promise<number>[]): Promise<void> {
  const any = Promise.any(all.map((p) => p.then((n) => (n > 0 ? n : Promise.reject(new Error('none'))))));
  await Promise.race([Promise.all(all), any.then(() => new Promise((r) => setTimeout(r, 900)))]).catch(() => Promise.all(all));
}

const lists = new Map<string, { at: number; got: Plane[] }>();
const lately = new Map<string, number>();
/** The same question to one after the other, until somebody knows. The measured one is asked for the same thing once a minute at most. */
async function anyOf(get: Get, tail: string, ms: number): Promise<Plane[]> {
  const old = lists.get(tail);
  if (old && Date.now() - old.at < ms) return old.got;
  let last: unknown;
  let empty = false;
  for (const [id, base] of [['live', 'https://api.airplanes.live/v2'], ['fi', 'https://opendata.adsb.fi/api/v2'], ['lol', 'https://api.adsb.lol/v2']] as const) {
    if (!can(id) || (id === 'lol' && Date.now() - (lately.get(tail) ?? 0) < 60_000)) continue;
    if (id === 'lol') lately.set(tail, Date.now()), lately.size > 60 && lately.delete(lately.keys().next().value!);
    try {
      const got = readsb(await ask(get, id, `${base}/${tail}`));
      if (!got.length) {
        empty = true;
        continue;
      }
      lists.delete(tail);
      lists.set(tail, { at: Date.now(), got });
      if (lists.size > 40) lists.delete(lists.keys().next().value!);
      return got;
    } catch (e) {
      last = e;
    }
  }
  if (empty) return [];
  throw last ?? new NoAnswer(false);
}
export const military = (get: Get): Promise<Plane[]> => anyOf(get, 'mil', 12_000);
export const called = (get: Get, call: string): Promise<Plane[]> => anyOf(get, `callsign/${encodeURIComponent(call.replace(/\s+/g, '').toUpperCase())}`, 0);
