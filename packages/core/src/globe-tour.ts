import { apart, json, type Get, type Place } from './globe-layers.js';

/**
 * Showing somebody round. What there is to see in a place, and what is told about it, comes from Wikipedia, so nothing
 * is made up and no language model is needed.
 */
export interface Stop extends Place {
  km: number;
  /** What is said there. */
  text: string;
  /** What is said when more is asked for. */
  more?: string;
  link?: string;
}
export interface TourState {
  name: string;
  stops: Stop[];
  at: number;
  held: boolean;
}
/** Sights to begin with, when no place was named. */
export const WONDERS = ['Great Wall of China', 'Taj Mahal', 'Petra', 'Colosseum', 'Christ the Redeemer (statue)', 'Machu Picchu', 'Chichen Itza'];

const WHERE: Record<string, { lat: number; lon: number }> = { Petra: { lat: 30.3216, lon: 35.4517 } };

const API = 'https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1';
interface Page {
  title: string;
  missing?: boolean;
  index?: number;
  description?: string;
  extract?: string;
  coordinates?: { lat: number; lon: number; dim?: number | string }[];
}
const SIGHT = /temple|shrine|mosque|church|cathedral|basilica|abbey|monaster|pagoda|stupa|synagogue|tower|palace|castle|fort\b|fortress|citadel|museum|gallery|park\b|garden|monument|memorial|statue|sculpture|bridge|square|plaza|market|bazaar|theat|opera|concert hall|stadium|arena|\bzoo|aquarium|\blake|beach|\bhill|mountain|volcano|island|ruin|archaeolog|tomb|mausoleum|minaret|skyscraper|building|library|landmark|heritage|observator|\bgate|\bhall|\bcave|waterfall|crossing|shopping|pier|fountain|lighthouse|amusement|\bwall\b|mansion|residence|boulevard|avenue|tourist|canal|harbou?r/i;
const NOT = /station\b|airport|school|universit|college|company|corporation|district|suburb|neighbo|\bward\b|\btown\b|village|metro line|railway|hospital|\bteam|\bclub|\bband\b|battle|olympic|earthquake|attack|disaster|bombing|murder|prison|embassy|newspaper|broadcaster|constituency|municipal|prefecture|capital|\bstate\b|\bregion\b|\bcity\b|country|film|person|born|hotel|fire\b|accident|list of|history of|event|festival|season|tournament/i;

/** "Urban park in Mexico City" is a park. What it is stands before where it is. */
const kind = (p: Page): string => (p.description ?? '').split(/ (?:in|of|at|on|near|from|for|within|between) /i)[0]!;
const NAMED = /station|airport|universit|^list of|^history of|\bschool\b|district$|\bline$/i;

/** Whole sentences up to a length, without what is in brackets: how a name is written elsewhere is not for the ear. */
export function toSay(text: string, most: number): [string, string] {
  let t = text.replace(/\s+/g, ' ');
  for (let i = 0; i < 4; i++) t = t.replace(/\s*[([][^()[\]]*[)\]]/g, '');
  t = t.replace(/\s+([,.;])/g, '$1').replace(/,\s*,/g, ',').trim();
  const s = t.match(/(?:[^.!?]|\.(?=\d|\w\.)|(?<=\b(?:[A-Z]|St|Mt|Dr|Mr|Mrs|No|c|ca|approx))\.)+[.!?]+/g)?.map((x) => x.trim()) ?? (t ? [`${t}.`] : []);
  let n = 1;
  while (n < s.length && s.slice(0, n + 1).join(' ').length <= most) n++;
  let m = n;
  while (m < s.length && s.slice(n, m + 1).join(' ').length <= most * 1.6) m++;
  return [s.slice(0, n).join(' '), s.slice(n, m).join(' ')];
}
const wide = (c: { dim?: number | string } | undefined): number => Math.min(9, Math.max(0.8, (Number(c?.dim) || 700) * 0.0016));
const link = (title: string): string => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;

