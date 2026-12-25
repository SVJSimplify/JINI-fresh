import { describe, expect, it } from "vitest";
import { placeAt, worldAt, type Track } from "../src/globe/past";

const t = (points: Track["points"]): Track => ({ id: "f:1", layer: "flights", name: "AIC302", info: "AIC302.", points });
describe("the world at another time", () => {
  it("puts a plane between the two places it was seen at", () => {
    const a = t([[0, 10, 20, 8, 90, 700], [60_000, 11, 22, 10, 95, 800], [120_000, 12, 24, 10, 95, 800]]);
    expect(placeAt(a, 30_000)).toMatchObject({ lat: 10.5, lon: 21, up: 9, way: 95 });
    expect(placeAt(a, 90_000)).toMatchObject({ lat: 11.5, lon: 23 });
    expect(placeAt(a, -30_000)).toBeUndefined();
    expect(placeAt(a, 150_000)).toMatchObject({ lat: 12 });
    expect(placeAt(a, 400_000)).toBeUndefined();
  });
  it("goes the short way over the date line, and invents nothing in a long gap", () => {
    expect(placeAt(t([[0, 0, 179, 1, 90, 1], [60_000, 0, -179, 1, 90, 1]]), 30_000)!.lon).toBeCloseTo(-180, 5);
    const g = t([[0, 0, 0, 1, 90, 1], [3600_000, 5, 5, 1, 90, 1]]);
    expect(placeAt(g, 1800_000)).toBeUndefined();
    expect(placeAt(g, 3600_000)).toMatchObject({ lat: 5 });
  });
  it("shows earthquakes from when they happened", () => {
    const q = (id: string, at: number) => ({ id, layer: "quakes", name: id, lat: 0, lon: 0, info: "", at });
    const h = { from: 0, to: 100, quakes: [q("a", 10), q("b", 50)], tracks: [] };
    expect([5, 20, 60].map((x) => worldAt(h, x).quakes.map((m) => m.id))).toEqual([[], ["a"], ["a", "b"]]);
  });
});
