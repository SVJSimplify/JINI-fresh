import type { LayerId, Mark } from './globe-layers.js';

/** What a plane did: when it was where, how high (km), which way and how fast (km/h), one after the other. */
export interface Track {
  id: string;
  layer: LayerId;
  name: string;
  info: string;
  points: [at: number, lat: number, lon: number, up: number, way: number, fast: number][];
}
const DAY = 24 * 3600_000;
const FLY = new Set<LayerId>(['flights', 'military', 'ships']);
/** One place each half minute is enough: in between it is worked out. */
const EVERY = 28_000;
/** About twenty megabytes. */
const MOST = 200_000;

/**
 * Where everything was. Nobody gives away where planes were an hour ago in a size a PC can ask for, so Jini notes what it
 * has seen itself while it runs, for a day. It is kept in memory and never written down.
 */
export class Past {
  private readonly tracks = new Map<string, Track>();
  private n = 0;
  note(layer: LayerId, items: Mark[], now: number): void {
    if (!FLY.has(layer)) return;
    for (const m of items) {
      let t = this.tracks.get(m.id);
      if (!t) this.tracks.set(m.id, (t = { id: m.id, layer, name: m.name, info: '', points: [] }));
      const at = Math.min(now, m.at ?? now);
      if (at - (t.points.at(-1)?.[0] ?? 0) < EVERY) continue;
      const trip = m.trip ? `, from ${m.trip.from.name} to ${m.trip.to.name}` : '';
      [t.name, t.info] = [m.name, `${m.name}${trip}.`];
      t.points.push([at, m.lat, m.lon, m.up ?? 0, m.way ?? 0, m.fast ?? 0]);
      this.n++;
    }
    this.trim(now);
  }
  private trim(now: number): void {
    let from = now - DAY;
    const cut = () => {
      for (const [id, t] of this.tracks) {
        const i = t.points.findIndex((p) => p[0] >= from);
        const gone = i < 0 ? t.points.length : i;
        if (!gone) continue;
        this.n -= gone;
        t.points.splice(0, gone);
        if (!t.points.length) this.tracks.delete(id);
      }
    };
    cut();
    // Too much of it: the oldest goes first.
    for (let k = 0; this.n > MOST && k < 12; k++) (from += (now - from) * 0.25), cut();
  }
  /** Since when there is something of a layer. */
  since(layer?: LayerId): number | undefined {
    let s: number | undefined;
    for (const t of this.tracks.values()) if (!layer || t.layer === layer) s = Math.min(s ?? Infinity, t.points[0]![0]);
    return s;
  }
  of(layers: LayerId[], most: number): Track[] {
    const all = [...this.tracks.values()].filter((t) => layers.includes(t.layer) && t.points.length > 1);
    return all.sort((a, b) => b.points.length - a.points.length).slice(0, most);
  }
}

const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, eighteen: 18, twenty: 20, 'twenty four': 24, 'twenty-four': 24, half: 0.5, 'half an': 0.5, 'a couple of': 2, 'a few': 3 };
const COUNT = `\\d+(?:\\.\\d+)?|${Object.keys(NUMBER).sort((a, b) => b.length - a.length).join('|')}`;
/** "Six hours ago", "at 3 pm", "this morning", "the last day": how long ago that is, in milliseconds, at most a day. */
export function longAgo(said: string, now: number): number | undefined {
  const s = said.toLowerCase().trim();
  let r = new RegExp(`(?:^|\\s)(${COUNT}) (hours?|minutes?|mins?|days?)\\b`).exec(s);
  if (r) return Math.min(DAY, (Number(r[1]) || NUMBER[r[1]!] || 0) * (/^h/.test(r[2]!) ? 3600_000 : /^d/.test(r[2]!) ? DAY : 60_000));
  if (/^(?:the )?(?:last|past|whole)? ?(?:hour)$/.test(s)) return 3600_000;
  if (/\b(?:day|24 hours|yesterday)\b/.test(s)) return DAY;
  r = /\b(\d{1,2})(?::(\d\d))? ?(am|pm|a\.m\.|p\.m\.|o'?clock)?(?:$|\s)/.exec(s);
  const day = /midnight/.test(s) ? 0 : /noon/.test(s) ? 12 : /this morning/.test(s) ? 8 : /last night/.test(s) ? 22 : undefined;
  const h = r ? (Number(r[1]) % 24) % (r[3]?.[0] === 'p' || r[3]?.[0] === 'a' ? 12 : 24) + (r[3]?.[0] === 'p' ? 12 : 0) : day;
  if (h === undefined || (r && !r[3] && !r[2])) return undefined;
  const d = new Date(now);
  d.setHours(h, r?.[2] ? Number(r[2]) : 0, 0, 0);
  let ago = now - d.getTime();
  if (ago < 0) ago += DAY;
  return Math.min(DAY, ago);
}
