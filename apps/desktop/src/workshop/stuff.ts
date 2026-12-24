import { AdditiveBlending, Color, DoubleSide, FrontSide, MeshPhysicalMaterial, ShaderMaterial, type IUniform, type MeshPhysicalMaterialParameters } from "three";

/**
 * What things are made of. The grain of wood, the turning marks in metal and the weave of cloth are worked out
 * in the material itself, from where a point lies in the thing. So nothing is stretched, and there are no seams.
 */
export interface Shared {
  /** Everything above this height is not there yet. */
  uCut: IUniform<number>;
  uEdge: IUniform<Color>;
  uTime: IUniform<number>;
}
export const shared = (): Shared => ({ uCut: { value: 1e6 }, uEdge: { value: new Color("#5fe37a") }, uTime: { value: 0 } });

type Kind = { base: MeshPhysicalMaterialParameters; color: string; grain?: string; bump?: number };
/** `grain` changes c (colour), ro (roughness) and hgt (height), from q (the place, in the thing's own size) and turn (around y). */
const KINDS: Record<string, Kind> = {
  metal: { color: "#a4abb3", base: { metalness: 1, roughness: 0.32 }, grain: "float s = fbm(q * 5.0); ro += (s - 0.5) * 0.18; c *= 0.94 + s * 0.12;" },
  brushed: { color: "#a4abb3", base: { metalness: 1, roughness: 0.36 }, grain: "float r = length(q.xz); float s = fineLine(q.y, r, 150.0, 1.0) * 0.5 + fineLine(q.y, r, 60.0, 4.0) * 0.3 + fineLine(q.y, r, 14.0, 9.0) * 0.2; ro += (s - 0.5) * 0.34; c *= 0.86 + s * 0.24; hgt = s * 0.0011;" },
  chrome: { color: "#e6ebf0", base: { metalness: 1, roughness: 0.05 } },
  gold: { color: "#e2ab3f", base: { metalness: 1, roughness: 0.2, clearcoat: 0.25, clearcoatRoughness: 0.2 }, grain: "float s = fbm(q * 7.0); ro += (s - 0.5) * 0.16;" },
  copper: { color: "#c97a4a", base: { metalness: 1, roughness: 0.3 }, grain: "float s = fbm(q * 4.0); ro += (s - 0.4) * 0.28; c = mix(c, c * vec3(0.62, 0.5, 0.52), smoothstep(0.5, 0.85, s) * 0.7);" },
  paint: { color: "#d2493a", base: { metalness: 0.15, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.06 }, grain: "float s = fine(q, 420.0); c *= 0.97 + s * 0.06;" },
  plastic: { color: "#5b6b7a", base: { metalness: 0, roughness: 0.44, clearcoat: 0.18, clearcoatRoughness: 0.4 }, grain: "hgt = fine(q, 240.0) * 0.0005;" },
  rubber: { color: "#26282b", base: { metalness: 0, roughness: 0.88, sheen: 0.4, sheenRoughness: 0.6 }, grain: "float s = fine(q, 170.0); ro -= s * 0.1; hgt = s * 0.0012;" },
  glass: { color: "#bcd9ea", base: { metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.34, ior: 1.5, side: DoubleSide, depthWrite: false } },
  ceramic: { color: "#eceae4", base: { metalness: 0, roughness: 0.34, clearcoat: 0.85, clearcoatRoughness: 0.12 }, grain: "float s = fbm(q * 3.0); c *= 0.95 + s * 0.09;" },
  wood: { color: "#8a5a34", base: { metalness: 0, roughness: 0.56, clearcoat: 0.3, clearcoatRoughness: 0.35 }, grain: "vec3 w = q * vec3(1.0, 9.0, 9.0) + fbm(q * vec3(1.2, 3.0, 3.0)) * 1.8; float rings = 0.5 + 0.5 * sin(length(w.yz) * 7.0 + w.x * 1.5); float fib = noise(q * vec3(6.0, 150.0, 150.0)); c *= mix(0.58, 1.18, rings * 0.7 + fib * 0.3); ro += (0.5 - rings) * 0.16; hgt = (rings * 0.4 + fib * 0.6) * 0.0016;" },
  stone: { color: "#8c8a86", base: { metalness: 0, roughness: 0.88 }, grain: "float s = fbm(q * 5.0); float d = fbm(q * 26.0); float sp = fine(q, 140.0); c *= 0.66 + s * 0.44 + d * 0.22; c = mix(c, c * 0.55, smoothstep(0.74, 0.86, sp) * 0.6); hgt = (s * 2.2 + d) * 0.006;" },
  fabric: { color: "#6b5bd2", base: { metalness: 0, roughness: 0.92, sheen: 1, sheenRoughness: 0.45 }, grain: "vec3 k = q * 170.0; float s = sin(k.x + k.z) * sin(k.y + k.z); c *= 0.86 + s * 0.14; hgt = s * 0.0022;" },
  leather: { color: "#7a4a2c", base: { metalness: 0, roughness: 0.58, clearcoat: 0.15, clearcoatRoughness: 0.5 }, grain: "float s = cells(q * 36.0); c *= 0.78 + s * 0.3; ro += (0.4 - s) * 0.22; hgt = s * 0.0045;" },
  carbon: { color: "#2b2e33", base: { metalness: 0.4, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.05 }, grain: "vec2 k = (abs(nrm.y) > 0.7 ? q.xz : abs(nrm.x) > 0.7 ? q.zy : q.xy) * 13.0; float a = step(0.5, fract((floor(k.x) + floor(k.y) * 2.0) / 4.0)); float th = a > 0.5 ? sin(k.x * 25.0) : sin(k.y * 25.0); float fine = 1.0 - smoothstep(0.15, 0.6, length(fwidth(k))); a = mix(0.5, a, fine); c *= mix(0.6, 1.5, a) * (1.0 + th * 0.07 * fine); ro += mix(0.12, -0.08, a);" },
  leaf: { color: "#4f9a43", base: { metalness: 0, roughness: 0.62, sheen: 0.4, sheenRoughness: 0.4, side: DoubleSide }, grain: "float s = fbm(q * 9.0); c *= 0.7 + s * 0.6; c.r *= 0.9 + s * 0.3; hgt = fine(q, 60.0) * 0.003;" },
  skin: { color: "#d39a78", base: { metalness: 0, roughness: 0.55, sheen: 0.6, sheenRoughness: 0.5 }, grain: "float s = fbm(q * 8.0); c *= 0.94 + s * 0.12; c.r *= 1.0 + (s - 0.5) * 0.08; hgt = fine(q, 190.0) * 0.001;" },
  liquid: { color: "#3f8fd8", base: { metalness: 0, roughness: 0.16, transparent: true, opacity: 0.86 }, grain: "float s = fbm(q * 3.2 + vec3(uTime * 0.16, 0.0, uTime * 0.1)) + fbm(q * 7.0 - vec3(uTime * 0.2, 0.0, 0.0)) * 0.4; hgt = s * 0.075; c *= 0.78 + s * 0.34;" }
};

