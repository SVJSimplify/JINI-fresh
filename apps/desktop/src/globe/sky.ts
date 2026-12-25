import { BackSide, BufferAttribute, BufferGeometry, DynamicDrawUsage, LineSegments, Matrix4, Mesh, PerspectiveCamera, Points, Scene, ShaderMaterial, SphereGeometry, Vector3, type WebGLRenderer } from "three";
import { Body, Equator, Observer } from "astronomy-engine";
import { ecfToLookAngles, eciToEcf, gstime, propagate, type SatRec } from "satellite.js";
import type { Name } from "./names";
import data from "./stars.json";

const RAD = Math.PI / 180;
export const toward = (az: number, alt: number): Vector3 => new Vector3(Math.cos(alt * RAD) * Math.sin(az * RAD), Math.sin(alt * RAD), -Math.cos(alt * RAD) * Math.cos(az * RAD));
/** From the fixed frame of the stars to what stands over a place: east, up and south. */
export function overhead(lat: number, lon: number, at: Date): Matrix4 {
  const [t, f] = [gstime(at) + lon * RAD, lat * RAD];
  const [ct, st, cf, sf] = [Math.cos(t), Math.sin(t), Math.cos(f), Math.sin(f)];
  return new Matrix4().set(-st, ct, 0, 0, cf * ct, cf * st, sf, 0, sf * ct, sf * st, -cf, 0, 0, 0, 0, 1);
}
const fixed = (ra: number, dec: number): [number, number, number] => [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];
const WAYS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const WORDS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const PLANETS = [Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn];

export interface Seen {
  id: string;
  name: string;
  info: string;
  at: Vector3;
}

/** The sky from the inside: stars where they are, planets, the moon, and what flies up there. */
export class Sky {
  readonly scene = new Scene();
  readonly cam = new PerspectiveCamera(70, 1, 0.1, 30);
  private readonly stars: Points<BufferGeometry, ShaderMaterial>;
  private readonly lines: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly dome: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly flying: Points<BufferGeometry, ShaderMaterial>;
  private readonly named: { name: string; p: Vector3; weight: number; figure?: boolean }[] = [];
  private bodies: { name: string; p: Vector3; size: number }[] = [];
  private sats: { id: string; name: string; rec: SatRec }[] = [];
  private up: Seen[] = [];
  private here = { lat: 0, lon: 0 };
  private slowAt = 0;
  look = { az: 180, alt: 27, fov: 68 };

