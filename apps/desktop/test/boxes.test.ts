import { describe, expect, it } from "vitest";
import { corners, figures, frames } from "../src/globe/boxes";
import type { Mark } from "../src/globe/stage";

const m = (over: Partial<Mark>): Mark => ({ id: "f:1", layer: "flights", name: "AIC302", lat: 0, lon: 0, info: "", ...over });
describe("the frames around what is in view", () => {
  it("says how high and how fast, the way a radar does", () => {
    expect(figures(m({ up: 10.363, fast: 852 }))).toBe("FL340 460 kt");
    expect(figures(m({ layer: "ships", fast: 26 }))).toBe("14 kt");
    expect(figures(m({ layer: "satellites", up: 419.6 }))).toBe("420 km");
    expect(figures(m({ layer: "quakes" }))).toBe("");
  });
  it("frames the closest to the middle, always the one that is meant, and never too many", () => {
    const all = Array.from({ length: 50 }, (_, i) => ({ m: m({ id: `f:${i}`, name: `P${i}` }), x: i * 10, y: 50, loud: i === 49 }));
    const f = frames(all, 5, 100, 100);
    expect(f.map((b) => b.name)).toEqual(["P49", "P5", "P4", "P6", "P3"]);
    const mixed = [{ m: m({ layer: "cameras", name: "Road" }), x: 50, y: 50, loud: false }, { m: m({}), x: 0, y: 0, loud: false }, { m: m({ layer: "weather" }), x: 50, y: 50, loud: false }];
    expect(frames(mixed, 9, 100, 100).map((b) => b.name)).toEqual(["AIC302", "Road"]);
    expect(frames([{ m: m({ layer: "pin" }), x: 1, y: 1, loud: false }], 5, 9, 9)).toEqual([]);
  });
  it("draws four corners for what moves and two for what stands", () => {
    const count = (still: boolean) => {
      let n = 0;
      corners({ moveTo: () => void n++, lineTo: () => undefined }, { x: 20, y: 20, half: 10, still });
      return n;
    };
    expect([count(false), count(true)]).toEqual([4, 2]);
  });
});
