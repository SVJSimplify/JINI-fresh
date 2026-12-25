import { describe, expect, it } from "vitest";
import { EXTRAS, Gestures, type Arm, type Hands3D, type SeenHand } from "../src/workshop/gestures";
import { Shutter } from "../src/workshop/shutter";
import { verdict } from "../src/workshop/speed";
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
    unhover: () => void did.push(["unhover"]),
    shift: (a: number, b: number) => void did.push(["shift", a, b]),
    flip: (w: number) => void did.push(["flip", w]),
    save: () => void did.push(["save"]),
    reset: () => void did.push(["reset"]),
    swap: () => void did.push(["swap"]),
    still: () => void did.push(["still"]),
    near: (x: number) => (did.push(["near", x]), true)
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

/** Another shape of the hand: which fingers are out (first to little), and the thumb up. */
function sign(x: number, y: number, out: number[], thumb = false): SeenHand {
  const h = hand("Right", x, y, false, true);
  for (const f of out) for (let k = 0; k < 4; k++) h.points[5 + f * 4 + k] = { x: x + (f - 1.5) * 0.03, y: y - k * 0.05 };
  // The thumb of a fist lies over the fingers, not near the first one's tip.
  h.points[2] = { x: x - 0.05, y: y + 0.08 };
  h.points[3] = { x: x - 0.09, y: y + 0.02 };
  h.points[4] = thumb ? { x: x - 0.09, y: y - 0.16 } : { x: x - 0.1, y: y + 0.03 };
  return h;
}

