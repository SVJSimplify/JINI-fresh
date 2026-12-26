import {
  ACESFilmicToneMapping, AdditiveBlending, BackSide, Box3, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DirectionalLight, DoubleSide, EdgesGeometry, Euler, Group, HalfFloatType, LineBasicMaterial, LineSegments, Material, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PCFShadowMap, PerspectiveCamera, Plane, PlaneGeometry, PMREMGenerator, Points, Quaternion, Raycaster, RingGeometry, Scene, ShaderMaterial, ShadowMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { shapeOf, type Model, type Part } from "./shape";
import { follow, Turn } from "./turn";
import { holo, holoLine, shared, stuff } from "./stuff";

/** The room a model stands in: light, floor, camera, and everything one can do to it with a mouse or a hand. */
export interface Tag {
  name: string;
  note?: string;
  /** On the screen, in CSS pixels. */
  x: number;
  y: number;
}
export interface StageEvents {
  /** The extra movements of hands that the screen does, not the picture. */
  onFlip?(way: 1 | -1): void;
  onSave?(): void;
  onSwap?(): void;
  onSpin?(on: boolean): void;
  /** The part under the pointer. */
  onPoint(p: { name: string; note?: string } | null): void;
  /** A part was picked: pressed with the mouse, or pointed at for a moment by hand. It stays until another one is. */
  onPick(p: { name: string; note?: string } | null): void;
  /** Names of the parts while it is apart, with where they are. Called with every frame. */
  onTags(t: Tag[]): void;
  onApart(amount: number): void;
}
interface Piece {
  name: string;
  note?: string;
  part?: Part;
  /** Holds what moves by itself; lies in `away`. */
  root: Group;
  body: Object3D;
  meshes: Mesh[];
  real: Material[];
  holo?: ShaderMaterial;
  depth?: Mesh;
  lines?: LineSegments;
  outline?: LineSegments;
  pull: Vector3;
  /** Dragged there by hand. */
  held: Vector3;
  heldTo: Vector3;
  middle: Vector3;
  size: number;
  hot: number;
  /** What its form was made from. */
  key?: string;
  /** Has just changed, and shows it until then. */
  flash?: number;
}

const FOV = 34;
const TAU = Math.PI * 2;
const smooth = follow;

export class Stage {
  private readonly gl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly cam = new PerspectiveCamera(FOV, 1, 0.05, 400);
  private readonly turn = new Group();
  private readonly model = new Group();
  private readonly floor = new Group();
  private readonly projector = new Group();
  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private ao?: GTAOPass;
  private readonly s = shared();
  private pieces: Piece[] = [];
  private key!: DirectionalLight;
  private rims: DirectionalLight[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  /** How it is turned, and how it swings. */
  private readonly way = new Turn();
  private high = 0.24;
  /** How much room it takes when it is apart. */
  private open = { size: new Vector3(1, 1, 1), middle: new Vector3() };
  private roll = 0;
  private zoom = 1;
  private zoomTo = 1;
  private apart = 0;
  private apartTo = 0;
  private told = 0;
  private look: "real" | "holo" = "holo";
  private mix = 0;
  private spinning = true;
  private touched = 0;
  private size = 5;
  private height = 3;
  private from = 0;
  private readonly flame = new Color("#5fe37a");
  private readonly flame2 = new Color("#5fe37a");
  private hot?: Piece;
  private lit?: Piece;
  private pinned?: Piece;
  private hotAt = 0;
  private litUntil = 0;
  private slow = 0;
  private quality = 2;
  private box = { w: 1, h: 1 };
  private foot = 0;
  private gone = false;
  private motes!: Points;
  private back!: Mesh;
  private token = 0;
  private moves = true;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly on: StageEvents
  ) {
    this.gl = new WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", alpha: false });
    this.gl.toneMapping = ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.02;
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap;
    this.scene.add(this.turn, this.floor);
    this.turn.add(this.model);
    this.light();
    this.ground();
    this.wire();
    this.pointer();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- the room

  /** A photographer's studio: a big soft light above, two strips at the sides, and a dark room around them. */
  private light(): void {
    const room = new Scene();
    const wall = new Mesh(new BoxGeometry(30, 18, 30), new MeshStandardMaterial({ color: "#202326", roughness: 1, side: BackSide }));
    room.add(wall);
    const panel = (w: number, h: number, power: number, at: [number, number, number], tint = "#ffffff") => {
      const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(tint).multiplyScalar(power), side: DoubleSide }));
      m.position.set(...at);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    panel(12, 8, 7, [0, 8.6, 1]);
    panel(2.2, 11, 9, [-12, 2, 4], "#dfe9ff");
    panel(2.2, 11, 7, [12, 2, 1], "#fff0de");
    panel(9, 2, 4, [0, 3, -13]);
    panel(5, 5, 2.2, [5, -1, 13]);
    panel(16, 16, 0.35, [0, -8.5, 0]);
    const pm = new PMREMGenerator(this.gl);
    this.scene.environment = pm.fromScene(room, 0.025).texture;
    this.scene.environmentIntensity = 0.5;
    pm.dispose();
    room.traverse((o) => o instanceof Mesh && (o.geometry.dispose(), (o.material as Material).dispose()));

    this.key = new DirectionalLight("#fff6ea", 1.7);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 5;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.03;
    this.rims = [new DirectionalLight("#ffffff", 1.1), new DirectionalLight("#ffffff", 0.8)];
    this.rims[0]!.position.set(-6, 3, -7);
    this.rims[1]!.position.set(7, 1.5, -6);
    this.scene.add(this.key, this.key.target, ...this.rims);
  }

  private ground(): void {
    this.back = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: { uA: { value: new Color() }, uB: { value: new Color() }, uGlow: { value: this.flame }, uHolo: { value: 0 } },
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }",
        fragmentShader: `varying vec2 vUv; uniform vec3 uA, uB, uGlow; uniform float uHolo;
          float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          void main() { float d = distance(vUv, vec2(0.5, 0.46)); vec3 c = mix(uA, uB, vUv.y * 0.7 + vUv.x * 0.3) + 0.006;
            // A strong colour is as bright here as a grey one, and quieter: the model is what counts.
            float l = dot(c, vec3(0.3, 0.6, 0.1)); vec3 calm = mix(vec3(l), c, 0.55) * min(1.0, 0.015 / l); c = mix(calm, c, uHolo);
            c *= mix(mix(4.6, 0.9, smoothstep(0.0, 0.8, d)), mix(1.5, 0.5, smoothstep(0.0, 0.8, d)), uHolo); c += uGlow * (0.006 + uHolo * 0.012) * exp(-d * d * 7.0);
            gl_FragColor = vec4(c + (h(gl_FragCoord.xy) - 0.5) / 160.0, 1.0); }`
      })
    );
    this.back.frustumCulled = false;
    this.back.renderOrder = -10;
    this.scene.add(this.back);

    const shade = new Mesh(new CircleGeometry(1, 64), new ShadowMaterial({ opacity: 0.42 }));
    shade.rotation.x = -Math.PI / 2;
    shade.receiveShadow = true;
    shade.name = "shade";
    // Where a thing stands it is darkest. A picture of that is enough, and costs nothing.
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, "rgba(0,0,0,0.62)");
    r.addColorStop(0.45, "rgba(0,0,0,0.3)");
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    const spot = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false }));
    spot.rotation.x = -Math.PI / 2;
    spot.position.y = 0.002;
    spot.name = "spot";
    this.floor.add(shade, spot);

    const line = (r0: number, r1: number, power: number, from = 0, to = TAU) => {
      const m = new Mesh(new RingGeometry(r0, r1, 128, 1, from, to), new MeshBasicMaterial({ color: this.flame, transparent: true, opacity: power, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.004;
      m.userData.power = power;
      this.projector.add(m);
      return m;
    };
    line(0.993, 1, 0.7);
    line(0.9, 0.905, 0.35);
    for (let i = 0; i < 72; i++) line(1.03, i % 6 ? 1.055 : 1.09, i % 6 ? 0.28 : 0.7, (i / 72) * TAU, (i / 72) * TAU + 0.012);
    line(1.13, 1.145, 0.6, 0.3, 1.5).userData.turn = 0.25;
    line(1.13, 1.145, 0.6, 3.6, 4.5).userData.turn = 0.25;
    line(0.8, 0.812, 0.4, 0, 2.2).userData.turn = -0.4;
    const beam = new Mesh(
      new CylinderGeometry(1.02, 0.72, 1, 64, 1, true),
      new ShaderMaterial({
        transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
        uniforms: { uColor: { value: this.flame }, uOn: { value: 0 }, uTime: this.s.uTime },
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: "varying vec2 vUv; uniform vec3 uColor; uniform float uOn, uTime; void main() { float a = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.4) * 0.05 * (0.75 + 0.25 * sin(vUv.x * 160.0 + uTime * 0.6)); gl_FragColor = vec4(uColor * a * uOn, 1.0); }"
      })
    );
    beam.name = "beam";
    this.projector.add(beam);
    const n = 240;
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) p.set([Math.random() * TAU, Math.random(), Math.sqrt(Math.random())], i * 3);
    const mg = new BufferGeometry();
    mg.setAttribute("position", new BufferAttribute(p, 3));
    this.motes = new Points(
      mg,
      new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending,
        uniforms: { uColor: { value: this.flame }, uTime: this.s.uTime, uOn: { value: 0 }, uR: { value: 1 }, uH: { value: 1 }, uPx: { value: 1 } },
        vertexShader: "uniform float uTime, uR, uH, uPx; varying float vA; void main() { float h = fract(position.y + uTime * (0.03 + fract(position.x * 7.0) * 0.04)); float a = position.x + uTime * 0.08; vec3 p = vec3(cos(a) * position.z * uR, h * uH, sin(a) * position.z * uR); vA = sin(h * 3.14159) * (0.4 + 0.6 * fract(position.x * 13.0)); vec4 v = modelViewMatrix * vec4(p, 1.0); gl_PointSize = uPx * (1.4 + fract(position.x * 5.0) * 2.2); gl_Position = projectionMatrix * v; }",
        fragmentShader: "uniform vec3 uColor; uniform float uOn; varying float vA; void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uColor * vA * uOn * smoothstep(0.5, 0.0, d) * 1.5, 1.0); }"
      })
    );
    this.motes.frustumCulled = false;
    this.projector.add(this.motes);
    this.floor.add(this.projector);
  }

  private wire(): void {
    const target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.gl, target);
    this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.ao = new GTAOPass(this.scene, this.cam, 4, 4);
    this.ao.blendIntensity = 0.85;
    // The floor ends somewhere, and its end must not be darkened into a line behind small things.
    const ao = this.ao as unknown as { _overrideVisibility(): void; _restoreVisibility(): void };
    const [hide, back] = [ao._overrideVisibility.bind(ao), ao._restoreVisibility.bind(ao)];
    ao._overrideVisibility = () => (hide(), void (this.floor.visible = false));
    ao._restoreVisibility = () => (back(), void (this.floor.visible = true));
    this.composer.addPass(this.ao);
    this.bloom = new UnrealBloomPass(new Vector2(4, 4), 0.4, 0.7, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** The window's own colours, so the workshop belongs to it. */
  paint(c: { flame: string; flame2: string; ground: string[]; moves: boolean; light: boolean }): void {
    this.flame.set(c.flame);
    this.flame2.set(c.flame2);
    this.s.uEdge.value.set(c.flame);
    this.moves = c.moves;
    const u = (this.back.material as ShaderMaterial).uniforms;
    u.uA!.value.set(c.ground.at(-1) ?? "#1a1a19");
    u.uB!.value.set(c.ground[0] ?? "#1a1a19");
    // Light needs something darker behind it to be seen.
    if (c.light) for (const k of ["uA", "uB"] as const) u[k]!.value.set("#1c1f21");
    for (const o of this.projector.children) if (o.userData.power) ((o as Mesh).material as MeshBasicMaterial).color.copy(this.flame);
    // Light that is already there takes the new colour the next time it is drawn.
    for (const p of this.pieces) {
      p.holo?.dispose();
      (p.outline?.material as Material | undefined)?.dispose();
      (p.lines?.material as Material | undefined)?.dispose();
      if (p.depth) p.body.remove(p.depth);
      if (p.lines) p.body.remove(p.lines);
      p.holo = p.depth = p.lines = undefined;
    }
    if (this.pieces.length) this.dress();
    this.rims[0]!.color.set("#ffffff").lerp(this.flame, 0.35);
    this.rims[1]!.color.set("#ffffff").lerp(this.flame2, 0.3);
  }

  private watching = false;
  /** How much is left out for speed, 0 to 3. */
  private ease = 0;
  /** While hands are watched, being quick counts more than the last bit of polish. */
  watch(on: boolean): void {
    if (on === this.watching) return;
    this.watching = on;
    this.ease = 0;
    this.slow = 0;
    this.dress();
    this.resize(this.box.w, this.box.h);
  }

  resize(w: number, h: number, foot = this.foot): void {
    this.foot = foot;
    this.box = { w: Math.max(1, w), h: Math.max(1, h) };
    const px = Math.min(window.devicePixelRatio || 1, this.quality > 1 ? (this.watching ? [1.25, 1, 0.8, 0.65][this.ease]! : 2) : this.quality > 0 ? (this.watching ? [1, 0.9, 0.75, 0.6][this.ease]! : 1.25) : this.watching ? 0.6 : 0.85);
    // Smooth edges cost four times the work for each point.
    const samples = this.watching && this.ease > 0 ? 0 : this.quality > 0 ? 4 : 0;
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) if (t.samples !== samples) (t.samples = samples), t.dispose();
    this.gl.setPixelRatio(px);
    this.gl.setSize(this.box.w, this.box.h, false);
    this.composer.setPixelRatio(px);
    this.composer.setSize(this.box.w, this.box.h);
    this.cam.aspect = this.box.w / this.box.h;
    // The lower edge belongs to the buttons, so the model stands a little higher.
    this.frameIt();
    (this.motes.material as ShaderMaterial).uniforms.uPx!.value = px;
  }

  // ---------------------------------------------------------------- the model

  private clear(keep = new Set<BufferGeometry>()): void {
    this.model.clear();
    this.grip = undefined;
    for (const p of this.pieces) {
      for (const { geometry: g } of p.meshes)
        if (!keep.has(g)) {
          (g.userData.edges as BufferGeometry | undefined)?.dispose();
          g.dispose();
        }
      p.real.forEach((m) => m.dispose());
      p.holo?.dispose();
      (p.outline?.material as Material | undefined)?.dispose();
      (p.lines?.material as Material | undefined)?.dispose();
    }
    this.pieces = [];
    this.hot = this.lit = this.pinned = undefined;
  }

  /** Builds it out of its parts. The old one stays until the new one is there. */
  async show(m: Model, flash?: string[]): Promise<{ loose: string[]; size: [number, number, number] } | undefined> {
    const mine = ++this.token;
    // The same thing with something changed: it stays as it is turned and pulled apart, and only what is new is made.
    const before = new Map(this.pieces.map((p) => [p.name, p]));
    const same = before.size > 0 && m.parts.filter((p) => before.has(p.name)).length >= Math.max(before.size, m.parts.length) * 0.6;
    const known = new Map(this.pieces.flatMap((p) => (p.key ? [[p.key, p.meshes[0]!.geometry] as const] : [])));
    const reach = Math.max(1e-3, ...m.parts.flatMap((p) => p.at.map((v) => Math.abs(v))), ...m.parts.map((p) => Math.max(p.r ?? 0, p.h ?? 0, ...(p.size ?? []))));
    const made: { p: Part; g: BufferGeometry; key: string }[] = [];
    for (const [i, p] of m.parts.entries()) {
      try {
        const { name: _n, note: _o, color: _c, material: _m, spin: _s, swing: _w, pivot: _v, pull: _p, group: _g, ...form } = p;
        const key = JSON.stringify([reach, form]);
        made.push({ p, key, g: known.get(key) ?? (await shapeOf(p, reach)) });
      } catch {
        // One part that cannot be drawn does not take the others with it.
      }
      // The window goes on moving while a big one is made.
      if (i % 6 === 5) await new Promise((r) => setTimeout(r));
      if (mine !== this.token || this.gone) return undefined;
    }
    const all = new Box3();
    for (const { g } of made) {
      g.computeBoundingBox();
      all.union(g.boundingBox!);
    }
    if (all.isEmpty()) return undefined;
    const unit = Math.max(...all.getSize(new Vector3()).toArray());
    const pose = same ? { yaw: this.way.yaw, yawTo: this.way.yawTo, pitch: this.way.pitch, pitchTo: this.way.pitchTo, zoom: this.zoom, zoomTo: this.zoomTo, apart: this.apart, apartTo: this.apartTo, roll: this.roll, held: new Map([...before].map(([n, p]) => [n, p.heldTo.clone()])), pin: this.pinned?.name } : undefined;
    this.clear(new Set(made.map((x) => x.g)));
    const middle = all.getCenter(new Vector3());
    for (const { p, g, key } of made) {
      const mat = stuff(p.material, p.color, unit, this.s);
      const mesh = new Mesh(g, mat);
      const solid = !["glass", "glow", "liquid"].includes(p.material);
      mesh.castShadow = p.material !== "glow";
      mesh.receiveShadow = solid;
      this.add({ name: p.name, note: p.note, part: p, key }, mesh, [mat], middle, p.pull ? new Vector3(...p.pull) : undefined);
    }
    const r = this.placed(all, m.parts);
    if (pose) {
      const { yaw, yawTo, pitch, pitchTo, ...rest } = pose;
      Object.assign(this.way, { yaw, yawTo, pitch, pitchTo });
      Object.assign(this, { zoom: rest.zoom, zoomTo: rest.zoomTo, apart: rest.apart, apartTo: rest.apartTo, roll: rest.roll });
      for (const p of this.pieces) p.held.copy(p.heldTo.copy(rest.held.get(p.name) ?? p.heldTo));
      this.s.uCut.value = 1e6;
      if (rest.pin) this.trace((this.pinned = this.pieces.find((p) => p.name === rest.pin)));
    }
    for (const p of this.pieces) if (flash?.includes(p.name)) p.flash = this.time + 0.7;
    return r;
  }

  /** A ready file. What its maker named is a part. */
  async showFile(data: ArrayBuffer): Promise<{ loose: string[]; size: [number, number, number] } | undefined> {
    const mine = ++this.token;
    const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
    const file = await new GLTFLoader().parseAsync(data, "");
    if (mine !== this.token || this.gone) return undefined;
    file.scene.updateMatrixWorld(true);
    const all = new Box3().setFromObject(file.scene);
    if (all.isEmpty()) return undefined;
    this.clear();
    const middle = all.getCenter(new Vector3());
    let n = 0;
    file.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const g = (o.geometry as BufferGeometry).clone().applyMatrix4(o.matrixWorld);
      const mats = (Array.isArray(o.material) ? o.material : [o.material]) as Material[];
      const mesh = new Mesh(g, o.material as Material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.add({ name: o.name.replace(/[_.]+/g, " ").trim() || `part ${++n}` }, mesh, mats, middle);
    });
    return this.placed(all, []);
  }

  private add(who: Pick<Piece, "name" | "note" | "part" | "key">, mesh: Mesh, real: Material[], middle: Vector3, pull?: Vector3): void {
    mesh.geometry.computeBoundingBox();
    const b = mesh.geometry.boundingBox!;
    const c = b.getCenter(new Vector3());
    const body = new Group();
    body.add(mesh);
    const root = new Group();
    root.add(body);
    this.model.add(root);
    this.pieces.push({ ...who, root, body, meshes: [mesh], real, pull: pull ?? c.clone().sub(middle), held: new Vector3(), heldTo: new Vector3(), middle: c, size: b.getSize(new Vector3()).length(), hot: 0 });
  }

  private placed(all: Box3, parts: Part[]): { loose: string[]; size: [number, number, number] } {
    const size = all.getSize(new Vector3());
    this.size = Math.max(size.x, size.y, size.z, 1e-3);
    this.height = size.y;
    this.from = all.min.y;
    const mid = all.getCenter(new Vector3());
    this.model.position.set(-mid.x, -all.min.y, -mid.z);
    const wide = Math.max(size.x, size.z, size.y * 0.45) * 0.62;
    this.floor.children.forEach((o) => o.name === "shade" && o.scale.setScalar(wide * 6));
    this.floor.getObjectByName("spot")!.scale.set(size.x * 0.62 + wide * 0.12, size.z * 0.62 + wide * 0.12, 1);
    this.projector.children.forEach((o) => {
      if (o.name === "beam") {
        o.scale.set(wide, size.y * 0.9, wide);
        o.position.y = size.y * 0.45;
      } else if (o !== this.motes) o.scale.set(wide, wide, 1);
    });
    const mu = (this.motes.material as ShaderMaterial).uniforms;
    mu.uR!.value = wide;
    mu.uH!.value = size.y * 1.15;
    // Parts without a way of their own go outwards. What lies in the middle goes the long way.
    const long = size.x >= size.y && size.x >= size.z ? "x" : size.y >= size.z ? "y" : "z";
    for (const p of this.pieces) {
      if (p.part?.pull) continue;
      const out = p.pull;
      if (out.length() < this.size * 0.06) out[long] += (p.middle[long] >= mid[long] ? 1 : -1) * this.size * 0.1;
      p.pull = out.multiplyScalar(0.95);
    }
    const wideBox = new Box3();
    for (const p of this.pieces) wideBox.union(p.meshes[0]!.geometry.boundingBox!.clone().translate(p.pull));
    this.open = { size: wideBox.getSize(new Vector3()), middle: wideBox.getCenter(new Vector3()).sub(mid).setY(wideBox.getCenter(new Vector3()).y - all.min.y) };
    const s = this.size * 1.3;
    this.key.position.set(s * 0.7, s * 1.7, s * 1.1);
    this.key.target.position.set(0, size.y * 0.4, 0);
    Object.assign(this.key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.1, far: s * 5 });
    this.key.shadow.camera.updateProjectionMatrix();
    if (this.ao) this.ao.updateGtaoMaterial({ radius: this.size * 0.05, distanceExponent: 1.4, thickness: this.size * 0.06, scale: 1.1, samples: 12 });
    this.cam.near = this.size * 0.02;
    this.cam.far = this.size * 60;
    this.cam.updateProjectionMatrix();
    this.apart = this.apartTo = 0;
    this.roll = 0;
    this.zoom = this.moves ? 1.25 : 1;
    this.zoomTo = 1;
    this.way.yaw = this.moves ? -0.5 : 0.6;
    this.way.yawTo = 0.6;
    // What lies flat is seen from further up.
    this.high = MathUtils.lerp(0.62, 0.24, Math.min(1, size.y / (Math.max(size.x, size.z) * 0.4)));
    this.way.pitch = this.way.pitchTo = this.high;
    this.way.stop();
    this.touched = 0;
    // It is drawn from the ground up.
    this.s.uCut.value = this.moves ? -size.y * 0.05 : size.y * 9;
    this.dress();
    return { loose: this.loose(parts), size: [size.x, size.y, size.z] };
  }

  /** Parts that touch nothing. Told to whoever built it. */
  private loose(parts: Part[]): string[] {
    const own = this.pieces.map((p) => p.meshes[0]!.geometry.boundingBox!.clone().expandByScalar(this.size * 0.012));
    const home = own.map((_, i) => i);
    const top = (i: number): number => (home[i] === i ? i : (home[i] = top(home[i]!)));
    for (let i = 0; i < own.length; i++) for (let k = i + 1; k < own.length; k++) if (own[i]!.intersectsBox(own[k]!)) home[top(i)] = top(k);
    const many = new Map<number, number>();
    own.forEach((_, i) => many.set(top(i), (many.get(top(i)) ?? 0) + 1));
    const main = [...many].sort((a, b) => b[1] - a[1])[0]?.[0];
    const free = this.pieces.filter((_, i) => top(i) !== main).filter((p) => p.part?.material !== "glow" && !p.part?.pivot);
    // When most of it floats, it is meant to: planets, a cloud, a swarm.
    return free.length > parts.length * 0.4 ? [] : free.map((p) => p.name);
  }

  // ---------------------------------------------------------------- how it is drawn

  setLook(l: "real" | "holo"): void {
    if (l === this.look && this.pieces.length) return;
    this.look = l;
    this.dress();
    if (this.moves && this.pieces.length) this.s.uCut.value = -this.height * 0.02;
  }

  private dress(): void {
    const light = this.look === "holo";
    for (const p of this.pieces) {
      const mesh = p.meshes[0]!;
      if (light && !p.holo) {
        const tint = this.flame.clone();
        // Parts differ a little, so one can tell them from each other.
        const base = p.part?.color ? new Color(p.part.color) : tint;
        const hsl = { h: 0, s: 0, l: 0 };
        base.getHSL(hsl);
        if (hsl.s > 0.35) tint.lerp(new Color().setHSL(hsl.h, 0.9, 0.58), p.part?.material === "glow" ? 0.75 : 0.3);
        tint.lerp(this.flame2, (p.middle.y - this.from) / Math.max(1e-3, this.height) * 0.75);
        p.holo = holo(tint, this.s);
        // First only its depth, so one does not see through it into a tangle.
        p.depth = new Mesh(mesh.geometry, new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
        p.depth.renderOrder = -1;
        p.depth.onBeforeRender = () => undefined;
        const n = mesh.geometry.attributes.position!.count;
        p.lines = new LineSegments((mesh.geometry.userData.edges ??= n < 160000 ? new EdgesGeometry(mesh.geometry, 32) : new BufferGeometry()) as BufferGeometry, holoLine(tint, this.s));
        p.body.add(p.depth, p.lines);
      }
      if (light && p.depth) {
        const cut = this.s.uCut;
        const mat = p.depth.material as MeshBasicMaterial;
        if (!mat.userData.cut) {
          mat.userData.cut = true;
          mat.onBeforeCompile = (sh) => {
            sh.uniforms.uCut = cut;
            sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vHigh;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvHigh = (modelMatrix * vec4(position, 1.0)).y;");
            sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vHigh; uniform float uCut;").replace("#include <clipping_planes_fragment>", "if (vHigh > uCut) discard;");
          };
        }
      }
      mesh.material = light ? p.holo! : p.real.length === 1 ? p.real[0]! : p.real;
      mesh.castShadow = !light && p.part?.material !== "glow";
      if (p.depth) p.depth.visible = light;
      if (p.lines) p.lines.visible = light;
    }
    // Light throws no shadow, so none is worked out.
    this.key.castShadow = !light;
    this.bloom.enabled = !(this.watching && this.ease > 2);
    this.floor.getObjectByName("shade")!.visible = !light;
    this.floor.getObjectByName("spot")!.visible = !light;
    this.bloom.strength = light ? 0.38 : 0.34;
    this.bloom.threshold = light ? 0.5 : 1.35;
    this.bloom.radius = light ? 0.62 : 0.7;
    if (this.ao) this.ao.enabled = !light && this.quality > 1 && !this.watching;
  }

  /** `turn` also brings it to where one sees along its length. */
  explode(v: number, now = false, turn = false): void {
    const o = this.open.size;
    if (turn && v > 0.5 && this.apartTo < 0.2 && Math.max(o.x, o.z) > o.y * 1.3) {
      const to = o.z > o.x ? 1.05 : 0.45;
      this.way.yawTo = to + Math.round((this.way.yaw - to) / TAU) * TAU;
      this.way.stop();
    }
    this.apartTo = Math.min(1, Math.max(0, v));
    if (now) this.apart = this.apartTo;
    if (!v) for (const p of this.pieces) p.heldTo.set(0, 0, 0);
    this.touched = this.time;
  }
  get amount(): number {
    return this.apartTo;
  }
  setSpin(on: boolean): void {
    this.spinning = on;
  }
  flip(way: 1 | -1): void {
    this.on.onFlip?.(way);
  }
  save(): void {
    this.on.onSave?.();
  }
  swap(): void {
    this.on.onSwap?.();
  }
  still(): void {
    this.way.stop();
    this.on.onSpin?.(false);
  }
  /** Moves the whole thing over the screen. */
  private readonly aside = { x: 0, y: 0 };
  private readonly asideTo = { x: 0, y: 0 };
  shift(dx: number, dy: number): void {
    const keep = (v: number, most: number) => Math.max(-most, Math.min(most, v));
    this.asideTo.x = keep(this.asideTo.x + dx * 1.3, 0.7);
    this.asideTo.y = keep(this.asideTo.y + dy * 1.3, 0.6);
    this.touched = this.time;
  }
  reset(): void {
    this.explode(0);
    this.way.yawTo = Math.round((this.way.yaw - 0.6) / TAU) * TAU + 0.6;
    this.way.pitchTo = this.high;
    this.zoomTo = 1;
    this.asideTo.x = this.asideTo.y = 0;
    this.roll = 0;
    this.way.stop();
  }
  /** Lights up a part, and brings it where one can see it. */
  point(name: string): void {
    const p = this.pieces.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!p) return;
    this.lit = p;
    this.litUntil = this.time + 9;
    this.on.onPoint({ name: p.name, note: p.note });
    this.way.yawTo = Math.atan2(-(p.middle.x + this.model.position.x), p.middle.z + this.model.position.z) + Math.round(this.way.yaw / TAU) * TAU + 0.25;
    this.way.stop();
    this.touched = this.time + 6;
    if (this.apartTo < 0.2) this.explode(0.35);
    this.touched = this.time + 6;
  }

  // ---------------------------------------------------------------- hands and mouse

  rhythm(gap: number): void {
    this.way.gap = gap;
  }

  /** Taken in the hand, or let go. */
  hold(on: boolean): void {
    this.way.hold(on, performance.now() / 1000);
    this.touched = this.time;
  }
  rotate(dx: number, dy: number): void {
    this.way.by(dx, dy, performance.now() / 1000);
    this.touched = this.time;
  }
  scale(k: number): void {
    this.zoomTo = Math.min(3.2, Math.max(0.25, this.zoomTo * k));
    this.touched = this.time;
  }
  tilt(a: number): void {
    this.roll = Math.min(0.9, Math.max(-0.9, this.roll + a));
    this.touched = this.time;
  }

  private readonly ray = new Raycaster();
  /** The part at a place on the screen, from 0 to 1. */
  at(x: number, y: number): Piece | undefined {
    this.ray.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), this.cam);
    const hit = this.ray.intersectObjects(this.pieces.map((p) => p.meshes[0]!), false).find((h) => h.point.y < this.s.uCut.value);
    return hit && this.pieces.find((p) => p.meshes[0] === hit.object);
  }
  private hoverAt = 0;
  /** Looking for the part goes through all its triangles, so not more often than anybody can see. */
  hover(x: number, y: number, now = false): Piece | undefined {
    const t = performance.now();
    if (!now && t - this.hoverAt < 70) return this.hot;
    this.hoverAt = t;
    const p = this.at(x, y);
    // Pointed at for a moment by hand, that is the one that is meant.
    if (this.watching && p && p === this.hot && p !== this.pinned && t - this.hotAt > 550) this.pin(p.name);
    if (p !== this.hot) {
      this.hot = p;
      this.hotAt = t;
      this.on.onPoint(p ? { name: p.name, note: p.note } : null);
    }
    return p;
  }
  /** A fine line around the picked part. A glow would hide its colour, and that may be what one wants to change. */
  private trace(p?: Piece): void {
    if (!p || p.outline) return;
    const g = p.meshes[0]!.geometry;
    const edges = (g.userData.edges ??= new EdgesGeometry(g, 32)) as BufferGeometry;
    p.outline = new LineSegments(edges, new LineBasicMaterial({ color: this.flame.clone().lerp(new Color("#ffffff"), 0.25), transparent: true, opacity: 0.85, depthTest: false }));
    p.outline.renderOrder = 5;
    p.body.add(p.outline);
  }
  /** The one that "this" means from now on. */
  pin(name?: string): void {
    const p = name ? this.pieces.find((x) => x.name === name) : undefined;
    if (p === this.pinned) return;
    this.pinned = p;
    this.trace(p);
    this.on.onPick(p ? { name: p.name, note: p.note } : null);
  }
  unhover(): void {
    if (!this.hot) return;
    this.hot = undefined;
    this.on.onPoint(null);
  }

  private grip?: { p: Piece; plane: Plane; from: Vector3; was: Vector3 };
  /** Takes hold of a part. False when there is none there. */
  grab(x: number, y: number): boolean {
    const p = this.hover(x, y, true);
    if (!p) return false;
    const c = p.meshes[0]!.getWorldPosition(new Vector3()).add(p.middle.clone().applyQuaternion(this.turn.quaternion));
    const plane = new Plane().setFromNormalAndCoplanarPoint(this.cam.getWorldDirection(new Vector3()), c);
    const from = this.ray.ray.intersectPlane(plane, new Vector3());
    if (!from) return false;
    this.grip = { p, plane, from, was: p.heldTo.clone() };
    this.touched = this.time;
    return true;
  }
  drag(x: number, y: number): void {
    if (!this.grip) return;
    this.ray.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), this.cam);
    const to = this.ray.ray.intersectPlane(this.grip.plane, new Vector3());
    if (!to) return;
    const move = to.sub(this.grip.from).applyQuaternion(this.turn.quaternion.clone().invert());
    this.grip.p.heldTo.copy(this.grip.was).add(move);
    // Parts of one group stay together.
    const g = this.grip.p.part?.group;
    if (g) for (const p of this.pieces) if (p.part?.group === g && p !== this.grip.p) p.heldTo.copy(this.grip.p.heldTo);
    this.touched = this.time;
  }
  drop(): void {
    this.grip = undefined;
  }

  private readonly undo: (() => void)[] = [];
  private pointer(): void {
    const down = new Map<number, { x: number; y: number }>();
    let part = false;
    let wide = 0;
    /** How far the pointer went. A press without a way is a press on that part. */
    let gone = 0;
    const at = (e: PointerEvent): [number, number] => {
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
      wide = spread();
      gone = down.size > 1 ? 99 : 0;
      this.way.stop();
      // Together it is one thing and turns. Apart, each part can be taken.
      part = down.size === 1 && (this.apartTo > 0.12 || e.altKey) && this.grab(...at(e));
      if (!part) this.hold(true);
      this.canvas.dataset.grab = part ? "part" : "all";
    });
    listen("pointermove", (e) => {
      const was = down.get(e.pointerId);
      if (!was) {
        if (e.pointerType === "mouse") this.canvas.dataset.over = this.hover(...at(e)) ? (this.apartTo > 0.12 ? "part" : "all") : "";
        return;
      }
      const [dx, dy] = [e.clientX - was.x, e.clientY - was.y];
      gone += Math.abs(dx) + Math.abs(dy);
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down.size > 1) {
        const now = spread();
        if (wide && now) this.scale(now / wide);
        wide = now;
      } else if (part) this.drag(...at(e));
      else this.rotate(dx * 0.008, dy * 0.006);
    });
    const up = (e: PointerEvent) => {
      down.delete(e.pointerId);
      wide = spread();
      if (part) this.drop();
      part = false;
      if (!down.size) this.hold(false);
      delete this.canvas.dataset.grab;
    };
    listen("pointerup", (e) => {
      if (gone < 6 && down.size === 1 && e.button === 0) this.pin(this.hover(...at(e), true)?.name);
      up(e);
    });
    listen("pointercancel", up);
    listen("pointerleave", () => this.unhover());
    listen("dblclick", () => this.reset());
    listen("wheel", (e) => (e.preventDefault(), this.scale(Math.exp(-e.deltaY * 0.0011))), { passive: false });
  }

  // ---------------------------------------------------------------- every frame

  private readonly q = new Quaternion();
  private readonly m = new Matrix4();
  private readonly v = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  private frame(now: number): void {
    if (this.gone) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
    if (document.hidden) return void (this.last = now);
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.pace((now - (this.last || now)) / 1000);
    this.last = now;
    this.step(dt);
    this.composer.render(dt);
    this.tags();
  }

  /** A PC that cannot keep up gets fewer things to do, one after the other. */
  private pace(dt: number): void {
    if (!dt || dt > 0.5 || this.time < 1.5) return;
    if (this.watching) {
      // A hand feels every picture that is missing, so the model gives way much sooner here.
      this.slow = this.slow * 0.96 + (dt > 0.023 ? 1 : 0) * 0.04;
      if (this.slow > 0.6 && this.ease < 3) {
        this.ease++;
        this.slow = 0.1;
        this.dress();
        this.resize(this.box.w, this.box.h);
      }
      return;
    }
    this.slow = this.slow * 0.97 + (dt > 0.034 ? 1 : 0) * 0.03;
    if (this.slow > 0.75 && this.quality > 0) {
      this.quality--;
      this.slow = 0.2;
      this.key.shadow.mapSize.setScalar(this.quality ? 1024 : 512);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
      this.dress();
      this.resize(this.box.w, this.box.h);
    }
  }

  private step(dt: number): void {
    this.time += dt;
    const t = (this.s.uTime.value = this.time);
    const idle = this.time - this.touched > 2.5 && !this.grip && !this.way.held;
    if (this.spinning && this.moves && idle) this.way.yawTo += dt * 0.16 * (1 - this.apart * 0.6);
    this.way.step(dt, this.moves);
    this.zoom = smooth(this.zoom, this.zoomTo, this.moves ? 12 : 60, dt);
    if (Math.abs(this.aside.x - this.asideTo.x) + Math.abs(this.aside.y - this.asideTo.y) > 0.0005) {
      for (const k of ["x", "y"] as const) this.aside[k] = smooth(this.aside[k], this.asideTo[k], this.moves ? 18 : 60, dt);
      this.frameIt();
    }
    this.apart = smooth(this.apart, this.apartTo, this.moves ? (this.watching ? 14 : 5) : 60, dt);
    if (this.apartTo !== this.told) this.on.onApart((this.told = this.apartTo));
    this.mix = smooth(this.mix, this.look === "holo" ? 1 : 0, 5, dt);
    this.turn.rotation.set(0, this.way.yaw, 0);
    // The line that draws it runs up, and then out of the way.
    if (this.s.uCut.value < this.height * 1.25) this.s.uCut.value += dt * (this.height * 0.62 + 0.02) * (0.5 + Math.min(1, Math.max(0, this.s.uCut.value) / this.height + 0.25));
    else if (this.s.uCut.value < 1e5) this.s.uCut.value = 1e6;

    for (const p of this.pieces) {
      p.held.lerp(p.heldTo, 1 - Math.exp(-(p === this.grip?.p ? 32 : 14) * dt));
      p.root.position.copy(p.pull).multiplyScalar(this.apart).add(p.held);
      const a = p.part;
      if (a && (a.spin || a.swing) && this.moves) {
        const c = a.pivot ?? a.at;
        const e = new Euler(((a.spin?.[0] ?? 0) * t * TAU) / 60, ((a.spin?.[1] ?? 0) * t * TAU) / 60, ((a.spin?.[2] ?? 0) * t * TAU) / 60);
        this.q.setFromEuler(e);
        if (a.swing) this.q.multiply(new Quaternion().setFromAxisAngle(this.v.set(a.swing.axis === "x" ? 1 : 0, a.swing.axis === "y" ? 1 : 0, a.swing.axis === "z" ? 1 : 0), Math.sin((t * TAU) / a.swing.seconds) * a.swing.degrees * MathUtils.DEG2RAD));
        this.m.makeTranslation(c[0], c[1], c[2]).multiply(new Matrix4().makeRotationFromQuaternion(this.q)).multiply(new Matrix4().makeTranslation(-c[0], -c[1], -c[2]));
        this.m.decompose(p.body.position, p.body.quaternion, p.body.scale);
      }
      const on = p === this.hot || p === this.grip?.p || (p === this.lit && this.time < this.litUntil) || (p.flash ?? 0) > this.time;
      // On the real thing only what has just changed is painted over: a line says enough about the rest, and leaves its colour to be seen.
      const real = this.look === "real";
      const paint = (p.flash ?? 0) > this.time ? 0.8 : p === this.lit && on ? 1 : real ? (p === this.pinned ? 0 : on ? 0.22 : 0) : on ? 1 : p === this.pinned ? 0.45 : 0;
      p.hot = smooth(p.hot, paint, 10, dt);
      if (real && on) this.trace(p);
      if (p.outline) p.outline.visible = real && (on || p === this.pinned);
      if (p.holo) p.holo.uniforms.uHot!.value = p.hot;
      if (p.lines) (p.lines.material as ShaderMaterial).uniforms.uHot!.value = p.hot;
      for (const m of p.real)
        if (m instanceof MeshStandardMaterial) {
          m.userData.own ??= { e: m.emissive.clone(), i: m.emissiveIntensity };
          const own = m.userData.own as { e: Color; i: number };
          if (p.part?.material === "glow") m.emissiveIntensity = own.i * (1 + p.hot * 0.6 + Math.sin(t * 2.2) * 0.05);
          else {
            m.emissive.copy(own.e).lerp(this.flame, p.hot * 0.9);
            m.emissiveIntensity = own.i + p.hot * (0.28 - own.i) * (own.e.r + own.e.g + own.e.b > 0 ? 0 : 1);
          }
        }
    }
    this.projector.visible = this.mix > 0.01;
    this.projector.children.forEach((o) => {
      if (o.userData.turn) o.rotation.z += dt * o.userData.turn;
      if (o.userData.power) ((o as Mesh).material as MeshBasicMaterial).opacity = o.userData.power * this.mix * 0.2;
    });
    ((this.floor.getObjectByName("beam") as Mesh).material as ShaderMaterial).uniforms.uOn!.value = this.mix;
    (this.motes.material as ShaderMaterial).uniforms.uOn!.value = this.mix;
    (this.back.material as ShaderMaterial).uniforms.uHolo!.value = this.mix;
    this.aim(this.way.yaw);
  }

  /** The lower edge belongs to the buttons, and somebody may have moved the whole thing. */
  private frameIt(): void {
    const { w, h } = this.box;
    if (this.foot || this.aside.x || this.aside.y) this.cam.setViewOffset(w, h, -this.aside.x * w, this.foot / 2 - this.aside.y * h, w, h);
    else this.cam.clearViewOffset();
    this.cam.updateProjectionMatrix();
  }

  private aim(yaw: number): void {
    this.turn.rotation.y = yaw;
    // All of it fits, on a wide window and on a narrow one.
    const wide = Math.max(0.6, Math.min(this.cam.aspect, 2));
    const tall = Math.max(this.height * 1.16, (this.size * 1.12) / wide, this.size * 0.62);
    const o = this.open.size;
    const across = Math.abs(Math.cos(yaw)) * o.x + Math.abs(Math.sin(yaw)) * o.z;
    const deep = Math.abs(Math.sin(yaw)) * o.x + Math.abs(Math.cos(yaw)) * o.z;
    const tallOpen = Math.max(o.y * 1.18, (across * 1.14) / wide, tall);
    const k = 1 / (2 * Math.tan((FOV * MathUtils.DEG2RAD) / 2));
    const far = MathUtils.lerp((tall * k) / (1 - this.foot / this.box.h) + this.size * 0.32, (tallOpen * k) / (1 - this.foot / this.box.h) + deep * 0.36, this.apart) / this.zoom;
    const look = this.v.copy(this.open.middle).applyAxisAngle(this.up, yaw).setZ(0);
    look.set(look.x * this.apart, MathUtils.lerp(this.height * 0.5, look.y, this.apart), 0);
    this.cam.position.set(look.x, look.y + Math.sin(this.way.pitch) * far, Math.cos(this.way.pitch) * far);
    // Under the floor there is nothing to see.
    this.cam.position.y = Math.max(this.cam.position.y, this.size * 0.02);
    this.cam.lookAt(look);
    this.cam.rotateZ(this.roll);
    this.cam.updateMatrixWorld();
  }

  private tags(): void {
    if (this.apart < 0.3) return this.on.onTags([]);
    const out: (Tag & { size: number })[] = [];
    for (const p of this.pieces) {
      this.v.copy(p.middle).applyMatrix4(p.root.matrixWorld).project(this.cam);
      if (this.v.z > 1 || Math.abs(this.v.x) > 1 || Math.abs(this.v.y) > 1) continue;
      out.push({ name: p.name, note: p.note, x: ((this.v.x + 1) / 2) * this.box.w, y: ((1 - this.v.y) / 2) * this.box.h, size: p.size * (p.note ? 3 : 1) });
    }
    this.on.onTags(out.sort((a, b) => b.size - a.size).slice(0, this.box.w > 900 ? 14 : 8));
  }

  /** Two views of it, finished and well lit, for whoever built it and cannot see the window. */
  picture(): string | undefined {
    if (!this.pieces.length) return undefined;
    const c = document.createElement("canvas");
    const side = 620;
    c.width = side * 2;
    c.height = side;
    const g = c.getContext("2d")!;
    const keep = { yaw: this.way.yaw, yawTo: this.way.yawTo, pitch: this.way.pitch, zoom: this.zoom, cut: this.s.uCut.value, look: this.look, foot: this.foot, box: { ...this.box }, mix: this.mix, moves: this.moves };
    try {
      this.moves = false;
      this.look = "real";
      this.mix = 0;
      this.dress();
      this.s.uCut.value = 1e6;
      this.zoom = 1;
      this.way.pitch = 0.3;
      this.resize(side, side, 0);
      for (const [i, yaw] of [0.55, 2.5].entries()) {
        this.way.yaw = this.way.yawTo = yaw;
        this.projector.visible = false;
        this.aim(yaw);
        this.scene.updateMatrixWorld(true);
        this.composer.render(0);
        g.drawImage(this.canvas, i * side, 0, side, side);
      }
      return c.toDataURL("image/jpeg", 0.86).split(",")[1];
    } catch {
      return undefined;
    } finally {
      Object.assign(this.way, { yaw: keep.yaw, yawTo: keep.yawTo, pitch: keep.pitch });
      Object.assign(this, { zoom: keep.zoom, look: keep.look, mix: keep.mix, moves: keep.moves });
      this.s.uCut.value = keep.cut;
      this.dress();
      this.resize(keep.box.w, keep.box.h, keep.foot);
    }
  }

  /** For tests and pictures: as if some time had passed. */
  /** What one sees right now, as a picture to keep. */
  shot(): string {
    this.composer.render(0);
    return this.canvas.toDataURL("image/jpeg", 0.92).split(",")[1]!;
  }

  skip(seconds: number): void {
    for (let t = 0; t < seconds; t += 0.04) this.step(0.04);
  }

  close(): void {
    this.gone = true;
    this.token++;
    cancelAnimationFrame(this.raf);
    this.undo.forEach((f) => f());
    this.clear();
    this.composer.dispose();
    this.ao?.dispose();
    this.scene.environment?.dispose();
    this.gl.dispose();
    this.gl.forceContextLoss();
  }
}
