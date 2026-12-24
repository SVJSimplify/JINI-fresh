import { describe, expect, it } from "vitest";
import { Gestures, type Hands3D, type SeenHand } from "../src/workshop/gestures";
import { Turn } from "../src/workshop/turn";
import { shapeOf, type Part } from "../src/workshop/shape";
import { STARTERS } from "../../../packages/core/src/workshop-starters";

/** A hand with its fingers up. `pinch` brings thumb and first finger together. */
function hand(side: "Left" | "Right", x: number, y: number, pinch = false, fist = false): SeenHand {
  const p = Array.from({ length: 21 }, () => ({ x, y }));
  const s = 0.2;
  p[0] = { x, y: y + s };
  [5, 9, 13, 17].forEach((base, i) => {
    const fx = x + (i - 1.5) * 0.03;
    for (let k = 0; k < 4; k++) p[base + k] = { x: fx, y: y - (fist ? -0.04 * k : k * 0.05) };
  });
  p[1] = { x: x - 0.04, y: y + 0.14 };
  p[2] = { x: x - 0.07, y: y + 0.1 };
  p[3] = { x: x - 0.1, y: y + 0.06 };
  p[4] = { x: x - 0.13, y: y + 0.03 };
  if (pinch) p[4] = { ...p[8]! };
  return { points: p, side };
}

function stage(at = 0, part = false) {
  const did: [string, ...number[]][] = [];
  const s = {
    amount: at,
    hold: (on: boolean) => void did.push([on ? "hold" : "free"]),
    rotate: (a: number, b: number) => void did.push(["rotate", a, b]),
    scale: (k: number) => void did.push(["scale", k]),
    tilt: (a: number) => void did.push(["tilt", a]),
    explode: (v: number) => void (did.push(["explode", v]), (s.amount = v)),
    grab: (x: number, y: number) => (did.push(["grab", x, y]), part),
    drag: (x: number, y: number) => void did.push(["drag", x, y]),
    drop: () => void did.push(["drop"]),
    hover: () => void did.push(["hover"]),
    unhover: () => void did.push(["unhover"])
  };
  const g = new Gestures(s as Hands3D);
  let t = 0;
  const film = (n: number, f: (k: number) => SeenHand[]) => {
    let last;
    for (let i = 0; i < n; i++) last = g.see(f(n > 1 ? i / (n - 1) : 1), (t += 1 / 30));
    return last!;
  };
  const say = () => did.map((d) => d[0]).filter((d, i, a) => d !== a[i - 1]);
  const sum = (what: string, i = 1) => did.filter((d) => d[0] === what).reduce((a, d) => a + (d[i] as number), 0);
  return { did, film, sum, say, g, s };
}

