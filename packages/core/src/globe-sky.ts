import { ecfToLookAngles, eciToEcf, eciToGeodetic, gstime, json2satrec, propagate, type OMMJsonObject, type SatRec } from 'satellite.js';

/** Where satellites are, and when one can be seen from a place. Only arithmetic; the orbits come from CelesTrak. */
export type Orbit = OMMJsonObject;
const DEG = 180 / Math.PI;

export interface Pass {
  name: string;
  rise: number;
  top: number;
  set: number;
  /** Degrees above the horizon at its highest. */
  high: number;
  from: string;
  to: string;
  /** It is lit while the sky below is dark: only then can one see it. */
  seen: boolean;
}

export const satOf = (o: Orbit): SatRec => json2satrec(o);
export const nameOf = (o: Orbit): string => {
  const n = String(o.OBJECT_NAME);
  if (/^ISS \(ZARYA\)/.test(n)) return 'ISS';
  if (/^CSS \(TIANHE\)/.test(n)) return 'Tiangong';
  if (/^HST/.test(n)) return 'Hubble';
  return n.replace(/\b([A-Z])([A-Z]+)\b/g, (_, a: string, b: string) => (b.length > 2 ? a + b.toLowerCase() : a + b));
};

export function under(s: SatRec, at: Date): { lat: number; lon: number; km: number; kmh: number } | undefined {
  const p = propagate(s, at);
  if (!p || typeof p.position !== 'object') return undefined;
  const g = eciToGeodetic(p.position, gstime(at));
  const v = p.velocity as { x: number; y: number; z: number };
  return { lat: g.latitude * DEG, lon: g.longitude * DEG, km: g.height, kmh: Math.hypot(v.x, v.y, v.z) * 3600 };
}

/** Direction to the sun in the fixed frame of the stars, and good to a fraction of a degree. */
export function sunAt(at: Date): { x: number; y: number; z: number } {
  const d = at.getTime() / 86400_000 + 2440587.5 - 2451545;
  const g = ((357.529 + 0.98560028 * d) % 360) / DEG;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) / DEG;
  const e = 23.439 / DEG;
  return { x: Math.cos(l), y: Math.cos(e) * Math.sin(l), z: Math.sin(e) * Math.sin(l) };
}
/** How high the sun stands over a place, in degrees. */
export function sunHeight(lat: number, lon: number, at: Date): number {
  const s = sunAt(at);
  const t = gstime(at) + lon / DEG;
  const up = { x: Math.cos(lat / DEG) * Math.cos(t), y: Math.cos(lat / DEG) * Math.sin(t), z: Math.sin(lat / DEG) };
  return Math.asin(up.x * s.x + up.y * s.y + up.z * s.z) * DEG;
}
const WAYS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const way = (deg: number): string => WAYS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;

export function passes(s: SatRec, name: string, place: { lat: number; lon: number }, from: number, hours = 48, low = 10): Pass[] {
  const here = { latitude: place.lat / DEG, longitude: place.lon / DEG, height: 0.2 };
  const look = (t: number) => {
    const at = new Date(t);
    const p = propagate(s, at);
    if (!p || typeof p.position !== 'object') return undefined;
    const a = ecfToLookAngles(here, eciToEcf(p.position, gstime(at)));
    return { el: a.elevation * DEG, az: a.azimuth * DEG, p: p.position };
  };
  const out: Pass[] = [];
  let up: { rise: number; az: number; top: number; high: number; seen: boolean; last: number } | undefined;
  for (let t = from; t < from + hours * 3600_000; t += up ? 10_000 : 30_000) {
    const l = look(t);
    if (!l) return out;
    if (l.el >= low) {
      up ??= { rise: t, az: l.az, top: t, high: l.el, seen: false, last: l.az };
      if (l.el > up.high) [up.high, up.top] = [l.el, t];
      up.last = l.az;
      if (!up.seen && sunHeight(place.lat, place.lon, new Date(t)) < -5) {
        // In the sun unless the earth is in between.
        const q = sunAt(new Date(t));
        const along = l.p.x * q.x + l.p.y * q.y + l.p.z * q.z;
        const off = Math.sqrt(Math.max(0, l.p.x ** 2 + l.p.y ** 2 + l.p.z ** 2 - along ** 2));
        up.seen = along > 0 || off > 6371;
      }
    } else if (up) {
      out.push({ name, rise: up.rise, top: up.top, set: t, high: Math.round(up.high), from: way(up.az), to: way(up.last), seen: up.seen });
      up = undefined;
      if (out.length >= 12) break;
      // The next one is at least most of an orbit away.
      t += 40 * 60_000;
    }
  }
  return out;
}