  constructor() {
    const s = data as unknown as { stars: number[]; names: Record<string, string>; lines: number[][]; figures: [string, number, number][] };
    const n = s.stars.length / 4;
    const [pos, kind] = [new Float32Array(n * 3), new Float32Array(n * 2)];
    for (let i = 0; i < n; i++) {
      pos.set(fixed(s.stars[i * 4]! / 100, s.stars[i * 4 + 1]! / 100), i * 3);
      kind.set([s.stars[i * 4 + 2]! / 10, s.stars[i * 4 + 3]! / 10], i * 2);
    }
    for (const [i, name] of Object.entries(s.names)) this.named.push({ name, p: new Vector3(...fixed(s.stars[+i * 4]! / 100, s.stars[+i * 4 + 1]! / 100)), weight: 5 - s.stars[+i * 4 + 2]! / 10 });
    for (const [name, ra, dec] of s.figures) this.named.push({ name, p: new Vector3(...fixed(ra / 100, dec / 100)), weight: 1, figure: true });
    const dots = (frag: string) => new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false,
      uniforms: { uPx: { value: 1 }, uFlame: { value: new Vector3(1, 1, 1) } },
      vertexShader: "attribute vec2 kind; uniform float uPx; varying float vWarm; varying float vHow; void main(){ vec4 w = modelMatrix * vec4(position, 0.); gl_Position = projectionMatrix * viewMatrix * vec4(w.xyz * 10., 1.); float b = clamp((5.4 - kind.x) / 6., .08, 1.); gl_PointSize = uPx * (2.2 + b * b * 11.); vWarm = kind.y; vHow = smoothstep(-.02, .05, w.y) * (.45 + .55 * b); }",
      fragmentShader: frag
    });
    this.stars = new Points(new BufferGeometry().setAttribute("position", new BufferAttribute(pos, 3)).setAttribute("kind", new BufferAttribute(kind, 2)), dots("varying float vWarm; varying float vHow; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = smoothstep(1., .1, d); vec3 c = mix(vec3(.74, .84, 1.), vec3(1., .82, .62), clamp(vWarm / 1.6, 0., 1.)); gl_FragColor = vec4(c, a * vHow); }"));
    this.flying = new Points(new BufferGeometry(), dots("uniform vec3 uFlame; varying float vHow; void main(){ vec2 q = abs(gl_PointCoord - .5) * 2.; float a = smoothstep(1., .72, q.x + q.y); gl_FragColor = vec4(mix(uFlame, vec3(1.), .25), a * min(1., vHow * 1.6)); }"));
    const seg: number[] = [];
    for (const l of s.lines) for (let i = 2; i < l.length; i += 2) seg.push(...fixed(l[i - 2]! / 100, l[i - 1]! / 100), ...fixed(l[i]! / 100, l[i + 1]! / 100));
    this.lines = new LineSegments(
      new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(seg), 3)),
      new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { uFlame: { value: new Vector3() } }, vertexShader: "varying float vUp; void main(){ vec4 w = modelMatrix * vec4(position, 0.); vUp = w.y; gl_Position = projectionMatrix * viewMatrix * vec4(w.xyz * 10., 1.); }", fragmentShader: "uniform vec3 uFlame; varying float vUp; void main(){ gl_FragColor = vec4(uFlame, .3 * smoothstep(-.01, .08, vUp)); }" })
    );
    this.dome = new Mesh(
      new SphereGeometry(20, 48, 32),
      new ShaderMaterial({
        side: BackSide, depthTest: false, depthWrite: false,
        uniforms: { uFlame: { value: new Vector3() }, uGround: { value: new Vector3() }, uSun: { value: new Vector3(0, -1, 0) } },
        vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
        fragmentShader: `uniform vec3 uFlame, uGround, uSun; varying vec3 vP;
void main(){ vec3 d = normalize(vP); float up = d.y;
  float day = smoothstep(-.3, .3, uSun.y);
  vec3 c = uGround * .62 + uFlame * (.02 + .05 * day) + uFlame * .2 * exp(-max(up, 0.) * 7.);
  c += uFlame * .22 * pow(max(dot(d, uSun), 0.), 18.);
  float az = atan(d.x, -d.z) / 6.28318530718;
  float g = abs(up);
  if (up < 0.) { c = uGround * .5 + uFlame * .05 * exp(up * 9.); float r = abs(fract(-asin(up) / .1745329 + .5) - .5) / fwidth(asin(up) / .1745329); c += uFlame * .06 * (1. - min(r, 1.)); }
  c += uFlame * .75 * smoothstep(fwidth(up) * 1.6, 0., g);
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor = vec4(c + (n - .5) / 255., 1.); }`
      })
    );
    for (const o of [this.stars, this.lines, this.flying, this.dome]) o.frustumCulled = false;
    [this.dome.renderOrder, this.lines.renderOrder, this.stars.renderOrder, this.flying.renderOrder] = [0, 1, 2, 3];
    this.scene.add(this.dome, this.lines, this.stars, this.flying);
  }

  paint(flame: Vector3, ground: Vector3, px: number): void {
    for (const m of [this.lines, this.dome, this.flying]) (m.material.uniforms.uFlame!.value as Vector3).copy(flame);
    (this.dome.material.uniforms.uGround!.value as Vector3).copy(ground);
    for (const m of [this.stars, this.flying]) m.material.uniforms.uPx!.value = px;
  }
  over(p: { lat: number; lon: number }): void {
    this.here = p;
    this.slowAt = 0;
  }
  fly(sats: { id: string; name: string; rec: SatRec }[]): void {
    this.sats = sats;
  }
  turn(dx: number, dy: number): void {
    this.look.az = (this.look.az + dx + 360) % 360;
    this.look.alt = Math.max(-12, Math.min(89, this.look.alt + dy));
  }
  zoom(k: number): void {
    this.look.fov = Math.max(18, Math.min(100, this.look.fov / k));
  }

  /** Moves everything to where it is at that moment. */
  step(now: number): void {
    const at = new Date(now);
    if (Math.abs(now - this.slowAt) > 5000) {
      this.slowAt = now;
      const m = overhead(this.here.lat, this.here.lon, at);
      for (const o of [this.stars, this.lines]) (o.matrixAutoUpdate = false), o.matrix.copy(m), (o.matrixWorldNeedsUpdate = true);
      const o = new Observer(this.here.lat, this.here.lon, 100);
      const of = (b: Body) => ((e) => new Vector3(...fixed(e.ra * 15, e.dec)).applyMatrix4(m))(Equator(b, at, o, false, true));
      this.bodies = [{ name: "Sun", p: of(Body.Sun), size: 1 }, { name: "Moon", p: of(Body.Moon), size: 0.9 }, ...PLANETS.map((b) => ({ name: String(b), p: of(b), size: 0.6 }))];
      (this.dome.material.uniforms.uSun!.value as Vector3).copy(this.bodies[0]!.p);
    }
    const g = { latitude: this.here.lat * RAD, longitude: this.here.lon * RAD, height: 0.1 };
    const time = gstime(at);
    this.up = [];
    for (const s of this.sats) {
      const p = propagate(s.rec, at);
      if (!p || typeof p.position !== "object") continue;
      const l = ecfToLookAngles(g, eciToEcf(p.position, time));
      if (l.elevation < 0) continue;
      const [az, alt] = [l.azimuth / RAD, l.elevation / RAD];
      this.up.push({ id: s.id, name: s.name, at: toward(az, alt), info: `${s.name}, ${Math.round(l.rangeSat).toLocaleString("en-US")} kilometres away in the ${WORDS[Math.round((((az % 360) + 360) % 360) / 45) % 8]}, ${Math.round(alt)} degrees up.` });
    }
    const all = [...this.up.map((u) => ({ p: u.at, m: u.name === "ISS" || u.name === "Tiangong" ? 0 : 3 })), ...this.bodies.map((b) => ({ p: b.p, m: b.name === "Sun" ? -4 : b.name === "Moon" ? -3 : -0.4 }))];
    const geo = this.flying.geometry;
    if ((geo.getAttribute("position")?.count ?? 0) < all.length) geo.setAttribute("position", new BufferAttribute(new Float32Array((all.length + 40) * 3), 3).setUsage(DynamicDrawUsage)).setAttribute("kind", new BufferAttribute(new Float32Array((all.length + 40) * 2), 2).setUsage(DynamicDrawUsage));
    all.forEach((x, i) => (geo.getAttribute("position").setXYZ(i, x.p.x, x.p.y, x.p.z), geo.getAttribute("kind").setXY(i, x.m, 0)));
    geo.setDrawRange(0, all.length);
    geo.getAttribute("position").needsUpdate = geo.getAttribute("kind").needsUpdate = true;
  }

  render(gl: WebGLRenderer, aspect: number): void {
    this.cam.fov = this.look.fov;
    this.cam.aspect = aspect;
    this.cam.updateProjectionMatrix();
    this.cam.lookAt(toward(this.look.az, this.look.alt));
    this.cam.updateMatrixWorld(true);
    gl.render(this.scene, this.cam);
  }
  private on(p: Vector3, w: number, h: number): { x: number; y: number } | undefined {
    const v = p.clone().multiplyScalar(10).applyMatrix4(this.cam.matrixWorldInverse);
    if (v.z > -0.1) return undefined;
    v.applyMatrix4(this.cam.projectionMatrix);
    return Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 ? { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h } : undefined;
  }
  names(w: number, h: number, hot?: string): Name[] {
    const out: Name[] = [];
    const put = (p: Vector3, n: Omit<Name, "x" | "y">) => {
      const s = this.on(p, w, h);
      if (s) out.push({ ...n, ...s });
    };
    WAYS.forEach((text, i) => put(toward(i * 45, -2.4), { text, weight: 90, tone: i % 2 ? "faint" : "quiet", on: true }));
    for (const b of this.bodies) if (b.p.y > -0.01) put(b.p, { text: b.name, weight: 60, tone: "loud" });
    for (const u of this.up) if (u.id === hot || u.name === "ISS" || u.name === "Tiangong") put(u.at, { text: u.name, weight: u.id === hot ? 99 : 70 });
    const m = this.stars.matrix;
    for (const n of this.named) {
      const p = n.p.clone().applyMatrix4(m);
      if (p.y > 0.03) put(p, { text: n.name, weight: n.weight, tone: n.figure ? "faint" : "quiet", on: n.figure });
    }
    return out;
  }
  /** What stands at a place on the screen. */
  at(x: number, y: number, w: number, h: number): Seen | undefined {
    const m = this.stars.matrix;
    const what: Seen[] = [
      ...this.up,
      ...this.bodies.filter((b) => b.p.y > 0).map((b) => ({ id: `b:${b.name}`, name: b.name, at: b.p, info: `${b.name === "Sun" || b.name === "Moon" ? `The ${b.name.toLowerCase()}` : `${b.name}, a planet`}, ${Math.round(Math.asin(b.p.y) / RAD)} degrees up.` })),
      ...this.named.filter((n) => !n.figure).map((n) => ({ id: `x:${n.name}`, name: n.name, at: n.p.clone().applyMatrix4(m), info: `${n.name}, a star.` })).filter((n) => n.at.y > 0)
    ];
    let best: Seen | undefined;
    let near = 24;
    for (const s of what) {
      const p = this.on(s.at, w, h);
      const d = p ? Math.hypot(p.x - x * w, p.y - y * h) : 99;
      if (d < near) [near, best] = [d, s];
    }
    return best;
  }
  close(): void {
    for (const o of [this.stars, this.lines, this.flying, this.dome]) (o.geometry.dispose(), o.material.dispose());
  }
}