describe("extra movements", () => {
  const swipe = (k: number) => [hand("Right", 0.75 - 0.5 * k, 0.5)];
  const does = (e: (typeof EXTRAS)[number], f: (s: ReturnType<typeof stage>) => void, on = true, at = 0) => {
    const s = stage(at);
    if (on) s.g.extra = new Set([e]);
    f(s);
    return s;
  };
  const what: [(typeof EXTRAS)[number], string, (s: ReturnType<typeof stage>) => void][] = [
    ["swipe", "flip", (s) => (s.film(6, () => swipe(0)), s.film(7, swipe))],
    ["thumb", "save", (s) => s.film(30, () => [sign(0.5, 0.6, [], true)])],
    ["peace", "swap", (s) => s.film(30, () => [sign(0.5, 0.5, [0, 1])])],
    ["stop", "still", (s) => s.film(45, () => [hand("Right", 0.5, 0.5)])],
    ["fist", "shift", (s) => (s.film(12, () => [sign(0.5, 0.5, [])]), s.film(12, (k) => [sign(0.5 - 0.2 * k, 0.5, [])]))],
    ["home", "reset", (s) => (s.film(8, () => [hand("Left", 0.2, 0.5), hand("Right", 0.8, 0.5)]), s.film(14, (k) => [hand("Left", 0.2 + 0.24 * k, 0.5), hand("Right", 0.8 - 0.24 * k, 0.5)]))],
    ["city", "near", (s) => s.film(6, () => [hand("Right", 0.5, 0.5, true)])],
    ["twist", "tilt", (s) => (s.film(8, () => [hand("Right", 0.5, 0.5, true)]), s.film(14, (k) => [turned(hand("Right", 0.5, 0.5, true), k * 0.7)]))]
  ];
  function turned(h: SeenHand, a: number): SeenHand {
    const o = { x: 0.5, y: 0.5 };
    return { ...h, points: h.points.map((p) => ({ x: o.x + (p.x - o.x) * Math.cos(a) - ((p.y - o.y) * Math.sin(a)) / (4 / 3), y: o.y + (p.x - o.x) * (4 / 3) * Math.sin(a) + (p.y - o.y) * Math.cos(a) })) };
  }
  it.each(what)("%s: %s, once it is switched on, and once each time", (e, name, f) => {
    const s = does(e, f);
    expect(s.say()).toContain(name);
    if (!["shift", "tilt"].includes(name)) expect(s.did.filter((d) => d[0] === name)).toHaveLength(1);
    expect(does(e, f, false).say()).not.toContain(name);
  });
  it("a swipe tells left from right, and the way back is not another one", () => {
    const s = does("swipe", (s) => (s.film(6, () => swipe(0)), s.film(7, swipe), s.film(14, (k) => swipe(1 - k))));
    // To the left in the picture is to the right for the person.
    expect(s.did.filter((d) => d[0] === "flip")).toEqual([["flip", -1]]);
  });
  it("with all of them on, the five from before still work", () => {
    const s = stage();
    s.g.extra = new Set(EXTRAS.filter((e) => e !== "city"));
    s.film(6, () => [hand("Right", 0.5, 0.5, true)]);
    s.film(12, (k) => [hand("Right", 0.5 - 0.2 * k, 0.5, true)]);
    expect(s.sum("rotate")).toBeGreaterThan(0.8);
    expect(s.did.some((d) => ["flip", "save", "swap", "shift"].includes(d[0]))).toBe(false);
  });
});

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
  it("the first finger alone points, and it points with its tip", () => {
    const { film, did } = stage();
    const point = () => {
      const h = hand("Right", 0.4, 0.5, false, true);
      [5, 6, 7, 8].forEach((i, k) => (h.points[i] = { x: 0.355, y: 0.5 - k * 0.05 }));
      return h;
    };
    const last = film(25, () => [point()]);
    expect(last.doing).toBe("point");
    expect(did.at(-1)![0]).toBe("hover");
    // Where the tip is, not the middle of the hand.
    expect(last.hands[0]!.y).toBeLessThan(0.36);
    expect(film(25, () => [hand("Right", 0.4, 0.5, false, true)]).doing).not.toBe("point");
  });
  it("does not turn when the hand closes, only when it moves", () => {
    const { film, sum } = stage();
    film(10, () => [hand("Right", 0.5, 0.5)]);
    film(20, () => [hand("Right", 0.5, 0.5, true)]);
    expect(Math.abs(sum("rotate"))).toBeLessThan(0.01);
  });
  const apart = (d: number, y = 0.5) => [hand("Right", 0.5 - d / 2, y), hand("Left", 0.5 + d / 2, y)];
  it("two open hands take it apart, and palms that meet put it together", () => {
    const { film, s } = stage();
    film(15, () => apart(0.3));
    expect(s.amount).toBe(0);
    film(25, (k) => apart(0.3 + k * 0.5));
    expect(s.amount).toBeGreaterThan(0.9);
    film(25, (k) => apart(0.8 - k * 0.62));
    expect(s.amount).toBe(0);
    // And apart again, without letting go in between.
    film(25, (k) => apart(0.18 + k * 0.5));
    expect(s.amount).toBeGreaterThan(0.8);
  });
  it("stays apart when the hands sink, rest, or come back a little", () => {
    const { film, s } = stage();
    film(8, () => apart(0.3));
    film(15, (k) => apart(0.3 + k * 0.55));
    const full = s.amount;
    expect(full).toBeGreaterThan(0.9);
    film(25, (k) => apart(0.85 - k * 0.45, 0.5 + k * 0.35));
    film(14, () => []);
    film(20, () => apart(0.4, 0.6));
    expect(s.amount).toBeGreaterThanOrEqual(full);
  });
  it.each([5, 7, 10])("a quick pull in %i pictures counts", (n) => {
    const { film, s } = stage();
    film(3, () => apart(0.28));
    film(n, (k) => apart(0.28 + k * 0.55));
    expect(s.amount).toBeGreaterThan(0.75);
  });
  it("thrown apart until the camera loses both hands, it goes all the way", () => {
    const { film, s } = stage();
    film(3, () => apart(0.28));
    film(4, (k) => apart(0.28 + k * 0.32));
    film(14, () => []);
    expect(s.amount).toBe(1);
  });
  it("fingers that blur for a moment do not end it", () => {
    const { film, s } = stage();
    film(4, () => apart(0.28));
    film(14, (k) => (k > 0.2 && k < 0.45 ? [hand("Right", 0.5 - (0.28 + k * 0.5) / 2, 0.5, false, true), hand("Left", 0.5 + (0.28 + k * 0.5) / 2, 0.5, false, true)] : apart(0.28 + k * 0.5)));
    expect(s.amount).toBeGreaterThan(0.8);
  });
  it("a quick swipe with a pinch turns it as far as a slow one, also when some pictures are missed", () => {
    const go = (n: number, miss: (k: number) => boolean) => {
      const { film, sum } = stage();
      film(5, () => [hand("Right", 0.75, 0.5, true)]);
      film(n, (k) => (miss(k) ? [] : [hand("Right", 0.75 - k * 0.5, 0.5, true)]));
      film(6, () => [hand("Right", 0.25, 0.5, true)]);
      return sum("rotate");
    };
    const slow = go(40, () => false);
    expect(go(5, () => false)).toBeGreaterThan(slow * 0.93);
    expect(go(8, (k) => k > 0.3 && k < 0.65)).toBeGreaterThan(slow * 0.93);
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
  it("hands that cross stay who they are, also while one covers the other", () => {
    const { film } = stage();
    const at = (k: number) => 0.25 + 0.5 * k;
    const first = film(4, () => [hand("Right", at(0), 0.5), hand("Left", 1 - at(0), 0.5)]).hands;
    // The camera sees only one of them in the middle, and mixes up the order after that.
    const seen: number[][] = [];
    for (let i = 1; i <= 30; i++) {
      const k = i / 30;
      const [r, l] = [hand("Right", at(k), 0.5), hand("Left", 1 - at(k), 0.5)];
      const v = film(1, () => (Math.abs(at(k) - 0.5) < 0.09 ? [i % 2 ? r : l] : i > 15 ? [l, r] : [r, l]));
      seen.push(v.hands.map((h) => h.id));
      expect(v.hands, `picture ${i}`).toHaveLength(2);
    }
    const end = film(1, () => [hand("Left", 1 - at(1), 0.5), hand("Right", at(1), 0.5)]).hands;
    const x = (hs: typeof end, id: number) => hs.find((h) => h.id === id)!.points[0]!.x;
    for (const h of first) expect(Math.sign(x(end, h.id) - 0.5)).toBe(-Math.sign(h.points[0]!.x - 0.5));
  });

  it("a hand that is not seen for a moment goes on the way it went, and does not jump", () => {
    const { film } = stage();
    film(12, (k) => [hand("Right", 0.3 + 0.12 * k, 0.5), hand("Left", 0.8, 0.5)]);
    const was = film(1, () => [hand("Right", 0.431, 0.5), hand("Left", 0.8, 0.5)]).hands[0]!.points[0]!.x;
    const v = film(3, () => [hand("Left", 0.8, 0.5)]).hands.find((h) => h.guess)!;
    expect(v.points[0]!.x).toBeLessThan(was - 0.015);
    expect(film(30, () => [hand("Left", 0.8, 0.5)]).hands).toHaveLength(1);
  });

  it("goes by the arm a hand hangs on, and draws it", () => {
    const { film, g } = stage();
    const arm = (x: number): Arm => ({ shoulder: { x: 0.5, y: 0.6 }, elbow: { x, y: 0.95 }, wrist: { x, y: 0.7 }, sure: 0.9 });
    film(3, () => [hand("Right", 0.3, 0.5), hand("Left", 0.7, 0.5)]);
    g.limbs([arm(0.3), arm(0.7)], 0.1);
    const v = film(1, () => [hand("Right", 0.3, 0.5), hand("Left", 0.7, 0.5)]).hands;
    expect(v[0]!.arm).toHaveLength(3);
    expect(v[0]!.arm![2]).toEqual({ x: v[0]!.points[0]!.x, y: v[0]!.points[0]!.y });
    // One is covered, and its wrist went up to 0.45 meanwhile: that is where the hand is drawn.
    film(1, () => [hand("Left", 0.7, 0.5)]);
    g.limbs([arm(0.45), arm(0.7)], 0.17);
    const c = film(1, () => [hand("Left", 0.7, 0.5)]).hands.find((h) => h.guess)!;
    expect(c.points[0]!.x).toBeCloseTo((1 - 0.45 - 0.12) / 0.76, 1);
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

it("says which part is the slow one: the camera, the PC, or none", () => {
  const good = { camera: 30, found: 29, drawn: 60, finding: 18, behind: 80 };
  expect(verdict(good).ok).toBe(true);
  expect(verdict({ ...good, camera: 12, found: 12 }).says).toContain("camera is the slow part: 12");
  expect(verdict({ ...good, found: 9, finding: 104 }).says).toContain("Finding hands is the slow part");
  expect(verdict({ ...good, drawn: 14 }).says).toContain("Drawing is the slow part");
});

describe("a camera that is slow in dim light", () => {
  const camera = (o: { caps?: object; works?: boolean; fails?: boolean } = {}) => {
    const asked: Record<string, unknown>[] = [];
    let short = false;
    const lens = {
      getCapabilities: () => o.caps ?? { exposureMode: ["continuous", "manual"], exposureTime: { min: 3, max: 2047, step: 1 }, brightness: { min: 0, max: 255, step: 1 } },
      getSettings: () => ({ exposureMode: "continuous", exposureTime: 700, brightness: 128 }),
      applyConstraints: async (c: { advanced?: Record<string, unknown>[] }) => {
        if (o.fails) throw new Error("no");
        asked.push(c.advanced![0]!);
        short = c.advanced![0]!.exposureMode === "manual";
      }
    };
    return { asked, s: new Shutter(lens as never), rate: () => (short && o.works !== false ? 30 : 12) };
  };
  const watch = async (c: ReturnType<typeof camera>, seconds: number, from = 1) => {
    for (let i = 0; i < seconds * 10; i++) {
      c.s.see(c.rate(), from + i * 100);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  it("gets a shorter shutter and more brightness, and its own setting back at the end", async () => {
    const c = camera();
    await watch(c, 8);
    expect(c.s.helps).toBe(true);
    expect(c.asked.at(-1)).toMatchObject({ exposureMode: "manual", exposureTime: 250, brightness: expect.any(Number) });
    expect(c.asked).toHaveLength(2);
    await c.s.back();
    expect(c.asked.at(-1)).toEqual({ exposureMode: "continuous", brightness: 128 });
  });
  it("is left as it was when that does not help", async () => {
    const c = camera({ works: false });
    await watch(c, 12);
    expect(c.s.helps).toBe(false);
    expect(c.asked.at(-1)).toEqual({ exposureMode: "continuous", brightness: 128 });
    expect(c.asked).toHaveLength(3);
  });
  it("is not touched when it is quick, or cannot be set", async () => {
    const quick = camera();
    for (let i = 0; i < 100; i++) quick.s.see(29, 1 + i * 100);
    const old = camera({ caps: {} });
    await watch(old, 8);
    const no = camera({ fails: true });
    await watch(no, 8);
    expect([quick.asked, old.asked, no.asked]).toEqual([[], [], []]);
  });
  it("the model glides on between two pictures, and does not run away", () => {
    const way = (gap: number) => {
      const w = new Turn();
      w.gap = gap;
      w.hold(true, 0);
      const steps: number[] = [];
      let was = w.yaw;
      for (let f = 0; f < 120; f++) {
        // Twelve pictures a second from the camera, sixty of the window. The hand goes evenly.
        if (f % 5 === 0) w.by(0.1, 0, f / 60);
        w.step(1 / 60, true);
        if (f > 40) steps.push(w.yaw - was);
        was = w.yaw;
      }
      const mean = steps.reduce((a, b) => a + b) / steps.length;
      return { mean, rough: Math.sqrt(steps.reduce((a, b) => a + (b - mean) ** 2, 0) / steps.length) / mean };
    };
    expect(way(0.083).mean).toBeCloseTo(0.02, 2);
    expect(way(0.083).rough).toBeLessThan(way(0).rough * 0.6);
  });
});
