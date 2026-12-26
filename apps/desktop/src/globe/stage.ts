import { AdditiveBlending, LinearMipmapLinearFilter, Points, Texture, RepeatWrapping, BufferAttribute, BufferGeometry, CanvasTexture, DynamicDrawUsage, GreaterDepth, Group, InstancedBufferAttribute, InstancedBufferGeometry, LessEqualDepth, LinearFilter, LineSegments, Mesh, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, TextureLoader, Vector3, WebGLRenderer } from "three";
import { eciToGeodetic, gstime, json2satrec, propagate, type OMMJsonObject, type SatRec } from "satellite.js";
import type { Hands3D } from "../workshop/gestures";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { arc, dot, heading, KM, place, spot, sun, type Earth, type V3 } from "./earth";
import { LEVELS, type Level } from "./levels";
import { framed, frames, type Box } from "./boxes";
import { Names, type Name } from "./names";
import { clouds, Imagery, PICTURES_KM } from "./imagery";
import { Lens, type LensId } from "./lens";
import { Sky } from "./sky";
import { Streets, STREETS_KM, type GetTile } from "./streets";

/** One thing on the globe, as the core sends it (globe-layers.ts there). */
export interface Port {
  name: string;
  code: string;
  lat: number;
  lon: number;
}
export interface Mark {
  id: string;
  layer: string;
  name: string;
  lat: number;
  lon: number;
  info: string;
  up?: number;
  way?: number;
  fast?: number;
  size?: number;
  tone?: number;
  label?: string;
  picture?: string;
  /** A camera with moving pictures. */
  film?: { kind: "hls" | "youtube" | "windy"; src: string; live: boolean };
  sound?: string;
  link?: string;
  call?: string;
  /** When it was exactly there, by the clock. */
  at?: number;
  /** From where to where a plane flies, and the minutes left. */
  trip?: { from: Port; to: Port; airline?: string; left?: number };
  path?: [number, number][];
}
export interface Layer {
  items: Mark[];
  orbits?: Record<string, unknown>[];
  picture?: string;
  note?: string;
  from: string;
}
export interface View {
  lat: number;
  lon: number;
  /** How much one sees from top to bottom, in km. */
  km: number;
}
/** A part of the map that was marked (globe-know.ts in the core). */
export interface Area {
  id: string;
  name: string;
  lat: number;
  lon: number;
  km: number;
  colour: "plain" | "amber" | "red" | "blue";
  note?: string;
}
const INK: Record<Area["colour"], string | undefined> = { plain: undefined, amber: "#f5c25c", red: "#ff6f57", blue: "#6fb6ff" };
interface Tells {
  /** What is pointed at, or nothing. */
  onPoint(m?: Mark): void;
  /** The view has come to rest here. */
  onRest(v: View): void;
  onFlip(way: 1 | -1): void;
  onSave(): void;
  onSwap(): void;
  /** One piece of the street map. Asked for only from close by. */
  tile: GetTile;
  /** One piece of the ground from above, and one of yesterday's clouds. */
  photo: GetTile;
  cloud: GetTile;
  /** The PC needed it lighter. */
  onLevel(l: Level): void;
}
/** How the earth looks: as it is, as light in the air, or as one of three instruments sees it. */
export type Style = "real" | "holo" | LensId;
interface Sat {
  id: string;
  name: string;
  rec: SatRec;
}

