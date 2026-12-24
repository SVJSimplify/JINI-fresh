import { BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Curve, ExtrudeGeometry, IcosahedronGeometry, Matrix4, Path, Quaternion, Shape, SphereGeometry, Vector2, Vector3 } from "three";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { FontLoader, type Font } from "three/examples/jsm/loaders/FontLoader.js";

/** The parts of a model, as the core keeps them (workshop.ts there). */
type V3 = [number, number, number];
export interface Part {
  name: string;
  note?: string;
  shape: "box" | "cylinder" | "sphere" | "capsule" | "torus" | "lathe" | "extrude" | "pipe" | "gear" | "spring" | "blob" | "text";
  size?: V3;
  r?: number;
  r2?: number;
  hole?: number;
  h?: number;
  points?: [number, number][];
  path?: V3[];
  smooth?: boolean;
  teeth?: number;
  turns?: number;
  arc?: number;
  round?: number;
  text?: string;
  at: V3;
  turn?: V3;
  scale?: V3;
  material: string;
  color?: string;
  ring?: { count: number; radius: number; axis: "x" | "y" | "z"; start?: number };
  row?: { count: number; step: V3 };
  mirror?: "x" | "y" | "z";
  group?: string;
  spin?: V3;
  pivot?: V3;
  swing?: { axis: "x" | "y" | "z"; degrees: number; seconds: number };
  pull?: V3;
}
export interface Model {
  name: string;
  about?: string;
  parts: Part[];
}

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const AXIS = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };

// ------------------------------------------------------------------ outlines

/** Corners become small arcs. An edge nobody rounded is what makes things look like a computer drew them. */
function soften(pts: Vector2[], r: number, closed: boolean): Vector2[] {
  if (r <= 0 || pts.length < 3) return pts;
  const out: Vector2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(p);
      continue;
    }
    const a = pts[(i + n - 1) % n]!;
    const b = pts[(i + 1) % n]!;
    const u = a.clone().sub(p);
    const v = b.clone().sub(p);
    const [lu, lv] = [u.length(), v.length()];
    if (!lu || !lv) continue;
    const bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, u.dot(v) / (lu * lv))));
    if (bend < 0.3) {
      out.push(p);
      continue;
    }
    const cut = Math.min(r * Math.tan(bend / 2), lu * 0.45, lv * 0.45);
    const from = p.clone().addScaledVector(u, cut / lu);
    const to = p.clone().addScaledVector(v, cut / lv);
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      out.push(new Vector2((1 - t) ** 2 * from.x + 2 * t * (1 - t) * p.x + t * t * to.x, (1 - t) ** 2 * from.y + 2 * t * (1 - t) * p.y + t * t * to.y));
    }
  }
  return out;
}

const curved = (pts: Vector2[], closed: boolean, each = 7): Vector2[] =>
  new CatmullRomCurve3(pts.map((p) => new Vector3(p.x, p.y, 0)), closed, "centripetal").getPoints(pts.length * each).map((p) => new Vector2(p.x, p.y));

const reach = (pts: Vector2[]) => {
  const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)];
  return Math.min(Math.max(...xs) - Math.min(...xs) || Infinity, Math.max(...ys) - Math.min(...ys) || Infinity);
};

/** An outline turned around y. Normals follow the outline and break where it has an edge. */
function revolve(line: Vector2[], segs: number, arc = 360): BufferGeometry {
  const pts = line.filter((p, i) => !i || p.distanceTo(line[i - 1]!) > 1e-5).map((p) => new Vector2(Math.max(0, p.x), p.y));
  const whole = arc >= 359.9;
  const n = Math.max(6, Math.round((segs * arc) / 360));
  const side: Vector2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pts[i + 1]!.clone().sub(pts[i]!).normalize();
    side.push(new Vector2(d.y, -d.x));
  }
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const ringOf = (p: Vector2, m: Vector2) => {
    const at = pos.length / 3;
    for (let k = 0; k <= n; k++) {
      const a = ((k / n) * arc * RAD) % TAU;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      pos.push(p.x * s, p.y, p.x * c);
      nor.push(m.x * s, m.y, m.x * c);
    }
    return at;
  };
  for (let i = 0; i < side.length; i++) {
    const m = side[i]!;
    const near = (o: Vector2 | undefined) => (o && o.dot(m) > 0.8 ? o.clone().add(m).normalize() : m);
    const a = ringOf(pts[i]!, near(side[i - 1]));
    const b = ringOf(pts[i + 1]!, near(side[i + 1]));
    for (let k = 0; k < n; k++) {
      if (pts[i]!.x > 1e-6) idx.push(a + k, a + k + 1, b + k);
      if (pts[i + 1]!.x > 1e-6) idx.push(a + k + 1, b + k + 1, b + k);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
  g.setIndex(idx);
  // Cut open, one looks at the two ends of the wall.
  const onAxis = pts[0]!.x < 1e-6 && pts.at(-1)!.x < 1e-6;
  if (whole || pts.length < 3 || (!onAxis && pts[0]!.distanceTo(pts.at(-1)!) > reach(pts) * 0.6)) return g;
  const face = new ExtrudeGeometry(new Shape(pts), { depth: 0.0001, bevelEnabled: false });
  const ends = [0, arc * RAD].map((a) => {
    const f = face.clone().applyMatrix4(new Matrix4().makeRotationY(a - Math.PI / 2));
    return bare(f);
  });
  return mergeGeometries([bare(g), ...ends])!;
}

/** Only what every shape has, so any two can be put together. */
function bare(g: BufferGeometry): BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(f.attributes)) if (k !== "position" && k !== "normal") f.deleteAttribute(k);
  return f;
}

