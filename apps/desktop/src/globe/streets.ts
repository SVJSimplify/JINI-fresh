import { VectorTile, type VectorTileFeature } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { BufferAttribute, BufferGeometry, CanvasTexture, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, ShaderMaterial, type IUniform } from "three";
import { spot } from "./earth";

/**
 * Streets, water and houses, for when one is close enough to see them. They come as shapes (OpenFreeMap, OpenMapTiles,
 * data of OpenStreetMap) and are drawn here, in the light of the globe. Nothing is loaded from further away.
 */
export interface Word {
  text: string;
  lat: number;
  lon: number;
  /** The more, the sooner it is shown. */
  weight: number;
  /** Seen only from closer than this, in km. */
  from: number;
  tone: "quiet" | "faint";
}
interface Tile {
  key: string;
  z: number;
  x: number;
  y: number;
  mesh?: Mesh<BufferGeometry, ShaderMaterial>;
  words: Word[];
  born: number;
  used: number;
  state: "asked" | "here" | "none";
}
export type GetTile = (z: number, x: number, y: number) => Promise<Uint8Array | null>;

/** From here on, coming closer. */
export const STREETS_KM = 700;
const MOST_Z = 14;
const KEPT = 64;
const RAD = Math.PI / 180;

export const lonOf = (x: number, z: number): number => (x / 2 ** z) * 360 - 180;
export const latOf = (y: number, z: number): number => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD;
export const tileX = (lon: number, z: number): number => ((lon + 180) / 360) * 2 ** z;
export const tileY = (lat: number, z: number): number => ((1 - Math.asinh(Math.tan(Math.max(-85, Math.min(85, lat)) * RAD)) / Math.PI) / 2) * 2 ** z;

/** Which tiles fill the view, those in the middle first. */
export function needed(v: { lat: number; lon: number; km: number }, wide: number, tall: number, coarser = 0, most = 30, how = { from: STREETS_KM, finest: MOST_Z, finer: 0 }): { z: number; x: number; y: number }[] {
  if (v.km > how.from || Math.abs(v.lat) > 84) return [];
  // One tile is drawn over 512 points of the screen.
  const perPoint = (v.km * 1000) / tall;
  const z = Math.max(3, Math.min(how.finest, Math.floor(Math.log2((156543.03 * Math.cos(v.lat * RAD)) / perPoint) - 0.65 + how.finer) - coarser));
  const [dy, dx] = [v.km / 222.6, (v.km * (wide / tall)) / 222.6 / Math.max(0.1, Math.cos(v.lat * RAD))];
  const n = 2 ** z;
  const [x0, x1] = [tileX(v.lon - dx, z), tileX(v.lon + dx, z)].map(Math.floor) as [number, number];
  const [y0, y1] = [tileY(v.lat + dy, z), tileY(v.lat - dy, z)].map((y) => Math.max(0, Math.min(n - 1, Math.floor(y)))) as [number, number];
  const [mx, my] = [tileX(v.lon, z) - 0.5, tileY(v.lat, z) - 0.5];
  const out: { z: number; x: number; y: number; d: number }[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ z, x: ((x % n) + n) % n, y, d: Math.hypot(x - mx, y - my) });
  return out.sort((a, b) => a.d - b.d).slice(0, most).map(({ z, x, y }) => ({ z, x, y }));
}

/** How wide and how bright each kind of road is drawn, at the closest tile. */
const ROADS: Record<string, [number, number]> = { motorway: [6, 0.95], trunk: [5, 0.85], primary: [4.2, 0.72], secondary: [3.4, 0.58], tertiary: [2.8, 0.48], minor: [1.9, 0.34], service: [1.1, 0.2], track: [0.9, 0.16], path: [0.8, 0.16], pedestrian: [1.6, 0.26], rail: [1.2, 0.3], transit: [1.1, 0.26], ferry: [1, 0.2] };
const ORDER = Object.keys(ROADS).reverse();
/** Towns by size, and from how far off their names are of use. */
const TOWNS: Record<string, [number, number]> = { city: [9, 700], town: [7, 130], village: [5, 45], suburb: [6, 32], borough: [6, 32], quarter: [5, 14], neighbourhood: [4, 9], hamlet: [3, 14], island: [5, 90], state: [3, 700], province: [3, 700] };
const SIGHTS = /^(attraction|museum|monument|castle|stadium|hospital|railway|airport|park|college|zoo|town_hall|theatre|cinema|library|place_of_worship|art_gallery|shopping|harbor|cemetery|lodging)$/;

/**
 * Draws one tile in three colours that are not colours yet: red is how bright a line is, green is water, blue is what
 * is built or grown. The shader makes the light of the globe out of them.
 */