const TAN = Math.tan((17.5 * Math.PI) / 180);
const FAR = 15500;
const MOST = 1500;
const NEAR = 0.7;
const RAD = Math.PI / 180;
const rgb = (h: string): Vector3 => new Vector3(...([1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as V3));
const mix = (a: Vector3, b: Vector3, t: number): Vector3 => a.clone().lerp(b, t);
const NOISE = "float grain(){ return (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.; }";
const FLYING = new Set(["flights", "military", "ships"]);
const TONES = "vec3 toned(vec3 flame, float t){ return t < .45 ? mix(flame, vec3(.96, .8, .42), max(0., t - .15) / .3) : mix(vec3(.96, .8, .42), vec3(1., .4, .28), min(1., (t - .45) / .45)); }";

/** Some way further along a great circle, and which way it goes there. */
const onward = (p: V3, d: V3, a: number): [V3, V3] => {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [[0, 1, 2].map((k) => p[k]! * c + d[k]! * s) as V3, [0, 1, 2].map((k) => d[k]! * c - p[k]! * s) as V3];
};

/**
 * The globe itself. Everything is drawn from numbers: no photographs of the earth, one light that is only arithmetic,
 * and planes that glide on the graphics card. When nothing moves, hardly anything is drawn.
 */
export class GlobeStage implements Hands3D {
  readonly amount = 0;
  private readonly gl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly cam = new PerspectiveCamera(35, 1, 0.01, 20);
  private readonly names: Names;
  private readonly u = {
    uFlame: { value: new Vector3(0.37, 0.89, 0.48) }, uGround: { value: new Vector3(0.07, 0.08, 0.08) }, uSun: { value: new Vector3(1, 0, 0) },
    uNow: { value: 0 }, uPx: { value: 0.001 }, uMove: { value: 1 }, uLand: { value: null as CanvasTexture | null }, uKm: { value: 12000 }, uLift: { value: 0.002 }, uMid: { value: new Vector3() }, uReach: { value: 1 },
    uReal: { value: 0 }, uPale: { value: 0.12 }, uAir: { value: new Vector3() }, uDay: { value: null as Texture | null }, uNight: { value: null as Texture | null }, uRelief: { value: null as Texture | null }, uCloud: { value: null as Texture | null }, uClouds: { value: 0 }, uFine: { value: 1 }
  };
  private style: Style = "holo";
  private readonly pictures: Imagery;
  private lens?: Lens;
  private stars?: Points<BufferGeometry, ShaderMaterial>;
  private dressing = 0;
  private readonly streets: Streets;
  private streetsAt = 0;
  private photosAt = 0;
  private way?: Line2;
  private readonly marked = new Group();
  private zones: Area[] = [];
  private readonly ball: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly halo: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly coasts = new Group();
  private readonly arrows: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly dots: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly ways: LineSegments<BufferGeometry, ShaderMaterial>;
  private rain?: Mesh<SphereGeometry, ShaderMaterial>;
  private earth?: Earth;
  private fineOne?: Earth;
  private sky?: Sky;
  private skyAt?: { lat: number; lon: number };

  private readonly layers = new Map<string, { data: Layer; at: number }>();
  private marks: { m: Mark; p: V3; d: V3; turn: number; at: number }[] = [];
  private sats: Sat[] = [];
  private cities: { name: string; lat: number; lon: number }[] = [];
  private line?: { id: string; path: [number, number][] };
  private follow?: string;
  private hot?: Mark;
  private hotAt = 0;
  /** Where the mouse rests, for when the world moves under it. */
  private rests?: [number, number];
  private pinned?: string;

  private view: View = { lat: 18, lon: 20, km: 13200 };
  private goal: View = { ...this.view };
  private lean = 0;
  private leanTo = 0;
  private flight?: { from: View; to: View; t: number; for: number; high: number };
  private readonly spinV = { x: 0, y: 0 };
  private held = false;
  private spin = true;
  private rested = "";

  private level: Level = "medium";
  private auto = false;
  private slow = 0;
  private moves = true;
  private box = { w: 1, h: 1, right: 0 };
  private readonly t0 = performance.now();
  private raf = 0;
  private last = 0;
  private drawn = 0;
  private busyUntil = 0;
  private touched = 0;
  private satsAt = 0;
  private gone = false;
  private watching = false;
  /** How often it drew, for tests and for the curious. */
  frames = 0;
  private readonly undo: (() => void)[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    over: HTMLCanvasElement,
    private readonly tells: Tells
  ) {
    this.gl = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: false });
    this.gl.autoClear = true;
    this.names = new Names(over, getComputedStyle(document.body).fontFamily || "sans-serif");

    this.ball = new Mesh(
      new SphereGeometry(1, 128, 64),
      new ShaderMaterial({
        uniforms: this.u,
        vertexShader: "varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
        fragmentShader: `uniform vec3 uFlame, uGround, uSun, uAir; uniform sampler2D uLand, uDay, uNight, uRelief, uCloud; uniform float uKm, uReal, uClouds, uFine; varying vec2 vUv; varying vec3 vN; ${NOISE}
vec3 real(vec3 n, vec3 v){
  vec3 base = texture2D(uDay, vUv).rgb; float land = texture2D(uLand, vUv).r; float face = max(dot(n, v), 0.); float close = 1. - smoothstep(500., 3000., uKm);
  // The mountains throw shade, from how high the ground is on both sides.
  vec3 east = normalize(vec3(n.z, 0., -n.x) + vec3(1e-5, 0., 0.)); vec3 north = cross(n, east); vec2 t = vec2(1. / 2048., 1. / 1024.);
  float hx = texture2D(uRelief, vUv + vec2(t.x, 0.)).r - texture2D(uRelief, vUv - vec2(t.x, 0.)).r; float hy = texture2D(uRelief, vUv + vec2(0., t.y)).r - texture2D(uRelief, vUv - vec2(0., t.y)).r;
  vec3 b = normalize(n - (east * hx + north * hy) * 2.6 * uFine);
  float s = dot(n, uSun); float day = smoothstep(-.12, .2, s); float lit = max(dot(b, uSun), 0.) * .92 + .16;
  vec3 c = base * mix(vec3(1.02, .99, .95), vec3(1.), land); c = pow(c, vec3(.9));
  vec3 bright = c * lit * 1.28;
  bright = mix(bright, bright * vec3(1.25, .86, .62), exp(-pow((s - .03) * 9., 2.)) * .55);
  vec3 h = normalize(v + uSun); bright += vec3(1., .92, .76) * pow(max(dot(n, h), 0.), 120.) * (1. - land) * .55 * day;
  vec3 dark = c * vec3(.1, .125, .19); vec3 l = texture2D(uNight, vUv).rgb; float warm = max(0., l.r * 1.7 - l.b * 1.05 - .015); dark += vec3(1., .78, .45) * pow(warm, .85) * 2.9;
  vec3 o = mix(dark, bright, max(day, close * .7));
  if (uClouds > .01) {
    float la = (vUv.y - .5) * 3.14159265; if (abs(la) < 1.47) { vec2 q = vec2(vUv.x, log(tan(.785398163 + la / 2.)) / 6.28318530718 + .5); vec3 k = texture2D(uCloud, q).rgb;
      float whole = min(k.r, min(k.g, k.b)); float a = smoothstep(.16, .62, whole - min(base.r, min(base.g, base.b)) * .62) * uClouds;
      o = mix(o, mix(vec3(.1, .12, .165), vec3(1.02) * (.22 + .86 * max(s, 0.)), day), a * mix(.5, .93, day)); } }
  float rim = pow(1. - face, 2.6); o = mix(o, uAir * (.1 + 1.05 * day), rim * .72 * (1. - close * .8)); o += uAir * .05 * day * (1. - close);
  return o; }
float grid(vec2 deg, float each){ vec2 g = deg / each; vec2 w = fwidth(g); w = min(w, vec2(1.)); vec2 l = abs(fract(g - .5) - .5) / max(w, vec2(1e-5)); return 1. - min(min(l.x, l.y), 1.); }
void main(){
  vec3 n = normalize(vN); vec3 v = normalize(cameraPosition - n);
  if (uReal > .5) { gl_FragColor = vec4(real(n, v) + grain(), 1.); return; }
  float land = texture2D(uLand, vUv).r;
  float face = max(dot(n, v), 0.);
  float day = smoothstep(-.14, .22, dot(n, uSun));
  float close = 1. - smoothstep(900., 5000., uKm);
  vec3 sea = uGround * .6 + uFlame * .022;
  vec3 dry = uGround * .7 + uFlame * .15;
  vec3 c = mix(sea, dry, land);
  vec3 key = normalize(v + vec3(0., .35, 0.));
  c *= .72 + .4 * pow(max(dot(n, key), 0.), 1.5);
  c *= mix(.5, 1.18, day);
  c += uFlame * .035 * exp(-pow(dot(n, uSun) * 9., 2.));
  vec2 deg = (vUv - .5) * vec2(360., 180.);
  c += uFlame * .055 * grid(deg, uKm > 4200. ? 15. : uKm > 1300. ? 5. : 1.) * step(abs(deg.y), 84.);
  vec3 h = normalize(v + uSun);
  c += uFlame * .1 * pow(max(dot(n, h), 0.), 34.) * (1. - land) * day;
  float rim = pow(1. - face, 3.2);
  c += uFlame * rim * (.2 + .5 * day) * (1. - close * .7);
  gl_FragColor = vec4(c + grain(), 1.);
}`
      })
    );
    this.halo = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { ...this.u, uRim: { value: 1 }, uSunAt: { value: new Vector3() } },
        vertexShader: "varying vec2 vP; void main(){ vP = position.xy * 1.9; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
        fragmentShader: `uniform vec3 uFlame, uSunAt, uAir; uniform float uReal; varying vec2 vP; ${NOISE}
void main(){ float r = length(vP); float o = max(r - 1., 0.); float a = .4 * exp(-o * 30.) + .13 * exp(-o * 6.5); a *= smoothstep(1.9, 1.3, r); float s = dot(normalize(vP), uSunAt.xy); if (uReal > .5) { float w = smoothstep(-.75, .75, s); a = (.62 * exp(-o * 34.) + .2 * exp(-o * 9.)) * smoothstep(1.9, 1.3, r) * (.06 + .94 * w); gl_FragColor = vec4(uAir * a + grain(), 1.); return; } a *= .55 + .45 * smoothstep(-.8, .9, s); gl_FragColor = vec4(uFlame * a + grain(), 1.); }`
      })
    );
    const line = (alpha: number, behind = false) => new ShaderMaterial({ transparent: true, depthWrite: false, depthFunc: behind ? GreaterDepth : LessEqualDepth, uniforms: { ...this.u, uA: { value: alpha } }, vertexShader: "uniform float uLift; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position * (1. + uLift * .6), 1.); }", fragmentShader: "uniform vec3 uFlame; uniform float uA, uPale; void main(){ gl_FragColor = vec4(mix(uFlame, vec3(1.), uPale), uA); }" });
    this.inks = [line(0.85), line(0.32), line(0.1, true)];
    this.ways = new LineSegments(new BufferGeometry(), new ShaderMaterial({ transparent: true, depthWrite: false, uniforms: this.u, vertexShader: "attribute vec2 how; varying vec2 vHow; void main(){ vHow = how; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }", fragmentShader: `uniform vec3 uFlame; varying vec2 vHow; ${TONES} void main(){ gl_FragColor = vec4(mix(toned(uFlame, vHow.y), vec3(1.), .2), vHow.x); }` }));

    const arrow = new InstancedBufferGeometry();
    // Nose, two wing tips and the notch behind: a plane at a glance, and two triangles.
    arrow.setAttribute("position", new BufferAttribute(new Float32Array([0, 1, 0, -0.72, -0.78, 0, 0, -0.42, 0, 0, 1, 0, 0, -0.42, 0, 0.72, -0.78, 0]), 3));
    this.arrows = new Mesh(arrow, new ShaderMaterial({
      transparent: true, depthWrite: false, side: 2, uniforms: this.u,
      vertexShader: `attribute vec3 iP, iD; attribute vec4 iK; attribute vec2 iC; uniform float uNow, uPx, uMove, uLift; varying vec2 vC; varying float vS;
void main(){ float a = iK.x * (uNow - iK.y) * uMove; vec3 p = iP * cos(a) + iD * sin(a); vec3 f = iD * cos(a) - iP * sin(a); vec3 r = cross(f, p); vec3 w = p * (1. + uLift + iK.z);
  float s = iK.w * uPx * distance(cameraPosition, w); vC = iC; vS = position.x; gl_Position = projectionMatrix * viewMatrix * vec4(w + (r * position.x + f * position.y) * s, 1.); }`,
      fragmentShader: `uniform vec3 uFlame; varying vec2 vC; varying float vS; ${TONES} void main(){ vec3 c = mix(toned(uFlame, vC.x), vec3(1.), .28 + vC.y * .6); gl_FragColor = vec4(c * (vS < 0. ? 1. : .78), 1.); }`
    }));
    const quad = new InstancedBufferGeometry();
    quad.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.dots = new Mesh(quad, new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.u,
      vertexShader: `attribute vec3 iP, iD; attribute vec4 iK; attribute vec2 iC; attribute float iKind; uniform float uNow, uPx, uMove, uLift; varying vec2 vQ; varying vec2 vC; varying float vKind; varying float vT;
void main(){ float a = iK.x * (uNow - iK.y) * uMove; vec3 p = iP * cos(a) + iD * sin(a); vec3 w = p * (1. + uLift + iK.z); vec3 e = cameraPosition - w; float l = length(e); float s = iK.w * uPx * l; w += e / l * min(s * 1.2, l * .3);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vQ = position.xy; vC = iC; vKind = iKind; if (iKind > 2.5) w += up * s; vT = fract(uNow * .38 + iP.x * 7. + iP.y * 3.) * step(.5, uMove); gl_Position = projectionMatrix * viewMatrix * vec4(w + (right * position.x + up * position.y) * s, 1.); }`,
      fragmentShader: `uniform vec3 uFlame; varying vec2 vQ, vC; varying float vKind, vT; ${TONES}
void main(){ float d = length(vQ); vec3 c = mix(toned(uFlame, vC.x), vec3(1.), .12 + vC.y * .55); float a;
  if (vKind > 2.5) { float h = length(vQ - vec2(0., .42)); float t = smoothstep(.05, 0., abs(vQ.x) - (vQ.y + 1.) * .27) * step(vQ.y, .3); a = max(smoothstep(.5, .45, h), t * smoothstep(-1.02, -.96, vQ.y)); c = mix(vec3(.04, .07, .05), mix(uFlame, vec3(1.), .1 + vC.y * .5), smoothstep(.15, .2, h)); }
  else if (vKind > 1.5) { vec2 q = abs(vQ); a = smoothstep(.95, .75, q.x + q.y); }
  else if (vKind > .5) { float r = mix(.22, .95, vT); a = max(smoothstep(.2, .13, d), smoothstep(.07, .0, abs(d - r)) * (1. - vT) + smoothstep(.95, .1, d) * .14); }
  else a = max(smoothstep(.46, .34, d), smoothstep(1., .2, d) * .24);
  if (a < .01) discard; gl_FragColor = vec4(c, a); }`
    }));
    for (const o of [this.arrows, this.dots, this.ways, this.halo]) o.frustumCulled = false;
    [this.ball.renderOrder, this.halo.renderOrder, this.ways.renderOrder, this.dots.renderOrder, this.arrows.renderOrder] = [0, 1, 4, 5, 6];
    this.scene.add(this.ball, this.halo, this.coasts, this.ways, this.dots, this.arrows);
    this.streets = new Streets((z, x, y) => this.tells.tile(z, x, y), this.u, () => this.wake(120));
    this.pictures = new Imagery((z, x, y) => this.tells.photo(z, x, y), this.u, () => this.wake(120));
    this.scene.add(this.pictures.group, this.streets.group, this.marked);
    this.fill();
    this.mouse();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }
  private readonly inks: ShaderMaterial[];

  // ---------------------------------------------------------------- how it looks

  dress(earth: Earth, fine?: Earth, how?: "fine"): void {
    this.earth = earth;
    if (how) this.had = how;
    this.fineOne = fine ?? this.fineOne;
    this.redress();
  }
  /** Whether finer coasts are worth their weight here. */
  wants(): "fine" | undefined {
    return !this.had && this.view.km < (this.level === "low" ? 2500 : 7000) ? "fine" : undefined;
  }
  private had?: "fine";
  private redress(): void {
    const best = this.fineOne ?? this.earth;
    if (!best) return;
    for (const o of this.coasts.children) (o as LineSegments).geometry.dispose();
    this.coasts.clear();
    const geo = (a: Float32Array) => new BufferGeometry().setAttribute("position", new BufferAttribute(a, 3));
    const coast = geo(best.lines.coasts);
    this.coasts.add(new LineSegments(coast, this.inks[0]), new LineSegments(geo(best.lines.borders), this.inks[1]), new LineSegments(coast, this.inks[2]));
    this.coasts.children.forEach((o, i) => ((o.renderOrder = 2 + i * 0.1), (o.frustumCulled = false)));
    this.u.uLand.value?.dispose();
    const t = new CanvasTexture(best.paint(Math.min(LEVELS[this.level].map, this.gl.capabilities.maxTextureSize)));
    [t.minFilter, t.magFilter, t.generateMipmaps] = [LinearFilter, LinearFilter, false];
    this.u.uLand.value = t;
    this.wake(400);
  }
  /** Another look. What it needs is fetched now, and what it does not need any more is let go. */
  dressAs(style: Style): void {
    if (style === this.style) return;
    this.style = style;
    const real = style !== "holo";
    if (real) void this.fetchEarth();
    else {
      this.u.uReal.value = 0;
      this.pictures.clear();
      for (const k of ["uDay", "uNight", "uRelief", "uCloud"] as const) (this.u[k].value?.dispose(), (this.u[k].value = null));
      this.u.uClouds.value = 0;
    }
    if (style === "real" || style === "holo") (this.lens?.close(), (this.lens = undefined));
    this.repaint();
  }
  private async fetchEarth(): Promise<void> {
    const mine = ++this.dressing;
    const stop = () => this.gone || mine !== this.dressing || this.style === "holo";
    if (!this.u.uDay.value) {
      const [day, night, relief] = await Promise.all([import("../assets/earth/day.webp"), import("../assets/earth/night.webp"), import("../assets/earth/relief.webp")]);
      const wide = this.level === "low" ? 2048 : 4096;
      const load = async (url: string, w: number): Promise<Texture> => {
        const b = await createImageBitmap(await (await fetch(url)).blob(), { imageOrientation: "flipY", resizeWidth: Math.min(w, this.gl.capabilities.maxTextureSize), resizeQuality: "high" });
        const t = new Texture(b);
        [t.flipY, t.wrapS, t.minFilter, t.magFilter, t.anisotropy, t.needsUpdate] = [false, RepeatWrapping, LinearMipmapLinearFilter, LinearFilter, this.level === "low" ? 1 : 6, true];
        t.onUpdate = () => b.close();
        return t;
      };
      const got = await Promise.all([load(day.default, wide), load(night.default, wide), load(relief.default, 2048)]);
      if (stop()) return got.forEach((t) => t.dispose());
      [this.u.uDay.value, this.u.uNight.value, this.u.uRelief.value] = got;
    }
    this.u.uReal.value = 1;
    this.u.uFine.value = this.level === "low" ? 0.6 : 1;
    this.repaint();
    // Clouds are the last to come, and not on a PC that has enough to do.
    if (this.level === "low" || this.u.uCloud.value) return;
    const c = await clouds((z, x, y) => this.tells.cloud(z, x, y), this.level === "high" ? 3 : 2).catch(() => undefined);
    if (!c || stop()) return;
    const t = new CanvasTexture(c);
    [t.wrapS, t.minFilter, t.magFilter] = [RepeatWrapping, LinearMipmapLinearFilter, LinearFilter];
    this.u.uCloud.value = t;
    this.wake(1200);
  }
  private repaint(): void {
    if (this.painted) this.paint(this.painted);
  }
  private painted?: { flame: string; ground: string; moves: boolean };
  paint(p: { flame: string; ground: string; moves: boolean }): void {
    this.painted = p;
    // On a real earth things are marked in the yellow of a map, which is seen on land, sea and cloud. The hologram has the person's colour.
    const real = this.u.uReal.value > 0.5;
    if (real) p = { ...p, flame: "#ffd25e", ground: "#07090d" };
    this.u.uPale.value = real ? 0.8 : 0.12;
    this.u.uAir.value.copy(rgb("#5ea2ff"));
    this.u.uFlame.value.copy(rgb(p.flame));
    // Always dark: light on white is no hologram.
    this.u.uGround.value.copy(mix(rgb("#0b0d0c"), rgb(p.ground), 0.28));
    this.colour = real ? "#ffe6a6" : p.flame;
    if (this.zones.length) this.areas(this.zones);
    this.moves = p.moves;
    this.u.uMove.value = 1;
    this.wake(400);
  }
  private colour = "#5fe37a";
  setLevel(l: Level, auto: boolean): void {
    this.auto = auto;
    this.slow = 0;
    if (l === this.level && this.box.w > 1) return;
    this.level = l;
    this.ball.geometry.dispose();
    this.ball.geometry = new SphereGeometry(1, LEVELS[l].round, LEVELS[l].round / 2);
    this.resize(this.box.w, this.box.h, this.box.right);
    this.streets.coarser = l === "low" ? 1 : 0;
    // Twice as fine only where the screen can show it. It costs four times the memory.
    this.streets.fine = l === "high" && this.gl.getPixelRatio() > 1.4 ? 1024 : 512;
    this.pictures.coarser = l === "low" ? 1 : 0;
    this.pictures.kept = l === "low" ? 40 : l === "medium" ? 80 : 140;
    if (this.style !== "holo") {
      // Smaller pictures for a smaller grade, and clouds only from the middle one on.
      for (const k of ["uDay", "uNight", "uRelief", "uCloud"] as const) (this.u[k].value?.dispose(), (this.u[k].value = null));
      [this.u.uClouds.value, this.u.uReal.value] = [0, 0];
      void this.fetchEarth();
    }
    this.redress();
  }
  /** `right`: covered by something at the right edge, so the middle moves. */
  resize(w: number, h: number, right = this.box.right): void {
    this.box = { w: Math.max(1, w), h: Math.max(1, h), right };
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.watching ? Math.min(1, LEVELS[this.level].px) : LEVELS[this.level].px));
    this.gl.setSize(this.box.w, this.box.h, false);
    this.names.resize(this.box.w, this.box.h);
    this.cam.aspect = this.box.w / this.box.h;
    this.wake(300);
  }
  watch(on: boolean): void {
    if (on === this.watching) return;
    this.watching = on;
    this.resize(this.box.w, this.box.h);
  }

  // ---------------------------------------------------------------- what is on it

  put(id: string, data?: Layer): void {
    if (data && FLYING.has(id)) this.glide(id, data);
    if (data) this.layers.set(id, { data, at: performance.now() });
    else if (!this.layers.delete(id)) return;
    if (id === "satellites") this.sats = (data?.orbits ?? []).flatMap((o) => { try { return [{ id: `o:${String(o.NORAD_CAT_ID)}`, name: String(o.OBJECT_NAME), rec: json2satrec(o as unknown as OMMJsonObject) }]; } catch { return []; } });
    if (id === "rain") this.radar(data?.picture);
    this.sky?.fly(this.sats);
    this.satsAt = 0;
    this.fill();
    // Its card goes on with it: how high, how fast, how long still.
    const fresh = this.hot && data?.items.find((m) => m.id === this.hot!.id);
    if (fresh) (this.hot = fresh), this.tells.onPoint(fresh), this.trace();
    // What was pressed on may be gone from it by now.
    if (this.hot && !this.skyAt && this.hot.layer !== "land" && !this.marks.some((x) => x.m.id === this.hot!.id)) (this.pinned = undefined), this.point(undefined);
  }
  /** The way between two places, wide enough to be followed with the eye. */
  route(w?: { path: [number, number][]; car: boolean }): void {
    if (this.way) (this.scene.remove(this.way), this.way.geometry.dispose(), this.way.material.dispose(), (this.way = undefined));
    if (!w || w.path.length < 2) return this.wake(100);
    const pts = w.car ? w.path.map(([a, b]) => spot(a, b)) : arc(spot(...w.path[0]!), spot(...w.path.at(-1)!), 0.1, 96);
    const c = this.u.uFlame.value.clone().lerp(new Vector3(1, 1, 1), 0.45);
    const m = new LineMaterial({ linewidth: 3.5, transparent: true, depthTest: !w.car, depthWrite: false });
    m.color.setRGB(c.x, c.y, c.z);
    m.toneMapped = false;
    this.way = new Line2(new LineGeometry().setPositions(pts.flat()), m);
    this.way.renderOrder = 4.5;
    this.way.frustumCulled = false;
    this.scene.add(this.way);
    this.wake(300);
  }
  /** Circles on the ground, with a breath of colour inside. */
  areas(all: Area[]): void {
    for (const o of [...this.marked.children] as (Line2 | Mesh)[]) (this.marked.remove(o), o.geometry.dispose(), (o.material as ShaderMaterial).dispose());
    this.zones = all;
    for (const a of all) {
      const c = INK[a.colour] ? rgb(INK[a.colour]!) : mix(this.u.uFlame.value, new Vector3(1, 1, 1), 0.25);
      const [n, north, east] = [spot(a.lat, a.lon), heading(a.lat, a.lon, 0), heading(a.lat, a.lon, 90)];
      const [r, steps] = [a.km / KM, 96];
      const at = (i: number, k: number): V3 => {
        const t = (i / steps) * Math.PI * 2;
        const [s, q] = [Math.sin(r * k), Math.cos(r * k)];
        return [0, 1, 2].map((j) => n[j]! * q + (north[j]! * Math.cos(t) + east[j]! * Math.sin(t)) * s) as V3;
      };
      const m = new LineMaterial({ linewidth: 2.2, transparent: true, depthTest: a.km > 400, depthWrite: false });
      m.color.setRGB(c.x, c.y, c.z);
      m.toneMapped = false;
      const line = new Line2(new LineGeometry().setPositions(Array.from({ length: steps + 1 }, (_, i) => at(i, 1)).flat()), m);
      // Rings of triangles, so that a wide one follows the round of the earth.
      const [pos, how]: [number[], number[]] = [[], []];
      const rings = Math.max(1, Math.min(10, Math.ceil(a.km / 300)));
      for (let k = 0; k < rings; k++) for (let i = 0; i < steps; i++) for (const [x, y] of [[i, k], [i + 1, k + 1], [i, k + 1], [i, k], [i + 1, k], [i + 1, k + 1]] as const) (pos.push(...at(x, y / rings)), how.push(y / rings));
      const fill = new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(pos), 3)).setAttribute("how", new BufferAttribute(new Float32Array(how), 1)), new ShaderMaterial({ transparent: true, depthWrite: false, depthTest: a.km > 400, side: 2, uniforms: { uC: { value: c }, uLift: this.u.uLift }, vertexShader: "attribute float how; uniform float uLift; varying float vH; void main(){ vH = how; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * (1. + uLift * .3), 1.); }", fragmentShader: "uniform vec3 uC; varying float vH; void main(){ gl_FragColor = vec4(uC, .05 + .13 * vH * vH * vH); }" }));
      for (const [o, order] of [[fill, 1.6], [line, 3.5]] as const) (o.renderOrder = order), (o.frustumCulled = false), this.marked.add(o);
    }
    this.wake(300);
  }
  shown(): string[] {
    return [...this.layers.keys()];
  }
  towns(c: { name: string; lat: number; lon: number }[]): void {
    this.cities = c;
    this.wake(200);
  }
  private radar(url?: string): void {
    if (this.rain) {
      (this.rain.material.uniforms.uMap!.value as CanvasTexture).dispose();
      this.scene.remove(this.rain);
      this.rain.geometry.dispose();
      this.rain.material.dispose();
      this.rain = undefined;
    }
    if (!url) return;
    new TextureLoader().load(url, (map) => {
      if (this.gone || this.layers.get("rain")?.data.picture !== url) return map.dispose();
      [map.minFilter, map.magFilter, map.generateMipmaps] = [LinearFilter, LinearFilter, false];
      this.rain = new Mesh(new SphereGeometry(1.0018, LEVELS[this.level].round, LEVELS[this.level].round / 2), new ShaderMaterial({
        transparent: true, depthWrite: false, uniforms: { ...this.u, uMap: { value: map } },
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
        // The picture is Mercator's map. The globe is not.
        fragmentShader: "uniform sampler2D uMap; varying vec2 vUv; void main(){ float l = (vUv.y - .5) * 3.14159265; if (abs(l) > 1.483) discard; float y = log(tan(.785398163 + l / 2.)) / 6.28318530718 + .5; vec4 c = texture2D(uMap, vec2(vUv.x, y)); gl_FragColor = vec4(c.rgb * 1.05, c.a * .78); }"
      }));
      this.rain.renderOrder = 1.5;
      this.scene.add(this.rain);
      this.wake(300);
    });
  }

  /** Another moment than now: the sun, the satellites and everything that is given are of then. */
  private then?: number;
  private clock(): number {
    return this.then ?? Date.now();
  }
  at(then: number | undefined, given: Record<string, Mark[]> = {}): void {
    this.then = then;
    for (const [id, items] of Object.entries(given)) this.layers.set(id, { data: { items, from: "" }, at: performance.now() });
    for (const m of Object.values(given).flat()) this.glides.delete(m.id);
    this.fill();
    // Its card says what was true then.
    const fresh = this.hot && this.marks.find((x) => x.m.id === this.hot!.id)?.m;
    if (fresh && fresh !== this.hot) (this.hot = fresh), this.tells.onPoint(fresh);
  }
  /** Leans over a sight, and stands up again. */
  leanOver(a: number): void {
    this.leanTo = a;
    this.wake(1200);
  }
  private now(): number {
    return (performance.now() - this.t0) / 1000;
  }
  /**
   * Where each plane starts from when news of it comes. The news is some seconds old, so it is moved on to now first. And a
   * plane that is already on the screen does not jump to where it should be: it flies a little faster or slower until it is.
   */
  private readonly glides = new Map<string, { p: V3; d: V3; turn: number; at: number }>();
  private glide(id: string, data: Layer): void {
    const now = this.now();
    const shown = new Map(this.marks.filter((x) => x.m.layer === id).map((x) => [x.m.id, x]));
    for (const m of shown.keys()) this.glides.delete(m);
    for (const m of data.items) {
      const turn = this.moves ? (m.fast ?? 0) / 3600 / KM : 0;
      const old = m.at ? Math.max(0, Math.min(150, (Date.now() - m.at) / 1000)) : 0;
      let [p, d] = onward(spot(m.lat, m.lon), heading(m.lat, m.lon, m.way ?? 0), turn * old);
      let speed = turn;
      const was = shown.get(m.id);
      if (was && turn) {
        const [q] = onward(was.p, was.d, was.turn * (now - was.at));
        const ahead = Math.asin(Math.max(-1, Math.min(1, dot(q, d))));
        if (Math.abs(ahead) < 5 / KM && Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 6 / KM) {
          speed = Math.max(turn * 0.2, turn - ahead / 4.5);
          [p, d] = onward(p, d, ahead);
        }
      }
      this.glides.set(m.id, { p, d, turn: speed, at: now });
    }
  }
  /** Sorts everything into what flies and what stands, and hands it to the graphics card in one go. */
  private fill(): void {
    this.marks = [];
    for (const [, l] of this.layers) for (const m of l.data.items) this.marks.push(FLYING.has(m.layer) && this.glides.has(m.id) ? { m, ...this.glides.get(m.id)! } : { m, p: spot(m.lat, m.lon), d: heading(m.lat, m.lon, m.way ?? 0), turn: ((m.fast ?? 0) / 3600 / KM) * (this.moves && this.then === undefined ? 1 : 0), at: (l.at - this.t0) / 1000 });
    const now = this.clock();
    for (const s of this.sats) {
      const [a, b] = [this.under(s, now), this.under(s, now + 1000)];
      if (!a || !b) continue;
      const [p, q] = [spot(a.lat, a.lon), spot(b.lat, b.lon)];
      const c = Math.min(1, dot(p, q));
      const turn = Math.acos(c);
      const d = [0, 1, 2].map((k) => (q[k]! - p[k]! * c) / (Math.sin(turn) || 1)) as V3;
      this.marks.push({ m: { id: s.id, layer: "satellites", name: s.name, lat: a.lat, lon: a.lon, up: a.km, info: `${s.name}, a satellite, ${Math.round(a.km).toLocaleString("en-US")} kilometres up.` }, p, d, turn, at: this.now() });
    }
    const flying = this.marks.filter((x) => FLYING.has(x.m.layer));
    const standing = this.marks.filter((x) => !FLYING.has(x.m.layer));
    const give = (g: InstancedBufferGeometry, all: typeof flying, size: (m: Mark) => number, kind?: (m: Mark) => number) => {
      const n = Math.min(MOST, all.length);
      // One piece of memory for good: the graphics card gets new numbers, not new buffers.
      if (!g.getAttribute("iP")) for (const [name, w] of [["iP", 3], ["iD", 3], ["iK", 4], ["iC", 2], ["iKind", 1]] as const) g.setAttribute(name, new InstancedBufferAttribute(new Float32Array(MOST * w), w).setUsage(DynamicDrawUsage));
      const [p, d, k, c, e] = ["iP", "iD", "iK", "iC", "iKind"].map((x) => (g.getAttribute(x) as InstancedBufferAttribute).array as Float32Array) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
      all.slice(0, n).forEach(({ m, p: at, d: to, turn, at: since }, i) => {
        p.set(at, i * 3);
        d.set(to, i * 3);
        k.set([turn, since, (m.up ?? 0) / KM, size(m)], i * 4);
        c.set([m.tone ?? (m.layer === "military" ? 0.35 : 0), m.id === this.hot?.id || m.id === this.follow ? 1 : 0], i * 2);
        if (kind) e[i] = kind(m);
      });
      for (const x of ["iP", "iD", "iK", "iC", "iKind"]) {
        const a = g.getAttribute(x) as InstancedBufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
      g.instanceCount = n;
    };
    const lit = (m: Mark) => (m.id === this.hot?.id || m.id === this.follow ? 1.45 : 1);
    give(this.arrows.geometry, flying, (m) => (m.layer === "ships" ? 5 : 9) * lit(m));
    give(this.dots.geometry, standing, (m) => (m.layer === "satellites" ? (/^(ISS|Tiangong)$/.test(m.name) ? 7 : 3.6) : m.layer === "pin" ? 15 : m.layer === "quakes" ? 10 + (m.size ?? 0.3) * 34 : 6 + (m.size ?? 0.4) * 11) * lit(m), (m) => (m.layer === "pin" ? 3 : m.layer === "satellites" ? 2 : m.layer === "quakes" || m.layer === "storms" ? 1 : 0));
    this.trace();
    this.wake(60);
  }
  private under(s: Sat, t: number): { lat: number; lon: number; km: number } | undefined {
    const at = new Date(t);
    const p = propagate(s.rec, at);
    if (!p || typeof p.position !== "object") return undefined;
    const g = eciToGeodetic(p.position, gstime(at));
    return { lat: g.latitude / RAD, lon: g.longitude / RAD, km: g.height };
  }
  /** The way of a storm, a trip, a flight or the one satellite that is meant. */
  private trace(): void {
    const [pos, how]: [number[], number[]] = [[], []];
    const add = (pts: V3[], a: (t: number) => number, tone: number) => {
      for (let i = 1; i < pts.length; i++) (pos.push(...pts[i - 1]!, ...pts[i]!), how.push(a((i - 1) / pts.length), tone, a(i / pts.length), tone));
    };
    for (const { m } of this.marks) {
      if (!m.path || m.path.length < 2) continue;
      if (m.layer === "mine") add(arc(spot(...m.path[0]!), spot(...m.path[1]!), 0.16), () => 0.8, m.tone ?? 0);
      else m.path.slice(1).forEach((q, i) => add(arc(spot(...m.path![i]!), spot(...q), 0, 6), () => 0.15 + (0.6 * i) / m.path!.length, m.tone ?? 0));
    }
    // From where, to where: what is behind it fainter than what is still to come.
    const flown = this.hot?.trip ? this.hot : this.marks.find((x) => x.m.id === this.follow)?.m;
    if (flown?.trip && !(this.line && this.line.id === flown.id)) {
      const here = spot(flown.lat, flown.lon);
      add(arc(spot(flown.trip.from.lat, flown.trip.from.lon), here, 0), () => 0.22, 0);
      add(arc(here, spot(flown.trip.to.lat, flown.trip.to.lon), 0), () => 0.7, 0);
    }
    if (this.line && this.line.id === this.follow) add(arc(spot(...this.line.path[0]!), spot(...this.line.path[1]!), 0), () => 0.55, 0);
    const s = this.sats.find((x) => x.id === (this.hot?.id ?? this.follow)) ?? this.sats.find((x) => x.id === this.follow);
    if (s) {
      const [now, pts]: [number, V3[]] = [this.clock(), []];
      // Half an orbit back and one ahead, over the ground as it turns below.
      for (let i = -24; i <= 72; i++) ((u) => u && pts.push(spot(u.lat, u.lon, 1 + u.km / KM)))(this.under(s, now + i * 75_000));
      add(pts, (t) => (t < 0.25 ? t * 1.2 : 0.7 * (1 - (t - 0.25) / 0.75) + 0.08), 0);
    }
    this.ways.geometry.dispose();
    this.ways.geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(pos), 3)).setAttribute("how", new BufferAttribute(new Float32Array(how), 2));
    this.ways.visible = pos.length > 0;
  }
  /** Where a mark is this moment, with how high it stands. */
  private where(x: { m: Mark; p: V3; d: V3; turn: number; at: number }): V3 {
    const a = x.turn * (this.now() - x.at);
    const r = 1 + this.u.uLift.value + (x.m.up ?? 0) / KM;
    const [c, s] = [Math.cos(a) * r, Math.sin(a) * r];
    return [x.p[0] * c + x.d[0] * s, x.p[1] * c + x.d[1] * s, x.p[2] * c + x.d[2] * s];
  }

  // ---------------------------------------------------------------- where one looks

  /** Flies there: out, over and in again, the further the higher. */
  go(v: Partial<View>, now = false): void {
    const to: View = { lat: v.lat ?? this.goal.lat, lon: v.lon ?? this.goal.lon, km: Math.max(NEAR, Math.min(FAR, v.km ?? this.goal.km)) };
    to.lat = Math.max(-86, Math.min(86, to.lat));
    this.goal = to;
    this.spinV.x = this.spinV.y = 0;
    this.touched = performance.now();
    if (now || !this.moves) {
      this.flight = undefined;
      this.view = { ...to };
      return this.wake(200);
    }
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(spot(this.view.lat, this.view.lon), spot(to.lat, to.lon)))));
    const steps = Math.abs(Math.log(to.km / this.view.km));
    this.flight = { from: { ...this.view }, to, t: 0, for: Math.min(3.4, 0.7 + angle * 0.75 + steps * 0.34), high: Math.min(FAR, Math.max(this.view.km, to.km, angle * KM * 1.7)) };
    this.wake(this.flight.for * 1000 + 300);
  }
  stay(id?: string, line?: { id: string; path: [number, number][] }): void {
    if (id && id !== this.follow && this.pinned && this.pinned !== id) (this.pinned = undefined), this.point(undefined);
    this.follow = id;
    this.line = line;
    this.fill();
  }
  get middle(): View {
    return { ...this.view };
  }
  /** Turned inside out, over a place, or back. */
  async inside(p?: { lat: number; lon: number }): Promise<void> {
    if (p && this.skyAt && p.lat === this.skyAt.lat && p.lon === this.skyAt.lon) return;
    if (!p && !this.skyAt) return;
    const veil = async (o: string) => {
      this.canvas.style.opacity = o;
      if (this.moves) await new Promise((r) => setTimeout(r, 340));
    };
    if (p) {
      if (!this.skyAt) this.go({ ...p, km: 700 });
      if (this.moves && !this.skyAt) await new Promise((r) => setTimeout(r, Math.min(1500, (this.flight?.for ?? 0.6) * 1000 - 260)));
      await veil("0");
      if (this.gone) return;
      this.sky ??= new Sky();
      this.sky.over(p);
      this.sky.fly(this.sats);
      this.skyAt = p;
      this.point(undefined);
    } else {
      await veil("0");
      this.skyAt = undefined;
      this.point(undefined);
    }
    this.wake(500);
    this.canvas.style.opacity = "";
  }
  get isInside(): boolean {
    return !!this.skyAt;
  }
  setSpin(on: boolean): void {
    this.spin = on;
    this.wake(50);
  }
  private wake(ms: number): void {
    this.busyUntil = Math.max(this.busyUntil, performance.now() + ms);
  }

  // ---------------------------------------------------------------- hands and mouse

  hold(on: boolean): void {
    this.held = on;
    if (on) (this.spinV.x = this.spinV.y = 0), (this.flight = undefined), (this.goal = { ...this.view });
    this.touched = performance.now();
    this.wake(1200);
  }
  /** Degrees over the ground, so that what was taken stays under the hand. */
  private slide(east: number, north: number): void {
    const c = Math.max(0.12, Math.cos(this.goal.lat * RAD));
    this.goal.lon = ((this.goal.lon + east / c + 540) % 360) - 180;
    this.goal.lat = Math.max(-86, Math.min(86, this.goal.lat + north));
    this.flight = undefined;
    if (this.follow) (this.follow = undefined), this.trace();
    this.touched = performance.now();
    this.wake(700);
  }
  rotate(dx: number, dy: number): void {
    if (this.skyAt) return (this.sky!.turn(-dx * 32, dy * 32), this.wake(300));
    const k = Math.min(50, (this.goal.km / KM / RAD) * 0.42);
    this.slide(-dx * k, dy * k);
    this.spinV.x = -dx * k;
  }
  scale(k: number): void {
    if (this.skyAt) return (this.sky!.zoom(k), this.wake(300));
    this.goal.km = Math.max(NEAR, Math.min(FAR, this.goal.km / k));
    this.flight = undefined;
    this.touched = performance.now();
    this.wake(900);
  }
  tilt(a: number): void {
    this.leanTo = Math.max(0, Math.min(1.05, this.leanTo + a));
    this.touched = performance.now();
    this.wake(900);
  }
  shift(dx: number, dy: number): void {
    this.rotate(dx * 3, dy * 3);
  }
  explode(): void {
    /* A world does not come apart. */
  }
  grab(): boolean {
    return false;
  }
  drag(): void {}
  drop(): void {}
  still(): void {
    this.setSpin(false);
    this.hold(false);
  }
  reset(): void {
    if (this.skyAt) return this.tells.onSwap();
    this.leanTo = 0;
    this.go({ km: 13200 });
  }
  swap(): void {
    this.tells.onSwap();
  }
  flip(way: 1 | -1): void {
    this.tells.onFlip(way);
  }
  save(): void {
    this.tells.onSave();
  }
  near(x: number, y: number): boolean {
    if (this.skyAt) return false;
    const m = this.find(x, y);
    const p = m ?? this.ground(x, y);
    if (!p) return false;
    this.go({ lat: p.lat, lon: p.lon, km: Math.max(0.9, this.goal.km * 0.34) });
    return true;
  }
  hover(x: number, y: number, now = false): Mark | undefined {
    const t = performance.now();
    if (!now && t - this.hotAt < 60) return this.hot;
    this.hotAt = t;
    this.point(this.find(x, y));
    return this.hot;
  }
  unhover(): void {
    if (!this.pinned) this.point(undefined);
  }
  private point(m?: Mark): void {
    if (m?.id === this.hot?.id) return;
    // What was pressed stays, until something else is meant.
    if (!m && this.pinned && this.hot?.id === this.pinned) return;
    this.hot = m;
    if (!this.skyAt) this.fill();
    this.wake(120);
    this.tells.onPoint(m);
  }
  /** Shows one as pressed on, for the list beside the globe and for the next one by hand. */
  pin(id?: string): void {
    this.pinned = id;
    this.point(id ? this.marks.find((x) => x.m.id === id)?.m : undefined);
  }
  private onScreen(p: V3): { x: number; y: number } | undefined {
    const c = this.cam.position;
    // Behind the edge of the earth.
    const [px, py, pz] = p;
    const d: V3 = [c.x - px, c.y - py, c.z - pz];
    const l2 = dot(d, d);
    const t = -dot(p, d) / l2;
    if (t > 0 && dot(p, p) - t * t * l2 < 0.997) return undefined;
    const v = new Vector3(px, py, pz).project(this.cam);
    return v.z < 1 ? { x: ((v.x + 1) / 2) * this.box.w, y: ((1 - v.y) / 2) * this.box.h } : undefined;
  }
  private find(x: number, y: number): Mark | undefined {
    const [sx, sy] = [x * this.box.w, y * this.box.h];
    if (this.skyAt) {
      const s = this.sky!.at(x, y, this.box.w, this.box.h);
      return s && { id: s.id, layer: "sky", name: s.name, lat: this.skyAt.lat, lon: this.skyAt.lon, info: s.info };
    }
    let best: Mark | undefined;
    let near = this.watching ? 44 : 20;
    for (const k of this.marks) {
      const s = this.onScreen(this.where(k));
      // Of two at one spot, what is bigger matters more.
      const d = s ? Math.hypot(s.x - sx, s.y - sy) - (k.m.size ?? 0) * 3 : 99;
      if (d < near) [near, best] = [d, k.m];
    }
    if (best) return best;
    const g = this.ground(x, y);
    const name = g && (this.fineOne ?? this.earth)?.at(g.lat, g.lon);
    return name && g ? { id: `land:${name}`, layer: "land", name, lat: g.lat, lon: g.lon, info: `${name}.` } : undefined;
  }
  /** The spot of the earth under a point on the screen. */
  private ground(x: number, y: number): { lat: number; lon: number } | undefined {
    const c = this.cam.position;
    const v = new Vector3(x * 2 - 1, 1 - y * 2, 0.5).unproject(this.cam).sub(c).normalize();
    const b = c.dot(v);
    const q = b * b - c.lengthSq() + 1;
    if (q < 0) return undefined;
    const p = v.multiplyScalar(-b - Math.sqrt(q)).add(c);
    return place([p.x, p.y, p.z]);
  }

  private mouse(): void {
    const down = new Map<number, { x: number; y: number }>();
    let wide = 0;
    let gone = 0;
    const at = (e: PointerEvent | MouseEvent): [number, number] => {
      const r = this.canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    const spread = () => {
      const [a, b] = [...down.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const listen = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      this.canvas.addEventListener(k, f as EventListener, o);
      this.undo.push(() => this.canvas.removeEventListener(k, f as EventListener));
    };
    listen("pointerdown", (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      [wide, gone] = [spread(), down.size > 1 ? 99 : 0];
      this.hold(true);
      this.canvas.dataset.grab = "all";
    });
    listen("pointermove", (e) => {
      const was = down.get(e.pointerId);
      if (!was) {
        if (e.pointerType === "mouse") this.rests = at(e);
        if (e.pointerType === "mouse") this.canvas.dataset.over = (this.pinned ? this.find(...at(e)) : this.hover(...at(e))) ? "part" : "";
        return;
      }
      const [dx, dy] = [e.clientX - was.x, e.clientY - was.y];
      gone += Math.abs(dx) + Math.abs(dy);
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down.size > 1) {
        const now = spread();
        if (wide && now) this.scale(now / wide);
        wide = now;
      } else if (this.skyAt) (this.sky!.turn((-dx / this.box.h) * this.sky!.look.fov, (dy / this.box.h) * this.sky!.look.fov), this.wake(200));
      else if (e.buttons & 2 || e.ctrlKey) this.tilt(-dy * 0.005);
      else {
        // Exactly as far as the ground under the pointer.
        const k = Math.min(0.32, this.goal.km / this.box.h / KM / RAD);
        this.slide(-dx * k, dy * k);
        [this.view.lat, this.view.lon] = [this.goal.lat, this.goal.lon];
        [this.spinV.x, this.spinV.y] = [this.spinV.x * 0.6 - dx * k * 0.4, this.spinV.y * 0.6 + dy * k * 0.4];
      }
    });
    const up = (e: PointerEvent) => {
      down.delete(e.pointerId);
      wide = spread();
      delete this.canvas.dataset.grab;
      if (!down.size) (this.held = false), this.wake(900);
    };
    listen("pointerup", (e) => {
      if (gone < 6 && down.size === 1 && e.button === 0) {
        const m = this.find(...at(e));
        this.pinned = undefined;
        this.point(m);
        this.pinned = m && m.layer !== "land" ? m.id : undefined;
      }
      if (gone < 6) this.spinV.x = this.spinV.y = 0;
      up(e);
    });
    listen("pointercancel", up);
    listen("pointerleave", () => ((this.rests = undefined), this.unhover()));
    listen("contextmenu", (e) => e.preventDefault());
    listen("dblclick", (e) => void this.near(...at(e)));
    listen("wheel", (e) => {
      e.preventDefault();
      const k = Math.exp(-e.deltaY * 0.0013);
      const g = !this.skyAt && k > 1 ? this.ground(...at(e)) : undefined;
      // Closer to what the pointer is on, not to the middle.
      if (g && !this.follow) (this.goal.lat += (g.lat - this.goal.lat) * (1 - 1 / k)), (this.goal.lon += (((g.lon - this.goal.lon + 540) % 360) - 180) * (1 - 1 / k));
      this.scale(k);
    }, { passive: false });
    listen("keydown", (e) => {
      const k = ({ ArrowLeft: [0.12, 0], ArrowRight: [-0.12, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] } as Record<string, [number, number]>)[e.key];
      if (k) (e.preventDefault(), this.rotate(...k), (this.spinV.x = 0));
      else if (e.key === "+" || e.key === "=") this.scale(1.4);
      else if (e.key === "-") this.scale(1 / 1.4);
    });
  }

  // ---------------------------------------------------------------- every frame

  private frame(t: number): void {
    if (this.gone) return;
    this.raf = requestAnimationFrame((x) => this.frame(x));
    if (document.hidden) return void (this.last = 0);
    const busy = t < this.busyUntil || this.held || !!this.flight;
    // Only as often as something is to be seen moving.
    const each = busy ? 1000 / LEVELS[this.level].fps : 1000 / this.idle();
    if (this.last && t - this.last < each - 3) return;
    const gap = this.last ? (t - this.last) / 1000 : 0.016;
    this.last = t;
    if (busy && this.drawn > 20) this.pace(gap);
    this.step(Math.min(0.06, gap));
    this.draw();
  }
  /** Pictures per second while nobody touches it. */
  private idle(): number {
    const most = this.level === "low" ? 20 : 30;
    if (!this.moves) return 1;
    if (this.skyAt) return 8;
    if (this.turning) return most;
    let n = 1;
    if (this.layers.has("quakes") || this.layers.has("storms")) n = 20;
    const px = this.box.h / (this.view.km / KM);
    for (const m of this.marks) if (m.turn) n = Math.max(n, m.turn * px * 2.2);
    return Math.min(most, n);
  }
  private get turning(): boolean {
    return this.spin && this.moves && !this.skyAt && !this.follow && !this.pinned && !this.watching && this.view.km > 9000 && performance.now() - this.touched > 5000;
  }
  /** A PC that cannot keep up gets a lighter globe, step by step. */
  private pace(gap: number): void {
    if (!this.auto || gap > 0.5) return;
    this.slow = this.slow * 0.96 + (gap > (this.level === "low" ? 0.05 : 0.027) ? 1 : 0) * 0.04;
    if (this.slow > 0.7 && this.level !== "low") {
      const l: Level = this.level === "high" ? "medium" : "low";
      this.setLevel(l, true);
      this.tells.onLevel(l);
    }
  }
  private step(dt: number): void {
    const v = this.view;
    const now = performance.now();
    if (this.follow && !this.skyAt && !this.held) {
      const f = this.marks.find((x) => x.m.id === this.follow);
      if (f) {
        const p = place(this.where(f));
        if (this.flight) Object.assign(this.flight.to, p);
        [this.goal.lat, this.goal.lon] = [p.lat, p.lon];
      }
    }
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / f.for);
      const e = f.t * f.t * f.t * (f.t * (f.t * 6 - 15) + 10);
      const [a, b] = [spot(f.from.lat, f.from.lon), spot(f.to.lat, f.to.lon)];
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
      const [p, q] = angle > 1e-5 ? [Math.sin((1 - e) * angle) / Math.sin(angle), Math.sin(e * angle) / Math.sin(angle)] : [1 - e, e];
      Object.assign(v, place([0, 1, 2].map((k) => a[k]! * p + b[k]! * q) as V3));
      const over = Math.log(f.high / Math.max(f.from.km, f.to.km));
      v.km = Math.exp(Math.log(f.from.km) * (1 - e) + Math.log(f.to.km) * e + Math.max(0, over) * Math.sin(Math.PI * e));
      if (f.t >= 1) (this.flight = undefined), (this.goal = { ...f.to });
    } else {
      if (!this.held && Math.abs(this.spinV.x) + Math.abs(this.spinV.y) > 0.002) {
        const k = Math.exp(-dt * 4.2);
        this.goal.lon = ((this.goal.lon + (this.spinV.x * 55 * dt) / Math.max(0.12, Math.cos(v.lat * RAD)) + 540) % 360) - 180;
        this.goal.lat = Math.max(-86, Math.min(86, this.goal.lat + this.spinV.y * 55 * dt));
        [this.spinV.x, this.spinV.y] = [this.spinV.x * k, this.spinV.y * k];
      }
      if (this.turning) this.goal.lon = ((this.goal.lon + dt * 1.6 + 540) % 360) - 180;
      const k = this.moves ? 1 - Math.exp(-dt * (this.follow ? 5 : 11)) : 1;
      v.lat += (this.goal.lat - v.lat) * k;
      v.lon = ((v.lon + (((this.goal.lon - v.lon + 540) % 360) - 180) * k + 540) % 360) - 180;
      v.km *= (this.goal.km / v.km) ** k;
    }
    this.lean += (this.leanTo - this.lean) * (this.moves ? 1 - Math.exp(-dt * 9) : 1);
    this.u.uNow.value = this.now();
    this.u.uKm.value = v.km;
    this.u.uSun.value.set(...sun(this.clock()));
    // The card lets satellites go on by themselves for ten seconds. Then they are worked out anew.
    if (this.sats.length && !this.skyAt && this.then === undefined && now - this.satsAt > 10_000) (this.satsAt = now), this.fill();
    if (this.u.uCloud.value && !this.skyAt) {
      // They clear away where one comes down through them.
      const c = Math.min(1, Math.max(0, (v.km - 1500) / 3500));
      if (Math.abs(this.u.uClouds.value - c) > 0.004) (this.u.uClouds.value += (c - this.u.uClouds.value) * (1 - Math.exp(-dt * 3))), this.wake(60);
    }
    if (!this.skyAt && this.u.uReal.value > 0.5 && v.km < PICTURES_KM) {
      if (now - this.photosAt > 160) (this.photosAt = now), this.pictures.look(this.flight && this.flight.t < 0.6 ? this.flight.to : v, this.box.w, this.box.h, this.lean);
      if (this.pictures.step()) this.wake(140);
    }
    // Far away again for a while: the pieces of the ground are let go.
    if (now - this.streetsAt > 20_000 && this.streetsAt) (this.streetsAt = 0), this.streets.clear();
    if (now - this.photosAt > 20_000 && this.photosAt) (this.photosAt = 0), this.pictures.clear();
    if (this.skyAt) this.sky!.step(Date.now());
    else if (v.km < STREETS_KM) {
      if (now - this.streetsAt > 160) (this.streetsAt = now), this.streets.look(this.flight && this.flight.t < 0.6 ? this.flight.to : v, this.box.w, this.box.h, this.lean);
      if (this.streets.step()) this.wake(140);
    }
    const at = `${v.lat.toFixed(v.km < 60 ? 3 : v.km < 1500 ? 1 : 0)} ${v.lon.toFixed(v.km < 60 ? 3 : v.km < 1500 ? 1 : 0)} ${Math.round(Math.log(v.km) * 6)}`;
    if (at !== this.rested && !this.held && !this.flight && !this.turning && now - this.touched > 450) {
      this.rested = at;
      if (!this.pinned && !this.watching) this.point(this.rests && this.find(...this.rests));
      this.tells.onRest({ ...v });
    }
  }
  private aim(): void {
    const v = this.view;
    const d = v.km / KM / 2 / TAN;
    const n = new Vector3(...spot(v.lat, v.lon));
    const north = new Vector3(...heading(v.lat, v.lon, 0));
    const c = this.cam;
    // Leaning: around the spot one looks at, so it stays where it is.
    c.position.copy(n).addScaledVector(n, d * Math.cos(this.lean)).addScaledVector(north, -d * Math.sin(this.lean));
    c.up.copy(north);
    c.lookAt(n);
    c.near = d * 0.12;
    c.far = d + 3;
    if (this.box.right) c.setViewOffset(this.box.w, this.box.h, this.box.right / 2, 0, this.box.w, this.box.h);
    else c.clearViewOffset();
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    this.u.uPx.value = (2 * TAN) / this.box.h;
    // Close to the ground a thing that floats twelve kilometres up would be above one's head.
    this.u.uLift.value = Math.min(0.002, d * 0.03);
    this.streets.group.visible = v.km < STREETS_KM;
    this.pictures.group.visible = this.u.uReal.value > 0.5 && v.km < PICTURES_KM;
    this.space();
    this.u.uMid.value.copy(n);
    this.u.uReach.value = (v.km / KM) * Math.max(1.6, this.box.w / this.box.h) * (this.lean > 0.15 ? 2.3 : 1.4);
    if (this.way) this.way.material.resolution.set(this.box.w, this.box.h);
    for (const o of this.marked.children) if (o instanceof Line2) o.material.resolution.set(this.box.w, this.box.h);
    // The rough coast steps back for the real one.
    const thin = this.u.uReal.value > 0.5 ? 0.42 : 1;
    const back = this.streets.covers ? Math.min(1, Math.max(0, (v.km - 60) / 260)) : 1;
    [0.85, 0.32].forEach((a, i) => (this.inks[i]!.uniforms.uA!.value = a * back * (i ? Math.min(1, thin * 1.7) : thin)));
    const l = c.position.length();
    const rim = l / Math.sqrt(Math.max(1e-4, l * l - 1));
    this.halo.quaternion.copy(new Mesh().quaternion);
    this.halo.position.set(0, 0, 0);
    this.halo.up.copy(c.up);
    this.halo.lookAt(c.position);
    this.halo.scale.setScalar(rim * 1.9);
    this.halo.visible = l > 1.12;
    this.halo.updateMatrixWorld(true);
    const s = this.u.uSun.value.clone().applyQuaternion(this.halo.quaternion.clone().invert());
    (this.halo.material.uniforms.uSunAt!.value as Vector3).copy(s);
    this.coasts.children[2] && (this.coasts.children[2].visible = this.u.uReal.value < 0.5 && v.km > 6500 && this.level !== "low");
  }
  /** Stars behind the real earth. They are too far away to move when one goes round it. */
  private space(): void {
    const on = this.u.uReal.value > 0.5 && this.level !== "low" && this.view.km > 2500;
    if (on && !this.stars) {
      const [n, p, c] = [1500, [] as number[], [] as number[]];
      for (let i = 0; i < n; i++) {
        const [z, a] = [Math.random() * 2 - 1, Math.random() * Math.PI * 2];
        const r = Math.sqrt(1 - z * z);
        p.push(r * Math.cos(a), z, r * Math.sin(a));
        c.push(0.15 + Math.random() ** 5 * 0.85);
      }
      this.stars = new Points(new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(p), 3)).setAttribute("how", new BufferAttribute(new Float32Array(c), 1)), new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uPx_: { value: 1 } },
        vertexShader: "attribute float how; uniform float uPx_; varying float vH; void main(){ vH = how; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position * 10., 1.); gl_Position = p.xyww; gl_PointSize = (1.1 + how * 1.7) * uPx_; }",
        fragmentShader: "varying float vH; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vec3(.86, .92, 1.), smoothstep(.5, .1, d) * min(1., vH * 1.5)); }"
      }));
      this.stars.frustumCulled = false;
      this.stars.renderOrder = 0.1;
      this.scene.add(this.stars);
    }
    if (this.stars) (this.stars.visible = on), (this.stars.material.uniforms.uPx_!.value = this.gl.getPixelRatio());
  }
  draw(): void {
    this.frames++;
    this.drawn++;
    if (this.skyAt && this.sky) {
      this.sky.paint(this.u.uFlame.value, this.u.uGround.value, this.gl.getPixelRatio());
      this.sky.render(this.gl, this.box.w / this.box.h);
      this.names.put(this.sky.names(this.box.w, this.box.h, this.hot?.id), this.colour, this.corners());
      return;
    }
    this.aim();
    const g = this.u.uGround.value;
    this.gl.setClearColor(0, 1);
    this.gl.setClearColor((Math.round(g.x * 255) << 16) | (Math.round(g.y * 255) << 8) | Math.round(g.z * 255), 1);
    const how = this.style === "real" || this.style === "holo" ? undefined : this.style;
    if (how) (this.lens ??= new Lens()).through(this.gl, how, this.now(), () => this.gl.render(this.scene, this.cam));
    else this.gl.render(this.scene, this.cam);
    this.names.put(this.labels(), this.colour, this.corners(), this.boxed ? this.frames_() : []);
  }
  private boxed = false;
  /** Corners and figures around everything in view. */
  boxes(on: boolean): void {
    if (this.boxed === on) return;
    this.boxed = on;
    this.wake(200);
  }
  private frames_(): Box[] {
    const { w, h } = this.box;
    const seen = this.marks.flatMap((x) => {
      const s = this.onScreen(this.where(x));
      return s && s.x > 0 && s.x < w && s.y > 0 && s.y < h ? [{ m: x.m, ...s, loud: x.m.id === this.hot?.id || x.m.id === this.follow }] : [];
    });
    return frames(seen, { low: 40, medium: 90, high: 180 }[this.level], w, h);
  }
  /** The title and the box to talk stand here. */
  private corners(): [number, number, number, number][] {
    const { w, h } = this.box;
    return w < 500 ? [] : [[0, 0, 400, 100], [w - 270, 0, w, 74], [w / 2 - 280, h - 120, w / 2 + 280, h]];
  }
  private labels(): Name[] {
    const out: Name[] = [];
    const add = (p: V3, n: Omit<Name, "x" | "y">) => {
      const s = this.onScreen(p);
      if (s && s.x > -40 && s.x < this.box.w && s.y > 0 && s.y < this.box.h) out.push({ ...n, ...s });
    };
    const km = this.view.km;
    const few = this.marks.length < 26 || km < 700;
    for (const x of this.marks) {
      const mine = x.m.id === this.hot?.id || x.m.id === this.follow;
      const way = x.m.trip && (mine || km < 900) ? `  ${x.m.trip.from.code} to ${x.m.trip.to.code}` : "";
      const text = mine ? x.m.name + way : x.m.layer === "satellites" ? (/^(ISS|Tiangong|Hubble)$/.test(x.m.name) ? x.m.name : "") : (x.m.label ?? (few || (x.m.size ?? 0) > 0.7 ? (x.m.layer === "news" || x.m.layer === "cameras" || x.m.layer === "radio" ? "" : x.m.name + way) : ""));
      if (text && !(this.boxed && framed(x.m.layer))) add(this.where(x), { text, weight: (mine ? 100 : 10) + (x.m.size ?? 0) * 10 + (x.m.layer === "pin" ? 40 : x.m.layer === "people" || x.m.layer === "mine" ? 20 : 0), tone: mine || x.m.layer === "pin" ? "loud" : undefined });
    }
    for (const a of this.zones) if (a.km < km * 2.5) add(onward(spot(a.lat, a.lon), heading(a.lat, a.lon, 0), a.km / KM)[0], { text: a.name, weight: 44, tone: "loud", on: true });
    const words = km < STREETS_KM ? this.streets.words(km) : [];
    for (const w of words) add(spot(w.lat, w.lon), { text: w.text, weight: w.weight, tone: w.tone, on: true });
    // The map knows its towns better, where it is there.
    if (km < 9000 && !words.length) this.cities.slice(0, km < 5000 ? 200 : 40).forEach((c, i) => add(spot(c.lat, c.lon, 1.002), { text: c.name, weight: 5 - i / 60, tone: km < 1500 ? "quiet" : "faint", on: true }));
    return out;
  }
  /** What one sees right now, as a picture to keep. */
  shot(): string {
    this.draw();
    const c = document.createElement("canvas");
    [c.width, c.height] = [this.canvas.width, this.canvas.height];
    const g = c.getContext("2d")!;
    g.drawImage(this.canvas, 0, 0);
    g.drawImage(this.names.source, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.92).split(",")[1]!;
  }
  /** For tests: as if some time had passed. */
  skip(seconds: number): void {
    for (let t = 0; t < seconds; t += 0.05) this.step(0.05);
    this.draw();
  }
  close(): void {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.undo.forEach((f) => f());
    this.sky?.close();
    this.radar();
    this.route();
    this.areas([]);
    this.streets.clear();
    this.pictures.clear();
    this.lens?.close();
    (this.stars?.geometry.dispose(), this.stars?.material.dispose());
    for (const k of ["uDay", "uNight", "uRelief", "uCloud"] as const) this.u[k].value?.dispose();
    for (const o of [this.ball, this.halo, this.arrows, this.dots, this.ways, ...(this.coasts.children as LineSegments[])]) (o as Mesh).geometry.dispose();
    for (const m of [this.ball.material, this.halo.material, this.arrows.material, this.dots.material, this.ways.material, ...this.inks]) m.dispose();
    this.u.uLand.value?.dispose();
    this.gl.dispose();
    this.gl.forceContextLoss();
  }
}
