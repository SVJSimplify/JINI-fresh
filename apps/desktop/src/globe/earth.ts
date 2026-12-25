import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

/** The round of the earth in numbers: one unit is its radius, north is up. */
export const KM = 6371;
const RAD = Math.PI / 180;
export type V3 = [number, number, number];
export const spot = (lat: number, lon: number, r = 1): V3 => {
  const c = Math.cos(lat * RAD) * r;
  return [c * Math.cos(lon * RAD), Math.sin(lat * RAD) * r, -c * Math.sin(lon * RAD)];
};
export const place = ([x, y, z]: V3): { lat: number; lon: number } => {
  const r = Math.hypot(x, y, z) || 1;
  return { lat: Math.asin(Math.max(-1, Math.min(1, y / r))) / RAD, lon: Math.atan2(-z, x) / RAD };
};
/** The direction along the ground, in degrees from north. */
export const heading = (lat: number, lon: number, way: number): V3 => {
  const [a, b, w] = [lat * RAD, lon * RAD, way * RAD];
  const [n, e] = [Math.cos(w), Math.sin(w)];
  return [-Math.sin(a) * Math.cos(b) * n - Math.sin(b) * e, Math.cos(a) * n, Math.sin(a) * Math.sin(b) * n - Math.cos(b) * e];
};
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The way between two places over the round, lifted in the middle so that it can be seen as a way. */
export function arc(a: V3, b: V3, lift: number, steps = 64): V3[] {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  if (angle < 1e-6) return [a, b];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const [p, q] = [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle)];
    const r = 1.002 + lift * Math.sin(Math.PI * t) * Math.min(1, angle);
    return [0, 1, 2].map((k) => (a[k]! * p + b[k]! * q) * r) as V3;
  });
}
/** Where the sun stands above the ground right now, which is all that day and night need. */
export function sun(at = Date.now()): V3 {
  const d = at / 86400_000 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = 23.439 * RAD;
  const time = (280.46061837 + 360.98564736629 * d) * RAD;
  return spot(Math.asin(Math.sin(e) * Math.sin(l)) / RAD, (Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) - time) / RAD);
}

type World = Topology<{ countries: GeometryCollection<{ name: string }> }>;
type Ring = [number, number][];
interface Land {
  name: string;
  rings: Ring[][];
  box: [number, number, number, number];
}
export interface Lines {
  coasts: Float32Array;
  borders: Float32Array;
}

/** Long straight pieces would run under the ground, so they get points in between. */
function pieces(lines: number[][][]): Float32Array {
  const out: number[] = [];
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [lon, lat] = line[i - 1] as [number, number];
      const [there, lat2] = line[i] as [number, number];
      // Over the date line it is one step, not once around the world.
      const lon2 = there - 360 * Math.round((there - lon) / 360);
      // The seam where the map was cut is not a coast.
      if (Math.abs(lon) > 179.9 && Math.abs(there) > 179.9) continue;
      if (lat < -89 || lat2 < -89) continue;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(lon2 - lon) * Math.cos(lat * RAD), Math.abs(lat2 - lat)) / 1.5));
      for (let k = 0; k < n; k++) out.push(...spot(lat + ((lat2 - lat) * k) / n, lon + ((lon2 - lon) * k) / n), ...spot(lat + ((lat2 - lat) * (k + 1)) / n, lon + ((lon2 - lon) * (k + 1)) / n));
    }
  return new Float32Array(out);
}

/** Without the jump at the date line. */
const whole = (r: Ring): Ring => {
  let last = r[0]?.[0] ?? 0;
  return r.map(([lon, lat]) => [(last = lon - 360 * Math.round((lon - last) / 360)), lat]);
};

export class Earth {
  private readonly lands: Land[];
  readonly lines: Lines;
  constructor(world: unknown) {
    const w = world as World;
    this.lines = { coasts: pieces(mesh(w, w.objects.countries, (a, b) => a === b).coordinates), borders: pieces(mesh(w, w.objects.countries, (a, b) => a !== b).coordinates) };
    this.lands = feature(w, w.objects.countries).features.map((f) => {
      const g = f.geometry;
      const rings = ((g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []) as Ring[][]).map((p) => p.map(whole));
      const all = rings.flatMap((r) => r[0] ?? []);
      const [x, y] = [all.map((p) => p[0]), all.map((p) => p[1])];
      return { name: f.properties?.name ?? "", rings, box: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
    });
  }
  /** Land and sea as a picture, white and black. */
  paint(wide: number): HTMLCanvasElement {
    const c = document.createElement("canvas");
    [c.width, c.height] = [wide, wide / 2];
    const g = c.getContext("2d")!;
    g.fillStyle = "#000";
    g.fillRect(0, 0, wide, wide / 2);
    g.fillStyle = "#fff";
    const k = wide / 360;
    for (const l of this.lands) for (const poly of l.rings) {
      // What reaches over the date line is drawn in one piece, once on each side of the map.
      const rings = poly;
      const all = rings[0]!.map((p) => p[0]);
      for (const by of [0, ...(Math.min(...all) < -180 ? [360] : []), ...(Math.max(...all) > 180 ? [-360] : [])]) {
        g.beginPath();
        for (const ring of rings) (ring.forEach(([lon, lat], i) => (i ? g.lineTo((lon + by + 180) * k, (90 - lat) * k) : g.moveTo((lon + by + 180) * k, (90 - lat) * k))), g.closePath());
        g.fill("evenodd");
      }
    }
    return c;
  }
  /** The country at a place. Nothing at sea. */
  at(lat: number, lon: number): string | undefined {
    const inside = (r: Ring) => {
      let on = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [[x, y], [u, v]] = [r[i]!, r[j]!];
        if (y > lat !== v > lat && lon < ((u - x) * (lat - y)) / (v - y) + x) on = !on;
      }
      return on;
    };
    const there = lon;
    for (const by of [0, 360, -360]) {
      lon = there + by;
      const l = this.lands.find(({ box: [w, s, e, n], rings }) => lon >= w && lon <= e && lat >= s && lat <= n && rings.some((p) => p[0] && inside(p[0]) && !p.slice(1).some(inside)));
      if (l) return l.name;
    }
    return undefined;
  }
}