/** What is written about these pages. */
async function told(get: Get, titles: string[]): Promise<Map<string, Stop>> {
  const out = new Map<string, Stop>();
  const r = await json<{ query?: { pages?: Page[]; normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[] } }>(get, `${API}&prop=extracts|coordinates&exintro=1&explaintext=1&exlimit=20&coprop=dim&colimit=50&titles=${encodeURIComponent(titles.slice(0, 12).join('|'))}`);
  const real = (t: string) => [r.query?.normalized, r.query?.redirects].reduce((x, l) => l?.find((n) => n.from === x)?.to ?? x, t);
  for (const t of titles) {
    const p = r.query?.pages?.find((x) => x.title === real(t));
    const c = p?.coordinates?.[0];
    if (!p?.extract) continue;
    const [text, more] = toSay(p.extract, 300);
    // Of some it is written where they are, but not in a way that can be asked for.
    const spot = c ?? WHERE[p.title];
    out.set(t, { name: p.title.replace(/ \([^)]*\)$/, '').replace(/, [A-Z][\w\s]*$/, ''), lat: spot?.lat ?? NaN, lon: spot?.lon ?? NaN, km: wide(c), text, more: more || undefined, link: link(p.title) });
  }
  return out;
}

/** How often these were read lately: what people want to know about is what they want to see. Without an answer, all are alike. */
async function read(get: Get, titles: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  let on = '';
  // It answers for some at a time.
  for (let i = 0; i < 4; i++) {
    const r = await json<{ query?: { pages?: (Page & { pageviews?: Record<string, number | null> })[] }; continue?: { pvipcontinue?: string } }>(get, `${API}&prop=pageviews&pvipdays=14${on}&titles=${encodeURIComponent(titles.slice(0, 50).join('|'))}`).catch(() => undefined);
    for (const p of r?.query?.pages ?? []) if (p.pageviews) out.set(p.title, Object.values(p.pageviews).reduce<number>((n, v) => n + (v ?? 0), 0));
    if (!r?.continue?.pvipcontinue) break;
    on = `&pvipcontinue=${encodeURIComponent(r.continue.pvipcontinue)}`;
  }
  return out;
}
/** Halls and stadiums are looked up for what is on in them, and not to be seen. */
const HALL = /stadium|arena|concert|theat|library|\bhall|shopping|amusement|aquarium/i;

/** The best known sights of a place, in an order in which one would go from one to the next. */
export async function sights(get: Get, at: Place & { km?: number }, most = 6): Promise<Stop[]> {
  const around = Math.max(3, Math.min(20, (at.km ?? 24) * 0.45));
  // The pages most others point to come first. Among those are the city itself, its wards and its stations.
  const r = await json<{ query?: { pages?: Page[] } }>(get, `${API}&generator=search&gsrlimit=300&gsrsort=incoming_links_desc&gsrsearch=${encodeURIComponent(`nearcoord:${Math.round(around)}km,${at.lat.toFixed(4)},${at.lon.toFixed(4)}`)}&prop=coordinates|description&coprop=dim&colimit=500`);
  const all = (r.query?.pages ?? []).filter((p) => p.coordinates?.[0] && !NAMED.test(p.title) && !NOT.test(kind(p))).sort((a, b) => (a.index ?? 999) - (b.index ?? 999));
  const known = all.filter((p) => SIGHT.test(`${p.title} ${kind(p)}`));
  const from = (known.length >= 3 ? known : [...known, ...all.filter((p) => !known.includes(p))]).slice(0, 40);
  if (!from.length) return [];
  const views = await read(get, from.map((p) => p.title));
  const worth = (p: Page) => ((views.get(p.title) ?? 0) + 1) * (HALL.test(`${p.title} ${kind(p)}`) ? 0.35 : 1);
  const best = views.size ? [...from].sort((a, b) => worth(b) - worth(a)) : from;
  const picked: Page[] = [];
  // Two that stand side by side are one stop.
  for (const p of best) if (picked.length < most + 2 && !picked.some((q) => apart(q.coordinates![0]!, p.coordinates![0]!) < 0.25)) picked.push(p);
  const t = await told(get, picked.map((p) => p.title));
  return inOrder(picked.flatMap((p) => t.get(p.title) ?? []).filter((s) => s.text.length > 40 && Number.isFinite(s.lat)).slice(0, most));
}
/** Named sights, in the order they were named. What Wikipedia does not know is found on the map. */
export async function named(get: Get, names: string[], find: (n: string) => Promise<(Place & { km?: number }) | undefined>): Promise<Stop[]> {
  const t = await told(get, names).catch(() => new Map<string, Stop>());
  const all = await Promise.all(names.map(async (n) => {
    const s = t.get(n);
    if (s && Number.isFinite(s.lat)) return s;
    const p = await find(n).catch(() => undefined);
    return p && { name: p.name, lat: p.lat, lon: p.lon, km: Math.min(20, p.km ?? 2), text: `This is ${p.name}.`, ...(s ? { text: s.text, more: s.more, link: s.link } : {}) };
  }));
  return all.filter((s) => s !== undefined);
}
/** Always on to the closest one that is left. */
export function inOrder(all: Stop[]): Stop[] {
  const [first, ...left] = all;
  if (!first) return [];
  const out = [first];
  while (left.length) {
    const here = out.at(-1)!;
    const i = left.reduce((b, s, j) => (apart(here, s) < apart(here, left[b]!) ? j : b), 0);
    out.push(...left.splice(i, 1));
  }
  return out;
}

