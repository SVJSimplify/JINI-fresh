import { BufferAttribute, BufferGeometry, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, ShaderMaterial, Texture, type IUniform } from "three";
import { spot } from "./earth";
import { latOf, lonOf, needed, type GetTile } from "./streets";

/**
 * The ground as satellites see it, in pieces, for when one comes closer than the one big picture is good for. Free of
 * clouds, from the European Sentinel-2 satellites (EOX). Ten metres are one point of it, so below that the drawn streets
 * take over.
 */
interface Piece {
  key: string;
  mesh?: Mesh<BufferGeometry, ShaderMaterial>;
  born: number;
  used: number;
  state: "asked" | "here" | "none";
}
export const PICTURES_KM = 4200;
const MOST_Z = 14;

/** The round ground under a piece. Big ones need more corners, or they would cut through the earth. */
function ground(z: number, x: number, y: number): { geo: BufferGeometry; at: [number, number, number] } {
  const n = z < 5 ? 24 : z < 8 ? 12 : 5;
  const at = spot(latOf(y + 0.5, z), lonOf(x + 0.5, z));
  const [p, uv, ix]: [number[], number[], number[]] = [[], [], []];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const q = spot(latOf(y + j / n, z), lonOf(x + i / n, z));
    p.push(q[0] - at[0], q[1] - at[1], q[2] - at[2]);
    uv.push(i / n, 1 - j / n);
    if (i < n && j < n) ((k) => ix.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2))(j * (n + 1) + i);
  }
  const geo = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(p), 3)).setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(ix);
  return { geo, at };
}

export class Imagery {
  readonly group = new Group();
  private readonly all = new Map<string, Piece>();
  private want: string[] = [];
  private readonly waiting: { p: Piece; z: number; x: number; y: number; picture: ImageBitmap }[] = [];
  private busy = 0;
  coarser = 0;
  /** So many pieces are kept in the graphics card. */
  kept = 90;

