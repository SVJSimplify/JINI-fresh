import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, PerspectiveCamera, Points, Scene, ShaderMaterial, WebGLRenderer } from "three";
import { loud } from "../voice";

/**
 * The ring around Echo. Every tick and arc is one mesh and all the motes are one cloud of points, so a frame is
 * two draw calls and runs on graphics built into the processor.
 */
export interface OrbMood {
  /** 0 to 1: how hard Jini is working. */
  work: number;
  /** 0 to 1: how much it is listening. */
  listen: number;
  /** 0 to 1: whether anybody is home. */
  alive: number;
}

const TAU = Math.PI * 2;

/** One ring: `n` marks on a circle, each `long` outwards and `wide` along it. */
interface Ring {
  r: number;
  n: number;
  long: number;
  wide: number;
  turn: number;
  ink: number;
  /** How far voices push the marks out. */
  sway: number;
  z: number;
  /** Which marks are left out, so a ring has gaps. */
  gap?: (i: number) => boolean;
}
const RINGS: Ring[] = [
  { r: 1.0, n: 180, long: 0.05, wide: 0.0075, turn: 0.05, ink: 0.85, sway: 1, z: 0 },
  { r: 1.0, n: 36, long: 0.085, wide: 0.011, turn: 0.05, ink: 1, sway: 1, z: 0 },
  { r: 0.86, n: 300, long: 0.012, wide: 0.0185, turn: -0.11, ink: 0.55, sway: 0.15, z: 0.08, gap: (i) => i % 100 > 76 },
  { r: 0.8, n: 300, long: 0.004, wide: 0.0172, turn: 0.2, ink: 0.5, sway: 0.1, z: 0.12, gap: (i) => i % 150 > 40 },
  { r: 1.27, n: 360, long: 0.004, wide: 0.0225, turn: -0.03, ink: 0.4, sway: 0.25, z: -0.1, gap: (i) => i % 120 > 96 },
  { r: 1.32, n: 360, long: 0.02, wide: 0.0235, turn: 0.08, ink: 0.8, sway: 0.25, z: -0.12, gap: (i) => i % 180 > 22 }
];

function marks(): BufferGeometry {
  const pos: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  const idx: number[] = [];
  for (const g of RINGS)
    for (let i = 0; i < g.n; i++) {
      if (g.gap?.(i)) continue;
      const at = (i / g.n) * TAU;
      const v = pos.length / 3;
      for (const [side, out] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) {
        pos.push(0, 0, g.z);
        a.push(at, g.r, (side * g.wide) / 2, out * g.long);
        b.push(g.turn, g.ink, g.sway * out, i / g.n);
      }
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("a", new BufferAttribute(new Float32Array(a), 4));
  geo.setAttribute("b", new BufferAttribute(new Float32Array(b), 4));
  geo.setIndex(idx);
  return geo;
}

const SHARED = `uniform float uTime, uSpin, uIn, uOut, uWork, uListen, uAlive, uIntro;`;

const MARK_V = `${SHARED}
attribute vec4 a; attribute vec4 b;
varying float vInk; varying float vHot;
void main() {
  float at = a.x + uSpin * b.x;
  // Voices run round the ring as waves, the person's one way and Jini's the other.
  float wave = 0.5 + 0.5 * sin(a.x * 9.0 + uTime * 5.0) * sin(a.x * 4.0 - uTime * 3.1);
  float back = 0.5 + 0.5 * sin(a.x * 6.0 - uTime * 6.0);
  float push = b.z * (uIn * wave * 0.42 + uOut * back * 0.34 + uListen * 0.03 * sin(uTime * 2.2 + a.x * 3.0));
  // Drawn once round when it appears.
  float shown = smoothstep(b.w, b.w + 0.12, uIntro * 1.12);
  float breathe = 1.0 + 0.012 * sin(uTime * 1.1) + uOut * 0.05;
  float r = (a.y + a.w * shown + push) * breathe * mix(0.94, 1.0, shown);
  vec2 dir = vec2(cos(at), sin(at));
  vec2 p = dir * r + vec2(-dir.y, dir.x) * a.z;
  // While it works, a light goes round.
  float sweep = fract((at - uTime * 2.6) / 6.2831853);
  vHot = pow(sweep, 9.0) * uWork + push * 1.6;
  vInk = b.y * shown * mix(0.28, 1.0, uAlive);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, position.z * (1.0 + uWork), 1.0);
}`;
const MARK_F = `precision mediump float;
uniform vec3 uFlame, uPale; varying float vInk; varying float vHot;
void main() { float h = clamp(vHot, 0.0, 1.0); gl_FragColor = vec4(mix(uFlame, uPale, h), vInk * (0.42 + 0.58 * h)); }`;

const MOTES = 520;
function motes(): BufferGeometry {
  const seed = new Float32Array(MOTES * 4);
  // The same cloud every time, without a random number in sight.
  for (let i = 0; i < MOTES; i++) seed.set([(i * 0.61803) % 1, (i * 0.7548776) % 1, (i * 0.5698402) % 1, (i * 0.3819) % 1], i * 4);
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(MOTES * 3), 3));
  geo.setAttribute("s", new BufferAttribute(seed, 4));
  return geo;
}
const MOTE_V = `${SHARED}
attribute vec4 s; uniform float uSize; varying float vInk;
void main() {
  float life = fract(s.x + uTime * (0.025 + 0.05 * s.y) * (1.0 + uWork * 1.8));
  float r = mix(0.52, 1.5, life) + 0.05 * sin(uTime + s.z * 40.0) + (uIn + uOut) * 0.14 * s.w;
  // Smoke turns as it rises, and turns faster while Jini works.
  float at = s.z * 6.2831853 + uSpin * (0.3 + 0.35 * s.y) + life * (1.6 + uWork * 2.4);
  vec3 p = vec3(cos(at) * r, sin(at) * r, (s.w - 0.5) * 0.7);
  vInk = sin(life * 3.14159) * (0.2 + 0.7 * s.w * s.w + (uIn + uOut) * 0.4) * uAlive * uIntro;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * (0.5 + s.y) / -mv.z;
}`;
const MOTE_F = `precision mediump float; uniform vec3 uFlame; varying float vInk;
void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uFlame, vInk * smoothstep(0.5, 0.05, d)); }`;