export interface TourDeps {
  now(): number;
  /** Goes to a stop, and shows it. */
  show(t: TourState, moved: boolean): void;
  /** Says something aloud, if a conversation is going on. */
  say(text: string): void;
  voice(): 'off' | 'waking' | 'listening' | 'hearing' | 'thinking' | 'speaking';
  ended(whole: boolean): void;
}
/** Goes from stop to stop. It waits for its own voice to end, and for whoever speaks in between. */
export class Tour {
  state?: TourState;
  private timer?: NodeJS.Timeout;
  private stage: 'going' | 'telling' = 'going';
  /** Until then nothing happens. */
  private until = 0;
  private spoke = false;
  /** Somebody asked something. It goes on when that is answered. */
  private cut = false;
  constructor(private readonly d: TourDeps) {}
  begin(name: string, stops: Stop[]): void {
    this.state = { name, stops, at: 0, held: false };
    this.arrive();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 250);
    this.timer.unref?.();
  }
  private arrive(): void {
    [this.stage, this.until, this.spoke, this.cut] = ['going', this.d.now() + 2800, false, false];
    this.d.show(this.state!, true);
  }
  go(by: 1 | -1): string {
    const t = this.state;
    if (!t) return 'No tour is going on.';
    const at = t.at + by;
    if (at >= t.stops.length) return this.end(true), 'That was the last one.';
    this.state = { ...t, at: Math.max(0, at), held: false };
    this.arrive();
    return `${this.state.stops[this.state.at]!.name}.`;
  }
  hold(on = true): void {
    if (!this.state || this.state.held === on) return;
    this.state = { ...this.state, held: on };
    if (!on) this.until = this.d.now() + 1200;
    this.d.show(this.state, false);
  }
  more(): string | undefined {
    const s = this.state?.stops[this.state.at];
    if (!s) return undefined;
    // It is read aloud as an answer, so the tour waits until that is over.
    [this.cut, this.stage, this.until] = [true, 'telling', this.d.now() + (this.d.voice() === 'off' ? 60 * (s.more?.length ?? 0) : 2500)];
    return s.more ?? `That is all I have about ${s.name}.`;
  }
  end(whole = false): void {
    if (!this.state) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.state = undefined;
    this.d.ended(whole);
  }
  tick(): void {
    const t = this.state;
    if (!t || t.held) return;
    const [now, v] = [this.d.now(), this.d.voice()];
    if (v === 'hearing' || v === 'thinking') {
      this.cut = true;
      this.until = now + 2500;
      return;
    }
    if (v === 'speaking') {
      this.until = Math.max(this.until, now + (this.cut ? 2200 : 1100));
      return;
    }
    if (now < this.until) return;
    if (this.stage === 'going') {
      const s = t.stops[t.at]!;
      // The name first, unless the text begins with it.
      const says = s.text.toLowerCase().includes(s.name.toLowerCase().slice(0, 12)) ? s.text : `${s.name}. ${s.text}`;
      this.stage = 'telling';
      this.d.say(says);
      this.until = now + (v === 'off' ? Math.max(7000, says.length * 58) : 2500);
      return;
    }
    this.go(1);
  }
}