export function draw(g: CanvasRenderingContext2D, t: VectorTile, z: number, px: number): void {
  const path = (f: VectorTileFeature, close: boolean) => {
    const k = px / f.extent;
    g.beginPath();
    for (const ring of f.loadGeometry()) {
      ring.forEach((p, i) => (i ? g.lineTo(p.x * k, p.y * k) : g.moveTo(p.x * k, p.y * k)));
      if (close) g.closePath();
    }
  };
  const each = (name: string, f: (x: VectorTileFeature, cls: string) => void) => {
    const l = t.layers[name];
    for (let i = 0; l && i < l.length; i++) {
      const x = l.feature(i);
      f(x, String(x.properties.class ?? ""));
    }
  };
  g.globalCompositeOperation = "source-over";
  g.fillStyle = "#000";
  g.fillRect(0, 0, px, px);
  g.lineJoin = g.lineCap = "round";
  // Everything adds up, as light does.
  g.globalCompositeOperation = "lighter";
  each("landcover", (f, c) => /^(wood|grass|forest|farmland)$/.test(c) && ((g.fillStyle = c === "wood" || c === "forest" ? "#000038" : "#00001c"), path(f, true), g.fill()));
  each("park", (f) => f.type === 3 && ((g.fillStyle = "#000024"), path(f, true), g.fill()));
  each("water", (f) => {
    if (f.type !== 3 || f.properties.brunnel === "tunnel") return;
    path(f, true);
    g.fillStyle = "#00ff00";
    g.fill("evenodd");
    g.strokeStyle = "#5a0000";
    g.lineWidth = (px / 512) * 1.6;
    g.stroke();
  });
  each("waterway", (f, c) => f.type === 2 && ((g.strokeStyle = "#00c000"), (g.lineWidth = (px / 512) * (c === "river" ? 2.4 : 1)), path(f, false), g.stroke()));
  each("building", (f) => {
    if (f.type !== 3) return;
    path(f, true);
    g.fillStyle = "#000066";
    g.fill("evenodd");
    g.strokeStyle = "#260000";
    g.lineWidth = (px / 512) * 0.7;
    g.stroke();
  });
  const roads = new Map<string, VectorTileFeature[]>();
  each("transportation", (f, c) => {
    const kind = f.type === 2 ? (c.replace(/_construction$/, "") === c ? c : "") : "";
    if (ROADS[kind] && f.properties.brunnel !== "tunnel") roads.set(kind, [...(roads.get(kind) ?? []), f]);
  });
  const near = z >= 14 ? 1 : z >= 12 ? 0.62 : z >= 10 ? 0.46 : 0.36;
  for (const kind of ORDER) {
    const [wide, bright] = ROADS[kind]!;
    // A light wide one under a narrow bright one: it glows, and costs no blur.
    for (const [w, b] of kind === "motorway" || kind === "trunk" || kind === "primary" ? ([[3.2, 0.12], [1, bright]] as const) : ([[1, bright]] as const)) {
      g.strokeStyle = `rgb(${Math.round(255 * b)},0,0)`;
      g.lineWidth = (px / 512) * Math.max(0.6, wide * near * w);
      g.setLineDash(kind === "rail" ? [px / 90, px / 130] : []);
      for (const f of roads.get(kind) ?? []) (path(f, false), g.stroke());
    }
  }
  g.setLineDash([]);
  each("boundary", (f) => {
    const level = Number(f.properties.admin_level ?? 9);
    if (f.type !== 2 || level > 4 || f.properties.maritime) return;
    g.strokeStyle = level <= 2 ? "#a00000" : "#460000";
    g.lineWidth = (px / 512) * (level <= 2 ? 1.6 : 1);
    path(f, false);
    g.stroke();
  });
}