describe("hands", () => {
  it("an open hand does nothing, a pinch turns it the way the hand goes", () => {
    const { film, did, sum } = stage();
    film(20, (k) => [hand("Right", 0.4 + k * 0.2, 0.5)]);
    expect(did).toEqual([]);
    film(5, () => [hand("Right", 0.6, 0.5, true)]);
    // To the person's right is to the left in the camera's picture.
    expect(film(20, (k) => [hand("Right", 0.6 - k * 0.3, 0.5, true)]).doing).toBe("turn");
    expect(sum("rotate")).toBeGreaterThan(1);
    expect(Math.abs(sum("rotate", 2))).toBeLessThan(0.05);
  });
  it("does not turn when the hand closes, only when it moves", () => {
    const { film, sum } = stage();
    film(10, () => [hand("Right", 0.5, 0.5)]);
    film(20, () => [hand("Right", 0.5, 0.5, true)]);
    expect(Math.abs(sum("rotate"))).toBeLessThan(0.01);
  });
  it("two open hands take it apart and put it together", () => {
    const { film, s } = stage();
    film(15, () => [hand("Right", 0.42, 0.5), hand("Left", 0.58, 0.5)]);
    expect(s.amount).toBe(0);
    film(25, (k) => [hand("Right", 0.42 - k * 0.25, 0.5), hand("Left", 0.58 + k * 0.25, 0.5)]);
    expect(s.amount).toBeGreaterThan(0.8);
    film(25, (k) => [hand("Right", 0.17 + k * 0.25, 0.5), hand("Left", 0.83 - k * 0.25, 0.5)]);
    expect(s.amount).toBeLessThan(0.1);
  });
  it("two pinches bring it closer", () => {
    const { film, did } = stage();
    film(6, () => [hand("Right", 0.4, 0.5, true), hand("Left", 0.6, 0.5, true)]);
    film(25, (k) => [hand("Right", 0.4 - k * 0.15, 0.5, true), hand("Left", 0.6 + k * 0.15, 0.5, true)]);
    expect(did.filter((d) => d[0] === "scale").reduce((a, d) => a * (d[1] as number), 1)).toBeGreaterThan(1.8);
  });
  it("apart, a pinch takes one piece and lets go of it again", () => {
    const { film, did } = stage(1, true);
    film(5, () => [hand("Right", 0.5, 0.5)]);
    expect(film(20, (k) => [hand("Right", 0.5 - k * 0.2, 0.5, true)]).doing).toBe("take");
    film(5, () => [hand("Right", 0.3, 0.5)]);
    expect(did.map((d) => d[0]).filter((d, i, a) => d !== a[i - 1])).toEqual(["grab", "drag", "drop"]);
  });
  it("a hand that is missed for one picture does not let go, one that is gone does", () => {
    const { film, did, g } = stage(1, true);
    film(8, () => [hand("Right", 0.5, 0.5, true)]);
    film(2, () => []);
    film(3, () => [hand("Right", 0.5, 0.5, true)]);
    expect(did.some((d) => d[0] === "drop")).toBe(false);
    film(14, () => []);
    expect(did.filter((d) => d[0] === "drop")).toHaveLength(1);
    g.rest();
  });
  it("fingers that only look closed, because they point at the camera, are not a pinch", () => {
    const { film, did } = stage();
    const h = hand("Right", 0.5, 0.5, true);
    // Flat they lie on each other. In depth there are seven centimetres between them.
    h.world = h.points.map((p) => ({ x: (p.x - 0.5) * 0.5, y: (p.y - 0.5) * 0.5, z: 0 }));
    h.world[4] = { ...h.world[4]!, z: 0.07 };
    film(20, () => [h]);
    expect(did.some((d) => d[0] === "hold")).toBe(false);
  });
  it("one odd picture neither lets go nor takes hold", () => {
    const { film, say } = stage();
    film(10, () => [hand("Right", 0.5, 0.5, true)]);
    film(1, () => [hand("Right", 0.5, 0.5)]);
    film(10, () => [hand("Right", 0.5, 0.5, true)]);
    expect(say().filter((d) => d !== "rotate")).toEqual(["hold"]);
  });
  it("two hands stay who they are when the camera mixes up left and right", () => {
    const { film, sum, did } = stage();
    film(10, () => [hand("Right", 0.3, 0.5, true), hand("Left", 0.7, 0.5, true)]);
    film(10, (k) => (Math.round(k * 9) % 2 ? [hand("Right", 0.7, 0.5, true), hand("Left", 0.3, 0.5, true)] : [hand("Right", 0.3, 0.5, true), hand("Left", 0.7, 0.5, true)]));
    expect(Math.abs(sum("tilt"))).toBeLessThan(0.02);
    expect(did.filter((d) => d[0] === "scale").every((d) => Math.abs((d[1] as number) - 1) < 0.02)).toBe(true);
  });
  it("after two hands, the one that is left does not go on turning it", () => {
    const { film, did } = stage();
    film(10, () => [hand("Right", 0.3, 0.5, true), hand("Left", 0.7, 0.5, true)]);
    film(6, () => [hand("Right", 0.3, 0.5, true), hand("Left", 0.7, 0.5)]);
    const n = did.length;
    film(20, (k) => [hand("Right", 0.3 + k * 0.3, 0.5, true), hand("Left", 0.8, 0.5)]);
    expect(did.slice(n).some((d) => d[0] === "rotate")).toBe(false);
  });
  it("a hand that trembles holds it still, and one that moves is followed closely", () => {
    let seed = 5;
    const tremble = () => (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 0.006;
    const still = stage();
    still.film(60, () => [hand("Right", 0.5 + tremble(), 0.5 + tremble(), true)]);
    const steps = still.did.filter((d) => d[0] === "rotate").map((d) => d[1] as number);
    let at = 0;
    const way = steps.map((v) => (at += v));
    expect(Math.max(...way.slice(10)) - Math.min(...way.slice(10))).toBeLessThan(0.05);
    // Half the picture in half a second: at the end most of it has arrived.
    const quick = stage();
    quick.film(6, () => [hand("Right", 0.7, 0.5, true)]);
    quick.film(15, (k) => [hand("Right", 0.7 - k * 0.4, 0.5, true)]);
    expect(quick.sum("rotate")).toBeGreaterThan((0.4 / 0.76) * 5.2 * 0.86);
  });
});

describe("turning", () => {
  /** A hand that turns it by one radian in a second, seen so many times a second, drawn 60 times a second. */
  const hold = (seen: number) => {
    const w = new Turn();
    let most = 0;
    w.hold(true, 0);
    for (let f = 0; f <= 60; f++) {
      const t = f / 60;
      if (f && f % Math.round(60 / seen) === 0) w.by(1 / seen, 0, t);
      w.step(1 / 60, true);
      most = Math.max(most, w.yaw - 0.6 - t);
    }
    return { w, most };
  };
  it.each([60, 30, 12])("goes exactly as far as the hand, seen %i times a second", (seen) => {
    const { w, most } = hold(seen);
    for (let i = 0; i < 30; i++) w.step(1 / 60, true);
    expect(w.yaw).toBeCloseTo(1.6, 2);
    expect(most).toBeLessThan(0.02);
  });
  it("swings on when it is let go in motion, the same for a slow and a quick camera", () => {
    const far = [60, 30, 12].map((seen) => {
      const { w } = hold(seen);
      w.hold(false, 1.01);
      for (let i = 0; i < 240; i++) w.step(1 / 60, true);
      return w.yaw - 1.6;
    });
    for (const f of far) expect(f).toBeGreaterThan(0.15), expect(f).toBeLessThan(0.4);
    expect(Math.max(...far) - Math.min(...far)).toBeLessThan(0.08);
  });
  it("stays where it is when the hand rested before letting go", () => {
    const { w } = hold(30);
    w.hold(false, 1.4);
    for (let i = 0; i < 120; i++) w.step(1 / 60, true);
    expect(w.yaw).toBeCloseTo(1.6, 2);
  });
});

describe("shapes", () => {
  const all: Partial<Part>[] = [
    { shape: "box", size: [1, 2, 3] },
    { shape: "cylinder", r: 1, h: 2 },
    { shape: "cylinder", r: 1, h: 2, r2: 0 },
    { shape: "cylinder", r: 1, h: 2, hole: 0.5, arc: 200 },
    { shape: "sphere", r: 1 },
    { shape: "sphere", r: 1, arc: 90 },
    { shape: "capsule", r: 0.5, h: 2 },
    { shape: "torus", r: 1, r2: 0.2 },
    { shape: "torus", r: 1, r2: 0.2, arc: 120 },
    { shape: "extrude", points: [[0, 0], [1, 0], [0, 1]], h: 0.2 },
    { shape: "gear", r: 1, h: 0.2, teeth: 12, hole: 0.3 },
    { shape: "spring", r: 1, r2: 0.05, h: 2, turns: 5 },
    { shape: "blob", r: 1 },
    { shape: "text", text: "Jini", h: 0.1, size: [1, 1, 0.1] }
  ];
  const ok = async (p: Partial<Part>) => {
    const g = await shapeOf({ name: "x", at: [0, 0, 0], material: "metal", ...p } as Part, 5);
    const pos = g.attributes.position!.array as Float32Array;
    const nor = g.attributes.normal!.array as Float32Array;
    expect(pos.length).toBeGreaterThan(30);
    expect(pos.length).toBe(nor.length);
    expect(pos.every(Number.isFinite) && nor.every(Number.isFinite)).toBe(true);
    // Faces look outwards: what a face says and what its light says agree.
    let good = 0;
    let bad = 0;
    for (let i = 0; i < pos.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => [pos[i + k]!, pos[i + k + 1]!, pos[i + k + 2]!]) as [number[], number[], number[]];
      const u = b.map((v, k) => v - a[k]!);
      const w = c.map((v, k) => v - a[k]!);
      const f = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const d = f.reduce((s, v, k) => s + v * (nor[i + k]! + nor[i + 3 + k]! + nor[i + 6 + k]!), 0);
      if (Math.abs(d) > 1e-9) d > 0 ? good++ : bad++;
    }
    expect(bad / (good + bad), JSON.stringify(p).slice(0, 80)).toBeLessThan(0.02);
  };
  it.each(all.map((p) => [`${p.shape}${p.arc ? ` ${p.arc}°` : ""}${p.hole ? " with a hole" : ""}`, p] as const))("%s is whole and faces outwards", (_n, p) => ok(p));
  it("stays right when it is mirrored", () => ok({ shape: "box", size: [1, 2, 3], at: [2, 0, 0], turn: [10, 20, 30], mirror: "x", ring: { count: 5, radius: 2, axis: "y" } }));
  it("draws every part of the models that come with Jini", async () => {
    for (const s of STARTERS) for (const p of s.model.parts) await ok(p as Part);
  }, 60000);
});