/** Draws into `canvas` until the returned function is called. Throws when there is no WebGL. */
export function startOrb(canvas: HTMLCanvasElement, mood: () => OrbMood, still: boolean): () => void {
  const gl = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  gl.setClearColor(0, 0);
  const cam = new PerspectiveCamera(32, 1, 0.1, 20);
  cam.position.z = 5.35;
  const u = {
    uTime: { value: 20 }, uSpin: { value: 0 }, uIn: { value: 0 }, uOut: { value: 0 }, uWork: { value: 0 }, uListen: { value: 0 }, uAlive: { value: 1 }, uIntro: { value: still ? 1 : 0 },
    uSize: { value: 40 }, uFlame: { value: new Color("#5fe37a") }, uPale: { value: new Color("#e9ffe0") }
  };
  // Colours are given as they should look on the screen.
  u.uFlame.value.setRGB(0x5f / 255, 0xe3 / 255, 0x7a / 255);
  u.uPale.value.setRGB(0xe9 / 255, 1, 0xe0 / 255);
  const look = { uniforms: u, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide, blending: AdditiveBlending };
  const ring = new ShaderMaterial({ ...look, vertexShader: MARK_V, fragmentShader: MARK_F });
  const dust = new ShaderMaterial({ ...look, vertexShader: MOTE_V, fragmentShader: MOTE_F });
  const shapes = [marks(), motes()] as const;
  const group = new Group();
  const all = [new Mesh(shapes[0], ring), new Points(shapes[1], dust)];
  // The shapes are made in the shader, so their real size is not known here.
  for (const o of all) o.frustumCulled = false;
  group.add(...all);
  const scene = new Scene();
  scene.add(group);

  const fit = () => {
    const { width: w, height: h } = canvas.getBoundingClientRect();
    if (w < 2 || h < 2) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    gl.setPixelRatio(dpr);
    gl.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    u.uSize.value = h * dpr * 0.055;
  };
  const eye = { x: 0, y: 0 };
  const onMove = (e: PointerEvent) => {
    eye.x = (e.clientX / window.innerWidth - 0.5) * 2;
    eye.y = (e.clientY / window.innerHeight - 0.5) * 2;
  };

  let raf = 0;
  let last = 0;
  let seen = true;
  const toward = (now: number, goal: number, speed: number, dt: number) => now + (goal - now) * (1 - Math.exp(-dt * speed));
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // Thirty a second look calm and leave the machine to other work. Voices get every frame.
    const busy = loud.in > 0.02 || loud.out > 0.02;
    if (!seen || document.hidden || now - last < (busy ? 15 : 31)) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const m = mood();
    u.uTime.value += dt;
    u.uIn.value = toward(u.uIn.value, Math.min(1, loud.in * 1.35) * m.listen, 14, dt);
    u.uOut.value = toward(u.uOut.value, Math.min(1, loud.out * 1.35), 14, dt);
    u.uWork.value = toward(u.uWork.value, m.work, 2, dt);
    u.uListen.value = toward(u.uListen.value, m.listen, 3, dt);
    u.uAlive.value = toward(u.uAlive.value, m.alive, 2, dt);
    u.uIntro.value = Math.min(1, u.uIntro.value + dt / 1.5);
    u.uSpin.value += dt * (1 + u.uWork.value * 5);
    group.rotation.y = toward(group.rotation.y, eye.x * 0.22, 2.4, dt);
    group.rotation.x = toward(group.rotation.x, eye.y * 0.18, 2.4, dt);
    gl.render(scene, cam);
  };
  fit();
  const once = () => {
    const m = mood();
    u.uAlive.value = m.alive;
    gl.render(scene, cam);
  };
  const ro = new ResizeObserver(() => (fit(), once()));
  ro.observe(canvas);
  const io = new IntersectionObserver(([e]) => (seen = !!e?.isIntersecting));
  io.observe(canvas);
  if (still) once();
  else {
    window.addEventListener("pointermove", onMove, { passive: true });
    raf = requestAnimationFrame(frame);
  }
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("pointermove", onMove);
    ro.disconnect();
    io.disconnect();
    shapes.forEach((s) => s.dispose());
    ring.dispose();
    dust.dispose();
    gl.dispose();
  };
}