/** A round limb along a curve, thick or thin at the end, closed with soft caps. */
function limb(curve: Curve<Vector3>, steps: number, sides: number, r: (t: number) => number, closed = false): BufferGeometry {
  const f = curve.computeFrenetFrames(steps, closed);
  const pos: number[] = [];
  const idx: number[] = [];
  const ringAt = (c: Vector3, i: number, rad: number, along = 0) => {
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * TAU;
      const p = c
        .clone()
        .addScaledVector(f.normals[i]!, Math.cos(a) * rad)
        .addScaledVector(f.binormals[i]!, Math.sin(a) * rad)
        .addScaledVector(f.tangents[i]!, along);
      pos.push(p.x, p.y, p.z);
    }
  };
  let rings = 0;
  const caps = closed ? 0 : 5;
  const [first, last] = [curve.getPointAt(0), curve.getPointAt(1)];
  for (let c = caps; c > 0; c--, rings++) ringAt(first, 0, Math.max(1e-4, Math.cos((c / caps) * (Math.PI / 2)) * r(0)), -Math.sin((c / caps) * (Math.PI / 2)) * r(0) * 0.7);
  for (let i = 0; i <= steps; i++, rings++) ringAt(curve.getPointAt(i / steps), i, r(i / steps));
  for (let c = 1; c <= caps; c++, rings++) ringAt(last, steps, Math.max(1e-4, Math.cos((c / caps) * (Math.PI / 2)) * r(1)), Math.sin((c / caps) * (Math.PI / 2)) * r(1) * 0.7);
  for (let i = 0; i < rings - 1; i++)
    for (let k = 0; k < sides; k++) {
      const a = i * (sides + 1) + k;
      const b = a + sides + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}

function flat(points: [number, number][], depth: number, smooth: boolean | undefined, round: number | undefined, hole?: number): BufferGeometry {
  let pts = points.map(([x, y]) => new Vector2(x, y));
  if (pts[0]!.distanceTo(pts.at(-1)!) < 1e-6) pts.pop();
  if (smooth) pts = curved(pts, true, 6);
  const small = reach(pts);
  const bevel = Math.min(round ?? Math.min(depth * 0.18, small * 0.04, 0.08), depth * 0.45, small * 0.2);
  const s = new Shape(pts);
  if (hole) s.holes.push(new Path().absarc(0, 0, hole + bevel, 0, TAU, true) as Path);
  const inner = Math.max(1e-4, depth - bevel * 2);
  const g = new ExtrudeGeometry(s, { depth: inner, bevelEnabled: bevel > 1e-4, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 40 });
  g.translate(0, 0, -inner / 2);
  return toCreasedNormals(bare(g), 0.55);
}

let font: Promise<Font> | undefined;
const letters = () => (font ??= import("three/examples/fonts/helvetiker_bold.typeface.json").then((d) => new FontLoader().parse(d.default as never)));