const NOISE = `
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y), mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p) { return noise(p) * 0.52 + noise(p * 2.03 + 7.1) * 0.29 + noise(p * 4.1 + 3.3) * 0.19; }
float gFine;
/** Noise as fine as the screen can show, and no finer. */
float fine(vec3 q, float f) { return mix(0.5, noise(q * f), 1.0 - smoothstep(0.35, 1.1, f * gFine)); }
float fineLine(float at, float r, float f, float k) { return mix(0.5, noise(vec3(at * f, r * f, k)), 1.0 - smoothstep(0.35, 1.1, f * gFine)); }
float cells(vec3 x) { vec3 i = floor(x), f = fract(x); float d = 1.0; for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) { vec3 g = vec3(a, b, c); vec3 o = vec3(hash(i + g), hash(i + g + 31.0), hash(i + g + 57.0)); d = min(d, length(g + o - f)); } return d; }`;

/** A material for a part. `unit` is how big the whole thing is, so the grain is as fine on a watch as on a ship. */
export function stuff(kind: string, color: string | undefined, unit: number, s: Shared): MeshPhysicalMaterial {
  const k = KINDS[kind] ?? KINDS.plastic!;
  const glow = kind === "glow";
  const tint = new Color(color ?? (glow ? "#ffd9a0" : k.color));
  const m = new MeshPhysicalMaterial({ ...(glow ? { roughness: 0.6, metalness: 0 } : k.base), color: tint });
  if (k.base.sheen) m.sheenColor = tint.clone().lerp(new Color("#ffffff"), 0.35);
  if (glow) {
    m.color.multiplyScalar(0.12);
    m.emissive = tint;
    m.emissiveIntensity = 2.4;
  }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, s, { uUnit: { value: 5 / unit } });
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 own; varying vec3 vAt; varying vec3 vNrm; varying float vHigh;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = own; vNrm = normal; vHigh = (modelMatrix * vec4(position, 1.0)).y;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vAt; varying vec3 vNrm; varying float vHigh; uniform float uCut, uTime, uUnit; uniform vec3 uEdge;${NOISE}\nfloat gRough; float gHeight; float gSeam;`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        gSeam = uCut - vHigh + (noise(vAt * uUnit * 9.0) - 0.5) * 0.12;
        if (gSeam < 0.0) discard;
        { vec3 q = vAt * uUnit; vec3 nrm = normalize(vNrm); vec3 c = diffuseColor.rgb; float ro = 0.0; float hgt = 0.0; gFine = length(fwidth(q));
          ${glow ? "" : (k.grain ?? "")}
          diffuseColor.rgb = c; gRough = ro; gHeight = hgt; }`
      )
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + gRough, 0.03, 1.0);")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        { vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition); float dx = dFdx(gHeight) / uUnit, dy = dFdy(gHeight) / uUnit;
          vec3 r1 = cross(py, normal), r2 = cross(normal, px); float det = dot(px, r1);
          float near = 1.0 - smoothstep(0.012, 0.05, length(px) * uUnit);
          normal = normalize(abs(det) * normal - near * sign(det) * (dx * r1 + dy * r2)); }`
      )
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n" + (glow ? "{ float eye = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0); float s = fbm(vAt * uUnit * 5.0 + vec3(0.0, uTime * 0.08, uTime * 0.05)); totalEmissiveRadiance *= mix(0.42, 1.0, pow(eye, 0.7)) * (0.55 + s * 0.9); totalEmissiveRadiance = mix(totalEmissiveRadiance * totalEmissiveRadiance / max(1e-3, max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b))), totalEmissiveRadiance, 0.25 + 0.45 * eye); }\n" : "") + "totalEmissiveRadiance += uEdge * (exp(-gSeam * 22.0) * 5.0 + exp(-gSeam * 5.0) * 0.5);")
      // One pixel far too bright would light up a square in the glow around it.
      .replace("#include <opaque_fragment>", "outgoingLight = min(outgoingLight, vec3(5.0));\n#include <opaque_fragment>")
      .replace("#include <opaque_fragment>", kind === "glass" ? "float rim = 1.0 - abs(dot(normalize(vViewPosition), normal)); diffuseColor.a = clamp(diffuseColor.a + rim * rim * 0.6, 0.0, 1.0);\n#include <opaque_fragment>" : "#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => `jini-${kind}`;
  return m;
}

/** Light instead of matter. Thin where one looks straight at it, bright along the edges, with lines running through. */
export function holo(color: Color, s: Shared): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: FrontSide,
    uniforms: { ...s, uColor: { value: color }, uHot: { value: 0 } },
    vertexShader: `varying vec3 vN, vV; varying float vHigh;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vHigh = w.y;
        vec4 v = viewMatrix * w; vV = normalize(-v.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * v; }`,
    fragmentShader: `varying vec3 vN, vV; varying float vHigh; uniform vec3 uColor, uEdge; uniform float uTime, uCut, uHot;
      void main() { float seam = uCut - vHigh; if (seam < 0.0) discard;
        vec3 n = vN / max(length(vN), 1e-4); vec3 v = vV / max(length(vV), 1e-4);
        float f = pow(clamp(1.0 - abs(dot(n, v)), 0.0, 1.0), 2.2);
        float line = 0.78 + 0.22 * sin(vHigh * 190.0 - uTime * 3.0); float band = smoothstep(0.93, 1.0, sin(vHigh * 1.1 - uTime * 0.9)) * 0.55;
        float a = (0.05 + f * 0.95 + band * 0.35 + uHot * 0.4) * line;
        gl_FragColor = vec4(mix(uColor, vec3(1.0), f * 0.28 + uHot * 0.3) * a + uColor * exp(-abs(seam) * 14.0) * 1.6, 1.0); }`
  });
}
export const holoLine = (color: Color, s: Shared): ShaderMaterial =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { ...s, uColor: { value: color }, uHot: { value: 0 } },
    vertexShader: "varying float vHigh; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vHigh = w.y; gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z -= 0.0004 * gl_Position.w; }",
    fragmentShader: "varying float vHigh; uniform vec3 uColor; uniform float uCut, uHot; void main() { if (vHigh > uCut) discard; gl_FragColor = vec4(uColor * (0.62 + uHot * 0.9), 1.0); }"
  });
