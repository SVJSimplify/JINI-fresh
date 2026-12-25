import { readFileSync } from "node:fs";
import { Body, Equator, Horizon, Observer } from "astronomy-engine";
import { describe, expect, it } from "vitest";
import { arc, dot, Earth, heading, KM, place, spot, sun } from "../src/globe/earth";
import { overhead } from "../src/globe/sky";
import { Vector3 } from "three";
import stars from "../src/globe/stars.json";

const earth = new Earth(JSON.parse(readFileSync(new URL("../../../node_modules/world-atlas/countries-110m.json", import.meta.url), "utf8")));
describe("the round of the earth", () => {
  it("goes there and back", () => {
    for (const [lat, lon] of [[0, 0], [17.4, 78.5], [-33.9, 151.2], [64, -21], [-54, -68], [35.7, 179.9]] as const) {
      const p = place(spot(lat, lon, 1.3));
      expect([p.lat, p.lon].map((x) => +x.toFixed(6))).toEqual([lat, lon]);
    }
  });
  it("north is up, east is right, and a heading leads there", () => {
    const from = spot(10, 20);
    for (const [way, lat, lon] of [[0, 11, 20], [90, 10, 21.015], [180, 9, 20], [270, 10, 18.985]] as const) {
      const to = heading(10, 20, way);
      const a = Math.PI / 180;
      const p = place([0, 1, 2].map((i) => from[i]! * Math.cos(a) + to[i]! * Math.sin(a)) as [number, number, number]);
      expect(Math.abs(p.lat - lat)).toBeLessThan(0.02);
      expect(Math.abs(p.lon - lon)).toBeLessThan(0.02);
    }
  });
  it("a way over the round stays on it and starts and ends where it should", () => {
    const pts = arc(spot(28.6, 77.1), spot(-33.9, 151.2), 0);
    expect(Math.max(...pts.map((p) => Math.abs(Math.hypot(...p) - 1.002)))).toBeLessThan(1e-9);
    const long = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1], p[2] - pts[i]![2]), 0) * KM;
    expect(long).toBeGreaterThan(10_300);
    expect(long).toBeLessThan(10_600);
  });
  it("the sun stands where astronomers say", () => {
    for (const t of ["2026-03-20T12:00:00Z", "2026-06-21T03:00:00Z", "2026-12-25T06:30:00Z", "2027-09-01T21:17:00Z"]) {
      const at = new Date(t);
      const s = place(sun(at.getTime()));
      const o = new Observer(s.lat, s.lon, 0);
      const e = Equator(Body.Sun, at, o, true, true);
      expect(Horizon(at, o, e.ra, e.dec).altitude).toBeGreaterThan(89.6);
    }
  });
  it("knows the country under a finger, also over the date line, and that the sea is none", () => {
    expect([[17.4, 78.5], [52.5, 13.4], [35.7, 139.5], [-25, 135], [66, 179], [66, -175], [40, -100]].map(([a, b]) => earth.at(a!, b!))).toEqual(["India", "Germany", "Japan", "Australia", "Russia", "Russia", "United States of America"]);
    expect(earth.at(0, -30)).toBeUndefined();
  });
  it("draws no line around the whole world", () => {
    for (const a of [earth.lines.coasts, earth.lines.borders]) {
      expect(a.length).toBeGreaterThan(9000);
      let most = 0;
      for (let i = 0; i < a.length; i += 6) most = Math.max(most, 1 - dot([a[i]!, a[i + 1]!, a[i + 2]!], [a[i + 3]!, a[i + 4]!, a[i + 5]!]));
      // Two degrees at the most.
      expect(most).toBeLessThan(0.0006);
    }
  });
});
describe("the sky", () => {
  it("stands over a place as it does there", () => {
    const at = new Date("2026-12-25T15:00:00Z");
    for (const [lat, lon] of [[17.4, 78.5], [-33.9, 151.2], [60, -5]] as const) {
      const m = overhead(lat, lon, at);
      // Sirius and the pole star.
      for (const [ra, dec] of [[6.752, -16.73], [2.532, 89.26], [18.616, 38.79]] as const) {
        const [a, d] = [(ra * Math.PI) / 12, (dec * Math.PI) / 180];
        const v = new Vector3(Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)).applyMatrix4(m);
        const h = Horizon(at, new Observer(lat, lon, 0), ra, dec);
        expect(Math.abs((Math.asin(v.y) * 180) / Math.PI - h.altitude)).toBeLessThan(0.1);
        const az = ((Math.atan2(v.x, -v.z) * 180) / Math.PI + 360) % 360;
        if (h.altitude < 80) expect(Math.abs(((az - h.azimuth + 540) % 360) - 180)).toBeLessThan(0.6);
      }
    }
  });
  it("has the stars one can see, and names for the bright ones", () => {
    expect(stars.stars.length / 4).toBeGreaterThan(1500);
    expect(Object.values(stars.names)).toEqual(expect.arrayContaining(["Sirius", "Vega", "Betelgeuse", "Polaris"]));
    expect(stars.figures.map((f) => f[0])).toEqual(expect.arrayContaining(["Orion", "Cassiopeia"]));
  });
});