/** Something between random and smooth, for lumps. */
export function lumps(x: number, y: number, z: number): number {
  const h = (i: number, j: number, k: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const f = [x - i, y - j, z - k].map((t) => t * t * (3 - 2 * t)) as [number, number, number];
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const plane = (d: number) => mix(mix(h(i, j, k + d), h(i + 1, j, k + d), f[0]), mix(h(i, j + 1, k + d), h(i + 1, j + 1, k + d), f[0]), f[1]);
  return mix(plane(0), plane(1), f[2]);
}

// ------------------------------------------------------------------ one part

async function form(p: Part, fine: number): Promise<BufferGeometry> {
  const seg = (n: number) => Math.max(8, Math.round(n * fine));
  const r = p.r ?? 1;
  const h = p.h ?? 1;
  switch (p.shape) {
    case "box": {
      const [w, t, d] = p.size!;
      const low = Math.min(w, t, d);
      const round = Math.min(p.round ?? Math.min(low * 0.12, 0.08), low * 0.499);
      return round > 1e-4 && fine > 0.4 ? new RoundedBoxGeometry(w, t, d, fine > 0.7 ? 4 : 2, round) : new BoxGeometry(w, t, d);
    }
    case "sphere":
      return new SphereGeometry(r, seg(72), seg(44), 0, TAU, 0, Math.min(180, p.arc ?? 180) * RAD);
    case "capsule":
      return new CapsuleGeometry(r, Math.max(0.001, h - 2 * r), seg(12), seg(40));
    case "cylinder": {
      const top = p.r2 ?? r;
      const low = Math.min(Math.max(r, top), h);
      const round = p.round ?? Math.min(low * 0.08, 0.06);
      const line = p.hole ? [[p.hole, -h / 2], [r, -h / 2], [top, h / 2], [Math.min(p.hole, top), h / 2], [p.hole, -h / 2]] : [[0, -h / 2], [r, -h / 2], [top, h / 2], [0, h / 2]];
      const pts = line.map(([x, y]) => new Vector2(x, y));
      return revolve(p.hole ? [...soften(pts.slice(0, -1), round, true), soften(pts.slice(0, -1), round, true)[0]!] : soften(pts, round, false), seg(r > 0.6 ? 96 : 48), p.arc);
    }
    case "lathe": {
      let pts = p.points!.map(([x, y]) => new Vector2(x, y));
      const loop = pts[0]!.distanceTo(pts.at(-1)!) < reach(pts) * 0.001;
      if (p.smooth) pts = curved(pts, false).map((v) => new Vector2(Math.max(0, v.x), v.y));
      else pts = soften(pts, p.round ?? Math.min(reach(pts) * 0.05, 0.05), loop);
      // Written from the top down, the inside would be out.
      let area = 0;
      for (let i = 0; i < pts.length; i++) area += pts[i]!.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * pts[i]!.y;
      return revolve(area < 0 ? pts.reverse() : pts, seg(110), p.arc);
    }
    case "torus": {
      const n = seg(Math.min(200, 90 + r * 14));
      const line = Array.from({ length: 25 }, (_, i) => new Vector2(r + Math.cos((i / 24) * TAU) * p.r2!, Math.sin((i / 24) * TAU) * p.r2!));
      return revolve(line, n, p.arc);
    }
    case "extrude":
      return flat(p.points!, h, p.smooth, p.round, p.hole);
    case "gear": {
      const n = p.teeth!;
      const tall = Math.min((TAU * r) / n / 1.7, r * 0.22);
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++)
        for (const [a, d] of [[-0.3, -1], [-0.17, 0], [0.17, 0], [0.3, -1]] as const) {
          const t = ((i + a) / n) * TAU;
          pts.push([Math.cos(t) * (r + d * tall + tall / 2), Math.sin(t) * (r + d * tall + tall / 2)]);
        }
      return flat(pts, h, false, p.round ?? Math.min(h * 0.12, tall * 0.2), p.hole).rotateX(-Math.PI / 2);
    }
    case "pipe": {
      const pts = p.path!.map((v) => new Vector3(...v));
      const loop = pts.length > 3 && pts[0]!.distanceTo(pts.at(-1)!) < r * 0.5;
      const curve = pts.length === 2 ? new CatmullRomCurve3([pts[0]!, pts[0]!.clone().lerp(pts[1]!, 0.5), pts[1]!]) : new CatmullRomCurve3(loop ? pts.slice(0, -1) : pts, loop, "centripetal");
      return limb(curve, Math.min(600, seg(pts.length === 2 ? 2 : pts.length * 12)), seg(r > 0.2 ? 28 : 16), (t) => r + ((p.r2 ?? r) - r) * t, loop);
    }
    case "spring": {
      const turns = p.turns!;
      class Helix extends CatmullRomCurve3 {
        override getPoint(t: number, to = new Vector3()) {
          const a = t * turns * TAU;
          return to.set(Math.cos(a) * r, (t - 0.5) * h, Math.sin(a) * r);
        }
      }
      return limb(new Helix(), Math.min(1600, seg(turns * 28)), seg(12), () => p.r2!);
    }
    case "blob": {
      const g = mergeVertices(bare(new IcosahedronGeometry(r, fine > 0.6 ? 24 : 9)), 1e-4);
      const v = g.attributes.position as BufferAttribute;
      const q = new Vector3();
      const seed = p.name.length * 3.7;
      for (let i = 0; i < v.count; i++) {
        q.fromBufferAttribute(v, i).divideScalar(r);
        const k = lumps(q.x * 1.7 + seed, q.y * 1.7, q.z * 1.7) * 0.6 + lumps(q.x * 4 + seed, q.y * 4, q.z * 4) * 0.28 + lumps(q.x * 9, q.y * 9 + seed, q.z * 9) * 0.12;
        q.multiplyScalar(r * (0.74 + k * 0.52));
        v.setXYZ(i, q.x, q.y, q.z);
      }
      g.computeVertexNormals();
      return g;
    }
    case "text": {
      const tall = p.size?.[1] ?? 1;
      const shapes = (await letters()).generateShapes(p.text!, tall);
      const bevel = Math.min(h * 0.2, tall * 0.02);
      const g = new ExtrudeGeometry(shapes, { depth: Math.max(0.001, h - bevel * 2), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 10 });
      g.center();
      return toCreasedNormals(bare(g), 0.5);
    }
  }
}

