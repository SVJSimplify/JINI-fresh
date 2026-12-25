import type { Mark } from "./stage";

/** Where one thing was, as the core noted it (globe-past.ts there). */
export interface Track {
  id: string;
  layer: string;
  name: string;
  info: string;
  points: [at: number, lat: number, lon: number, up: number, way: number, fast: number][];
}
export interface History {
  from: number;
  to: number;
  quakes: Mark[];
  tracks: Track[];
  since?: number;
}
/** Longer without news than this, nobody knows where it was. */
const GAP = 6 * 60_000;

/** Where it was at that moment: between two places that are known. */
export function placeAt(t: Track, at: number): Mark | undefined {
  const p = t.points;
  if (!p.length || at < p[0]![0] - 20_000 || at > p.at(-1)![0] + 90_000) return undefined;
  let [lo, hi] = [0, p.length - 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p[mid]![0] <= at) lo = mid;
    else hi = mid;
  }
  const [a, b] = [p[lo]!, p[hi]!];
  const gap = b[0] - a[0];
  if (gap > GAP && at > a[0] + 90_000 && at < b[0] - 20_000) return undefined;
  const k = gap > 0 ? Math.max(0, Math.min(1, (at - a[0]) / gap)) : 0;
  const lon = a[2] + ((((b[2] - a[2]) % 360) + 540) % 360 - 180) * k;
  const near = k < 0.5 ? a : b;
  return { id: t.id, layer: t.layer, name: t.name, info: t.info, lat: a[1] + (b[1] - a[1]) * k, lon: ((lon + 540) % 360) - 180, up: a[3] + (b[3] - a[3]) * k, way: near[4], fast: near[5] };
}
/** The world at that moment. Earthquakes stay once they have happened, and are loud for a while. */
export function worldAt(h: History, at: number): { quakes: Mark[]; tracks: Record<string, Mark[]> } {
  const tracks: Record<string, Mark[]> = {};
  for (const t of h.tracks) {
    const m = placeAt(t, at);
    if (m) (tracks[t.layer] ??= []).push(m);
  }
  return { quakes: h.quakes.filter((q) => (q.at ?? 0) <= at), tracks };
}
