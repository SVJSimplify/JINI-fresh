import { countryOf, regionOf } from './globe-regions.js';
import { apart, type LayerId, type Mark } from './globe-layers.js';

/** A part of the map somebody marked: a circle, with a name, a colour and a word on why. */
export interface Area {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** From the middle to the edge. */
  km: number;
  colour: 'plain' | 'amber' | 'red' | 'blue';
  note?: string;
}
export interface Row {
  m: Mark;
  /** From the middle of the area, in km. */
  far: number;
}
export const inside = (a: { lat: number; lon: number; km: number }, l: Mark[]): Row[] => l.map((m) => ({ m, far: apart(a, m) })).filter((r) => r.far <= a.km).sort((x, y) => x.far - y.far);

const WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const wayWord = (deg: number): string => WAYS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
export const lasts = (min: number): string => (min < 2 ? 'about to land' : min < 90 ? `${Math.round(min)} minutes` : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`);
const at = (ms: number, tz?: string): string => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });

/** Everything known about one thing on the globe, short enough for fifty of them. */
export function factsOf(m: Mark, now: number): string {
  if (m.layer === 'flights' || m.layer === 'military') {
    const [head, ...rest] = m.info.split('. ');
    const t = m.trip;
    return `${head}${t?.airline ? `, ${t.airline}` : ''}${t ? `, from ${t.from.name} (${t.from.code}) to ${t.to.name} (${t.to.code})` : ', route not known'}${t ? `, ${Math.round(apart(m, t.to)).toLocaleString('en-US')} km to go${t.left ? `, lands in about ${lasts(t.left)} (around ${at(now + t.left * 60_000)})` : ''}` : ''}; ${rest.join('. ').replace(/\.$/, '')}${m.fast ? `, flying ${wayWord(m.way ?? 0)}` : ''}`;
  }
  return m.info.replace(/\.$/, '');
}

/** "to Delhi", "IndiGo", "landing in the next 30 minutes", "above 30000 feet", "stronger than 5": what can be told apart without guessing. */
export function sift(rows: Row[], what: string, now: number): Row[] {
  let l = rows;
  let s = ` ${what.toLowerCase()} `;
  const take = (r: RegExp, f: (m: RegExpExecArray) => (x: Row) => boolean) => {
    const m = r.exec(s);
    if (m) (l = l.filter(f(m))), (s = s.replace(m[0], ' '));
  };
  take(/\b(?:land(?:s|ing)?|arriv(?:es|ing)?)(?: \w+)? (?:in|within)(?: the next| about| less than)? (\d+)? ?(min(?:ute)?s?|hours?|an hour)/, (m) => (x) => (x.m.trip?.left ?? Infinity) <= (m[1] ? Number(m[1]) : 1) * (/^m/.test(m[2]!) ? 1 : 60));
  take(/\b(above|over|higher than|below|under|lower than) (\d[\d,]*) ?(feet|ft|metres|meters|m|km)\b/, (m) => (x) => {
    const km = Number(m[2]!.replace(/,/g, '')) * (/^f/.test(m[3]!) ? 0.0003048 : m[3] === 'km' ? 1 : 0.001);
    return /above|over|higher/.test(m[1]!) ? (x.m.up ?? 0) > km : (x.m.up ?? 0) < km;
  });
  take(/\b(?:stronger|bigger|more|larger|greater) than (\d+(?:\.\d)?)|\b(?:magnitude|over|above) (\d(?:\.\d)?)\+?\b/, (m) => (x) => Number(/(\d+(?:\.\d)?)/.exec(x.m.name)?.[1] ?? /(\d+(?:\.\d)?)/.exec(x.m.info)?.[1] ?? 0) > Number(m[1] ?? m[2]) - (m[1] ? 0 : 0.05));
  take(/\bon the ground\b/, () => (x) => /on the ground/.test(x.m.info));
  take(/\b(?:in the air|airborne)\b/, () => (x) => !/on the ground/.test(x.m.info));
  take(/\b(climbing|taking off|just took off)\b/, () => (x) => /climbing/.test(x.m.info));
  take(/\b(coming down|descending|landing)\b/, () => (x) => /coming down/.test(x.m.info));
  const port = (x: Row, side: 'from' | 'to') => (x.m.trip ? `${x.m.trip[side].name} ${x.m.trip[side].code} ${x.m.trip[side].country ?? ''}`.toLowerCase() : '');
  // A city or a country by its name, or a whole part of the world.
  const goes = (side: 'from' | 'to', said: string) => {
    const r = regionOf(said);
    if (r) return (x: Row) => r.has(x.m.trip?.[side].country ?? '');
    const c = countryOf(said.trim());
    return (x: Row) => port(x, side).includes(c);
  };
  take(/\b(?:going |flying |headed |bound |heading )?(?:to|for|towards?|into) ((?!the\b)[a-z][a-z .'-]{1,30}?|the [a-z][a-z .'-]{1,28}?)(?= from | with | and |,| $)/, (m) => goes('to', m[1]!));
  take(/\b(?:coming |arriving )?(?:from|out of) ((?!the\b)[a-z][a-z .'-]{1,30}?|the [a-z][a-z .'-]{1,28}?)(?= to | with | and |,| $)/, (m) => goes('from', m[1]!));
  const words = s.replace(/\b(all|the|any|of|which|what|are|is|flights?|planes?|aircraft|ships?|earthquakes?|quakes?|storms?|cameras?|ones?|that|with|and|me|there|right now|now|landing|next|first|nearest|fastest|highest|strongest|list|show|every|by|in|on)\b/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  if (words.length) {
    const has = l.filter((x) => ((t) => words.every((w) => t.includes(w)))(factsOf(x.m, now).toLowerCase()));
    // A word that fits nothing is told to the model, not used to say there is nothing.
    if (has.length) l = has;
    else if (l === rows) return [];
  }
  const by = (f: (x: Row) => number) => [...l].sort((a, b) => f(a) - f(b));
  if (/\b(next|first|soon)/.test(what)) return by((x) => x.m.trip?.left ?? 1e9);
  if (/\bfastest/.test(what)) return by((x) => -(x.m.fast ?? 0));
  if (/\bhighest/.test(what)) return by((x) => -(x.m.up ?? 0));
  if (/\b(strongest|biggest)/.test(what)) return by((x) => -(x.m.size ?? 0));
  return l;
}

/** What stands out, so that "how many", "most" and "which airline" need no counting by a language model. */
export function sums(layer: LayerId, rows: Row[]): string {
  if (!/^(flights|military)$/.test(layer) || rows.length < 4) return '';
  const most = (f: (x: Row) => string | undefined) => {
    const n = new Map<string, number>();
    for (const r of rows) ((k) => k && n.set(k, (n.get(k) ?? 0) + 1))(f(r));
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, c]) => `${k} ${c}`).join(', ');
  };
  const [air, to, from] = [most((x) => x.m.trip?.airline), most((x) => x.m.trip?.to.name), most((x) => x.m.trip?.from.name)];
  return ` ${[air && `By airline: ${air}`, to && `going to: ${to}`, from && `coming from: ${from}`, `on the ground: ${rows.filter((r) => /on the ground/.test(r.m.info)).length}`].filter(Boolean).join('; ')}.`;
}