/** Where each copy of a part stands. */
function places(p: Part): Matrix4[] {
  const own = new Matrix4().compose(new Vector3(), new Quaternion().setFromAxisAngle(AXIS.x, (p.turn?.[0] ?? 0) * RAD).premultiply(new Quaternion().setFromAxisAngle(AXIS.y, (p.turn?.[1] ?? 0) * RAD)).premultiply(new Quaternion().setFromAxisAngle(AXIS.z, (p.turn?.[2] ?? 0) * RAD)), new Vector3(...(p.scale ?? [1, 1, 1])));
  const at = new Matrix4().makeTranslation(...p.at);
  let all = [own];
  if (p.ring) {
    const { count, radius, axis, start = 0 } = p.ring;
    const out = new Matrix4().makeTranslation(axis === "x" ? 0 : radius, axis === "x" ? radius : 0, 0);
    all = Array.from({ length: count }, (_, i) => new Matrix4().makeRotationAxis(AXIS[axis], (i / count) * TAU + start * RAD).multiply(out).multiply(own));
  }
  all = all.map((m) => at.clone().multiply(m));
  if (p.row) all = Array.from({ length: p.row.count }, (_, i) => new Matrix4().makeTranslation(...(p.row!.step.map((s) => s * i) as V3))).flatMap((s) => all.map((m) => s.clone().multiply(m)));
  if (p.mirror) {
    const m = new Matrix4().makeScale(p.mirror === "x" ? -1 : 1, p.mirror === "y" ? -1 : 1, p.mirror === "z" ? -1 : 1);
    all = [...all, ...all.map((x) => m.clone().multiply(x))];
  }
  return all;
}

/** One part with all its copies, as a single piece to draw. */
export async function shapeOf(p: Part, whole: number): Promise<BufferGeometry> {
  const at = places(p);
  // Small things and crowds need fewer corners. Nobody can see them, and the PC would notice.
  const own = Math.max(p.r ?? 0, p.h ?? 0, ...(p.size ?? []), ...(p.points?.flat().map(Math.abs) ?? []), ...(p.path?.flat().map(Math.abs) ?? [0]));
  const fine = Math.min(1, (at.length > 60 ? 0.35 : at.length > 16 ? 0.55 : 1) * Math.min(1, 0.45 + (own / whole) * 5));
  const one = bare(await form(p, fine));
  // Where a point lies in the part itself: the grain of its material follows the part, not the room.
  one.setAttribute("own", (one.attributes.position as BufferAttribute).clone());
  const all = at.map((m) => {
    const g = one.clone().applyMatrix4(m);
    if (m.determinant() < 0) {
      // Mirrored, every triangle would face inwards.
      for (const k of ["position", "normal", "own"] as const) {
        const a = g.attributes[k] as BufferAttribute;
        for (let i = 0; i < a.count; i += 3) for (let c = 0; c < 3; c++) {
          const t = a.getComponent(i + 1, c);
          a.setComponent(i + 1, c, a.getComponent(i + 2, c));
          a.setComponent(i + 2, c, t);
        }
      }
    }
    return g;
  });
  return all.length === 1 ? all[0]! : mergeGeometries(all)!;
}