  constructor(
    private readonly get: GetTile,
    private readonly shared: Record<string, IUniform>,
    private readonly wake: () => void
  ) {
    this.group.renderOrder = 0;
  }
  look(v: { lat: number; lon: number; km: number }, wide: number, tall: number, lean = 0): void {
    const now = performance.now();
    const how = { from: PICTURES_KM, finest: MOST_Z, finer: 0.75 };
    const far = lean > 0.15 ? { lat: Math.min(84, v.lat + (v.km / 111) * lean), lon: v.lon, km: Math.min(PICTURES_KM, v.km * 3.6) } : undefined;
    const list = [...needed(v, wide, tall, this.coarser, 48, how), ...(far ? needed(far, wide, tall, this.coarser + 1, 24, how) : [])].filter((t, i, a) => a.findIndex((o) => o.z === t.z && o.x === t.x && o.y === t.y) === i);
    this.want = list.map((t) => `${t.z}/${t.x}/${t.y}`);
    list.forEach((t, i) => {
      const key = this.want[i]!;
      const old = this.all.get(key);
      if (old) return void (old.used = now);
      if (this.busy >= 8) return;
      const p: Piece = { key, born: 0, used: now, state: "asked" };
      this.all.set(key, p);
      this.busy++;
      void this.get(t.z, t.x, t.y)
        // Turned here and not by the graphics card, which cannot do it with this kind of picture.
        .then(async (b) => (b?.length ? void this.waiting.push({ p, ...t, picture: await createImageBitmap(new Blob([b as BlobPart]), { imageOrientation: "flipY" }) }) : void (p.state = "none")))
        .catch(() => void this.all.delete(key))
        .finally(() => (this.busy--, this.wake()));
    });
    if (this.all.size > this.kept) {
      const set = new Set(this.want);
      for (const p of [...this.all.values()].filter((p) => !set.has(p.key) && p.state !== "asked").sort((a, b) => a.used - b.used).slice(0, this.all.size - this.kept)) this.lose(p);
    }
  }
  /** Two pieces in each picture at most. True while there is more to do. */
  step(): boolean {
    for (let i = 0; i < 2; i++) {
      const w = this.waiting.shift();
      if (w && this.all.get(w.p.key) === w.p) this.make(w);
      else w?.picture.close();
    }
    const now = performance.now();
    const set = new Set(this.want);
    const ready = this.want.every((k) => this.all.has(k) && this.all.get(k)!.state !== "asked");
    let fading = false;
    for (const p of this.all.values()) {
      if (!p.mesh) continue;
      const wanted = set.has(p.key);
      p.mesh.visible = wanted || (!ready && now - p.used < 8000);
      const a = Math.min(1, (now - p.born) / 320);
      p.mesh.material.uniforms.uIn!.value = a;
      fading ||= wanted && a < 1;
    }
    return fading || this.waiting.length > 0;
  }
  private make({ p, z, x, y, picture }: { p: Piece; z: number; x: number; y: number; picture: ImageBitmap }): void {
    const map = new Texture(picture);
    [map.minFilter, map.magFilter, map.anisotropy, map.flipY, map.needsUpdate] = [LinearMipmapLinearFilter, LinearFilter, 4, false, true];
    map.onUpdate = () => picture.close();
    const { geo, at } = ground(z, x, y);
    p.mesh = new Mesh(geo, new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, uniforms: { ...this.shared, uMap: { value: map }, uIn: { value: 0 } },
      vertexShader: "varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = normalize((modelMatrix * vec4(position, 1.)).xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      // Close up it is lit as on the picture: nobody wants to look at a black street because it is night there.
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uSun, uMid; uniform float uIn, uKm, uReach; varying vec2 vUv; varying vec3 vN;
void main(){ vec3 c = texture2D(uMap, vUv).rgb; float day = smoothstep(-.12, .2, dot(vN, uSun)); float close = 1. - smoothstep(500., 3000., uKm);
  c = pow(c, vec3(.92)) * 1.06; c *= mix(.16, 1., max(day, close * .86));
  float a = uIn * (1. - smoothstep(${(PICTURES_KM * 0.6).toFixed(0)}., ${PICTURES_KM}., uKm)) * (1. - smoothstep(uReach * .62, uReach, distance(vN, uMid)));
  gl_FragColor = vec4(c, a); }`
    }));
    p.mesh.position.set(...at);
    p.mesh.renderOrder = 0.2 + z / 100;
    p.born = performance.now();
    p.state = "here";
    this.group.add(p.mesh);
  }
  private lose(p: Piece): void {
    this.all.delete(p.key);
    if (!p.mesh) return;
    this.group.remove(p.mesh);
    (p.mesh.material.uniforms.uMap!.value as Texture).dispose();
    p.mesh.geometry.dispose();
    p.mesh.material.dispose();
  }
  clear(): void {
    for (const p of [...this.all.values()]) this.lose(p);
    this.waiting.splice(0).forEach((w) => w.picture.close());
    this.want = [];
  }
}

/** The clouds of yesterday, as one picture of the whole world in Mercator's map, put together from pieces. */
export async function clouds(get: GetTile, z: number): Promise<HTMLCanvasElement | undefined> {
  const n = 2 ** z;
  const c = document.createElement("canvas");
  c.width = c.height = 256 * n;
  const g = c.getContext("2d")!;
  let got = 0;
  const list = Array.from({ length: n * n }, (_, i) => [i % n, Math.floor(i / n)] as const);
  // Six at a time, so that the core still has a hand free for what is asked for by a person.
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let t = list.shift(); t; t = list.shift()) {
      const b = await get(z, ...t).catch(() => null);
      if (!b?.length) continue;
      const p = await createImageBitmap(new Blob([b as BlobPart])).catch(() => undefined);
      if (p) (g.drawImage(p, t[0] * 256, t[1] * 256, 256, 256), p.close(), got++);
    }
  }));
  return got > n * n * 0.6 ? c : undefined;
}