const nameOf = (p: VectorTileFeature["properties"]): string => String(p["name:en"] ?? p.name_en ?? p["name:latin"] ?? p.name ?? "").trim();
/** The names in a tile, each at its place. */
export function wordsIn(t: VectorTile, z: number, x: number, y: number): Word[] {
  const out: Word[] = [];
  const add = (f: VectorTileFeature, at: { x: number; y: number } | undefined, w: Omit<Word, "lat" | "lon" | "text">) => {
    const text = nameOf(f.properties);
    // What stands at the edge is in the next tile too.
    if (!text || !at || at.x < 0 || at.y < 0 || at.x >= f.extent || at.y >= f.extent) return;
    out.push({ ...w, text, lat: latOf(y + at.y / f.extent, z), lon: lonOf(x + at.x / f.extent, z) });
  };
  const layer = (name: string, f: (x: VectorTileFeature, cls: string) => void) => {
    const l = t.layers[name];
    for (let i = 0; l && i < l.length; i++) ((v) => f(v, String(v.properties.class ?? "")))(l.feature(i));
  };
  layer("place", (f, c) => {
    const k = TOWNS[c];
    if (k) add(f, f.loadGeometry()[0]?.[0], { weight: k[0] + 1.5 / Number(f.properties.rank ?? 9), from: k[1] * (Number(f.properties.rank ?? 9) <= 4 ? 1.8 : 1), tone: c === "city" || c === "town" ? "quiet" : "faint" });
  });
  layer("water_name", (f) => add(f, middle(f), { weight: 2.6, from: 60, tone: "faint" }));
  const seen = new Set<string>();
  layer("transportation_name", (f, c) => {
    const text = nameOf(f.properties);
    if (z < 13 || !text || seen.has(text)) return;
    seen.add(text);
    const big = /^(motorway|trunk|primary)$/.test(c);
    add(f, middle(f), { weight: big ? 2.4 : c === "secondary" ? 2 : 1.4, from: big ? 7 : /^(secondary|tertiary)$/.test(c) ? 4 : 1.7, tone: "faint" });
  });
  layer("poi", (f, c) => SIGHTS.test(c) && add(f, f.loadGeometry()[0]?.[0], { weight: 2.2 - Math.min(1.5, Number(f.properties.rank ?? 30) / 30), from: Number(f.properties.rank ?? 99) < 12 ? 4 : 1.5, tone: "faint" }));
  return out.sort((a, b) => b.weight - a.weight).slice(0, 90);
}
function middle(f: VectorTileFeature): { x: number; y: number } | undefined {
  const lines = f.loadGeometry();
  const l = lines.reduce((a, b) => (b.length > a.length ? b : a), lines[0] ?? []);
  return l[Math.floor(l.length / 2)];
}

const DIV = 6;
/** The round piece of ground under a tile. Its points are counted from its own middle, or close up they would tremble. */
function ground(z: number, x: number, y: number): { geo: BufferGeometry; at: [number, number, number] } {
  const at = spot(latOf(y + 0.5, z), lonOf(x + 0.5, z));
  const [p, uv, ix]: [number[], number[], number[]] = [[], [], []];
  for (let j = 0; j <= DIV; j++) for (let i = 0; i <= DIV; i++) {
    const q = spot(latOf(y + j / DIV, z), lonOf(x + i / DIV, z));
    p.push(q[0] - at[0], q[1] - at[1], q[2] - at[2]);
    uv.push(i / DIV, 1 - j / DIV);
    if (i < DIV && j < DIV) ((k) => ix.push(k, k + DIV + 1, k + 1, k + 1, k + DIV + 1, k + DIV + 2))(j * (DIV + 1) + i);
  }
  const geo = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(p), 3)).setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(ix);
  return { geo, at };
}

export class Streets {
  readonly group = new Group();
  private readonly tiles = new Map<string, Tile>();
  private want: string[] = [];
  private readonly waiting: { t: Tile; bytes: Uint8Array }[] = [];
  private busy = 0;
  private px = 512;
  coarser = 0;

