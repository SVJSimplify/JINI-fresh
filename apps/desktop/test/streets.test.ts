import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { describe, expect, it } from "vitest";
import { clock, place } from "../src/playing";
import { latOf, lonOf, needed, STREETS_KM, tileX, tileY, wordsIn } from "../src/globe/streets";

const HYD = { lat: 17.3616, lon: 78.4747 };
/** A tile with nothing but points in it. */
function tile(layers: Record<string, { x: number; y: number; p: Record<string, string | number> }[]>): VectorTile {
  const w = new Pbf();
  const zz = (n: number) => (n << 1) ^ (n >> 31);
  for (const [name, all] of Object.entries(layers))
    w.writeMessage(3, (_, l) => {
      l!.writeVarintField(15, 2);
      l!.writeStringField(1, name);
      const [keys, vals]: [string[], (string | number)[]] = [[], []];
      const at = <T,>(a: T[], v: T) => (a.includes(v) ? a.indexOf(v) : a.push(v) - 1);
      for (const f of all) {
        const tags = Object.entries(f.p).flatMap(([k, v]) => [at(keys, k), at(vals, v)]);
        l!.writeMessage(2, (_, x) => (x!.writePackedVarint(2, tags), x!.writeVarintField(3, 1), x!.writePackedVarint(4, [9, zz(f.x), zz(f.y)])), null);
      }
      keys.forEach((k) => l!.writeStringField(3, k));
      vals.forEach((v) => l!.writeMessage(4, (_, x) => (typeof v === "string" ? x!.writeStringField(1, v) : x!.writeDoubleField(3, v)), null));
      l!.writeVarintField(5, 4096);
    }, null);
  return new VectorTile(new Pbf(w.finish()));
}

describe("streets", () => {
  it("counts tiles as everybody does", () => {
    expect([Math.floor(tileX(HYD.lon, 14)), Math.floor(tileY(HYD.lat, 14))]).toEqual([11763, 7389]);
    expect(lonOf(tileX(13.4, 9), 9)).toBeCloseTo(13.4, 9);
    expect(latOf(tileY(52.5, 9), 9)).toBeCloseTo(52.5, 9);
  });
  it("asks for nothing from far away, and for few from close by", () => {
    expect(needed({ ...HYD, km: STREETS_KM + 1 }, 1000, 800)).toEqual([]);
    for (const km of [600, 200, 40, 8, 1]) {
      const t = needed({ ...HYD, km }, 1600, 900);
      expect(t.length).toBeGreaterThan(0);
      expect(t.length).toBeLessThanOrEqual(24);
      expect(t[0]).toEqual({ z: t[0]!.z, x: Math.floor(tileX(HYD.lon, t[0]!.z)), y: Math.floor(tileY(HYD.lat, t[0]!.z)) });
    }
    expect(needed({ ...HYD, km: 1 }, 1600, 900)[0]!.z).toBe(14);
    expect(needed({ ...HYD, km: 40 }, 1600, 900, 1)[0]!.z).toBe(needed({ ...HYD, km: 40 }, 1600, 900)[0]!.z - 1);
  });
  it("goes on over the date line", () => {
    const x = needed({ lat: 0, lon: 179.99, km: 300 }, 1600, 900).map((t) => t.x);
    expect(x.every((v) => v >= 0)).toBe(true);
    expect(x).toContain(0);
  });
  it("puts names where they belong, in letters one can read", () => {
    const at = (la: number, lo: number) => ({ x: Math.round((tileX(lo, 14) - 11763) * 4096), y: Math.round((tileY(la, 14) - 7389) * 4096) });
    const w = wordsIn(tile({ place: [{ ...at(17.362, 78.475), p: { class: "suburb", name: "घांसी बाज़ार", "name:en": "Ghansi Bazaar", rank: 10 } }, { x: 9000, y: 10, p: { class: "city", name: "Next tile" } }], poi: [{ ...at(17.3616, 78.4747), p: { class: "monument", name: "Charminar", rank: 1 } }, { ...at(17.3616, 78.4747), p: { class: "bus", name: "Bus stop 4" } }] }), 14, 11763, 7389);
    expect(w.map((x) => x.text)).toEqual(["Ghansi Bazaar", "Charminar"]);
    expect(w[1]!.lat).toBeCloseTo(17.3616, 3);
    expect(w[1]!.lon).toBeCloseTo(78.4747, 3);
  });
});
describe("a song in the sidebar", () => {
  it("goes on by itself between two words of the core, and stops at its end", () => {
    const i = { at: 10, as: 1000, long: 60, speed: 1, state: "playing" as const };
    expect(place(i, 6000)).toBe(15);
    expect(place({ ...i, speed: 2 }, 6000)).toBe(20);
    expect(place({ ...i, state: "paused" }, 6000)).toBe(10);
    expect(place(i, 1e9)).toBe(60);
    expect([clock(0), clock(65), clock(3725)]).toEqual(["0:00", "1:05", "1:02:05"]);
  });
});