  constructor(
    private readonly get: GetTile,
    private readonly shared: Record<string, IUniform>,
    /** Something new is to be seen. */
    private readonly wake: () => void
  ) {
    // A group's own order would come before that of all single things, and hide them.
    this.group.renderOrder = 0;
  }
  set fine(px: number) {
    if (px === this.px) return;
    this.px = px;
    this.clear();
  }
  /** Tells what the view needs now. */
  look(v: { lat: number; lon: number; km: number }, wide: number, tall: number, lean = 0): void {
    const now = performance.now();
    // Leaning, one sees far ahead. That part is small on the screen, so it may be coarser.
    const far = lean > 0.15 ? { lat: Math.min(84, v.lat + (v.km / 111) * lean), lon: v.lon, km: Math.min(STREETS_KM, v.km * 3.6) } : undefined;
    const all = [...needed(v, wide, tall, this.coarser), ...(far ? needed(far, wide, tall, this.coarser + 1, 18) : [])].filter((t, i, a) => a.findIndex((o) => o.z === t.z && o.x === t.x && o.y === t.y) === i);
    this.want = all.map((t) => `${t.z}/${t.x}/${t.y}`);
    all.forEach((t, i) => {
      const key = this.want[i]!;
      const old = this.tiles.get(key);
      if (old) return void (old.used = now);
      if (this.busy >= 6) return;
      const n: Tile = { ...t, key, words: [], born: 0, used: now, state: "asked" };
      this.tiles.set(key, n);
      this.busy++;
      void this.get(t.z, t.x, t.y).then((b) => (b?.length ? void this.waiting.push({ t: n, bytes: b }) : void (n.state = "none")), () => void this.tiles.delete(key)).finally(() => (this.busy--, this.wake()));
    });
    this.tidy();
  }
  /** One tile in each picture, so nothing stutters. True while there is more to do. */
  step(): boolean {
    const w = this.waiting.shift();
    if (w && this.tiles.get(w.t.key) === w.t) {
      try {
        this.make(w.t, w.bytes);
      } catch {
        w.t.state = "none";
      }
    }
    const now = performance.now();
    const set = new Set(this.want);
    const ready = this.want.every((k) => this.tiles.get(k)?.state !== "asked" && this.tiles.has(k));
    let fading = false;
    for (const t of this.tiles.values()) {
      if (!t.mesh) continue;
      const wanted = set.has(t.key);
      // What was there before stays underneath until the new ones have come.
      t.mesh.visible = wanted || (!ready && this.want.length > 0 && now - t.used < 6000);
      const a = Math.min(1, (now - t.born) / 260);
      t.mesh.material.uniforms.uIn!.value = a;
      fading ||= wanted && a < 1;
    }
    return !!w || fading || this.waiting.length > 0;
  }
  private make(t: Tile, bytes: Uint8Array): void {
    const v = new VectorTile(new Pbf(bytes));
    const c = document.createElement("canvas");
    c.width = c.height = this.px;
    draw(c.getContext("2d")!, v, t.z, this.px);
    const map = new CanvasTexture(c);
    [map.minFilter, map.magFilter, map.anisotropy] = [LinearMipmapLinearFilter, LinearFilter, 4];
    const { geo, at } = ground(t.z, t.x, t.y);
    t.mesh = new Mesh(geo, new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, uniforms: { ...this.shared, uMap: { value: map }, uIn: { value: 0 } },
      vertexShader: "varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = normalize((modelMatrix * vec4(position, 1.)).xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uFlame, uGround, uSun; uniform float uIn, uKm, uReach, uReal; uniform vec3 uMid; varying vec2 vUv; varying vec3 vN;
void main(){ vec3 m = texture2D(uMap, vUv).rgb; float far = uIn * (1. - smoothstep(${(STREETS_KM * 0.62).toFixed(0)}., ${STREETS_KM}., uKm)) * (1. - smoothstep(uReach * .55, uReach, distance(vN, uMid)));
  // Over a real picture only the lines, pale, and the houses as a breath of shade where the picture is too coarse for them.
  if (uReal > .5) { float near = 1. - smoothstep(3., 14., uKm); float line = smoothstep(.1, .75, m.r); vec3 c = mix(vec3(.96, .95, .9), vec3(1., .86, .5), smoothstep(.62, .95, m.r)); float house = m.b * near * .5 * (1. - line);
    gl_FragColor = vec4(mix(vec3(.93, .9, .84), c, line), (line * mix(.42, .86, near) + house) * far); return; }
  float day = smoothstep(-.14, .22, dot(vN, uSun));
  vec3 c = mix(uGround * .7 + uFlame * .1, uGround * .5 + uFlame * .03, m.g);
  c += uFlame * .17 * m.b * (1. - m.g * .8);
  c *= mix(.78, 1.12, day);
  c += mix(uFlame, vec3(1.), .1 + m.r * .22) * m.r * .82;
  gl_FragColor = vec4(c, uIn * (1. - smoothstep(${(STREETS_KM * 0.62).toFixed(0)}., ${STREETS_KM}., uKm)) * (1. - smoothstep(uReach * .55, uReach, distance(vN, uMid)))); }`
    }));
    t.mesh.position.set(...at);
    t.mesh.renderOrder = 0.5 + t.z / 100;
    t.mesh.frustumCulled = true;
    t.words = wordsIn(v, t.z, t.x, t.y);
    t.born = performance.now();
    t.state = "here";
    this.group.add(t.mesh);
  }
  words(km: number): Word[] {
    return this.want.flatMap((k) => this.tiles.get(k)?.words.filter((w) => km < w.from) ?? []);
  }
  /** Whether the middle of the view is covered, so that the rough coast can step back. */
  get covers(): boolean {
    return !!this.want[0] && this.tiles.get(this.want[0])?.state === "here";
  }
  private tidy(): void {
    const kept = this.px > 512 ? Math.round(KEPT / 2) : KEPT;
    if (this.tiles.size <= kept) return;
    const set = new Set(this.want);
    for (const t of [...this.tiles.values()].filter((t) => !set.has(t.key) && t.state !== "asked").sort((a, b) => a.used - b.used).slice(0, this.tiles.size - kept)) this.lose(t);
  }
  private lose(t: Tile): void {
    this.tiles.delete(t.key);
    if (!t.mesh) return;
    this.group.remove(t.mesh);
    (t.mesh.material.uniforms.uMap!.value as CanvasTexture).dispose();
    t.mesh.geometry.dispose();
    t.mesh.material.dispose();
  }
  clear(): void {
    for (const t of [...this.tiles.values()]) this.lose(t);
    this.waiting.length = 0;
    this.want = [];
  }
}
