/**
 * Dark roads for behind the first screen. No photographs: each is worked out by the graphics card from a few dozen
 * numbers, once, at the size of the window, and then stands still. So eight of them weigh less than one picture.
 */
type C = [number, number, number];
export interface Road {
  id: string;
  name: string;
  /** Overhead, at the horizon, the glow where the sun went down, and the mist. */
  top: C;
  low: C;
  glow: C;
  mist: C;
  /** Colour of the lamps. */
  lamp: C;
  /** Where the horizon is, how long the lens, how much the road bends, how thick the mist. */
  view: [number, number, number, number];
  /** Lamps: how bright, how far apart, on one side or both, how high. */
  lamps: [number, number, number, number];
  /** Trees beside the road, hills behind, clouds, stars. */
  land: [number, number, number, number];
  /** Wet, own headlights, others on the road, houses. */
  road: [number, number, number, number];
  /** Yellow or white lines, moon, where the glow is, its height. */
  more: [number, number, number, number];
}
export const ROADS: Road[] = [
  { id: "lastlight", name: "Last light", top: [0.02, 0.035, 0.075], low: [0.16, 0.13, 0.17], glow: [0.95, 0.4, 0.16], mist: [0.1, 0.085, 0.105], lamp: [1, 0.7, 0.4], view: [0.02, 1.35, 0, 0.0025], lamps: [0, 40, 2, 8], land: [0.16, 1, 0.75, 0.35], road: [0.1, 0.35, 0.8, 0], more: [1, 0, 0.12, 0.9] },
  { id: "nightdrive", name: "Night drive", top: [0.006, 0.01, 0.018], low: [0.02, 0.03, 0.045], glow: [0.1, 0.14, 0.2], mist: [0.014, 0.02, 0.028], lamp: [1, 0.75, 0.5], view: [0.04, 1.25, 1.1, 0.006], lamps: [0, 40, 2, 8], land: [1, 0.35, 0.2, 0.8], road: [0.12, 1.25, 0.5, 0], more: [1, 0, 0.3, 0.35] },
  { id: "moonroad", name: "Moon road", top: [0.012, 0.022, 0.045], low: [0.07, 0.1, 0.15], glow: [0.2, 0.28, 0.42], mist: [0.05, 0.07, 0.105], lamp: [0.7, 0.85, 1], view: [-0.02, 1.4, -1.5, 0.0035], lamps: [0, 40, 2, 8], land: [0.55, 0.9, 1, 0.6], road: [0.3, 0.12, 0.25, 0], more: [0, 1, 0.45, 0.6] },
  { id: "fogbank", name: "Fog bank", top: [0.042, 0.05, 0.056], low: [0.135, 0.153, 0.163], glow: [0.13, 0.145, 0.15], mist: [0.14, 0.158, 0.168], lamp: [0.95, 0.9, 0.78], view: [0.03, 1.3, 0.25, 0.019], lamps: [0.85, 30, 1, 7.5], land: [0.8, 0, 0, 0], road: [0.35, 0.3, 0.7, 0], more: [0, 0, 0, 0.3] },
  { id: "amber", name: "Amber lights", top: [0.018, 0.013, 0.012], low: [0.1, 0.06, 0.035], glow: [0.35, 0.17, 0.07], mist: [0.105, 0.062, 0.034], lamp: [1, 0.58, 0.22], view: [0, 1.5, 0.5, 0.008], lamps: [1, 26, 2, 9], land: [0.35, 0.1, 0, 0], road: [0.45, 0.1, 1.5, 0], more: [0, 0, 0, 0.4] },
  { id: "bluehour", name: "Blue hour", top: [0.02, 0.045, 0.1], low: [0.1, 0.17, 0.28], glow: [0.3, 0.38, 0.52], mist: [0.075, 0.125, 0.205], lamp: [1, 0.86, 0.62], view: [0.02, 1.45, -0.6, 0.0055], lamps: [0.75, 30, 1, 8], land: [0.5, 0.7, 0.35, 0.2], road: [0.6, 0, 0.5, 0], more: [0, 0, -0.3, 0.5] },
  { id: "pines", name: "Empty pines", top: [0.018, 0.032, 0.029], low: [0.085, 0.127, 0.115], glow: [0.13, 0.185, 0.165], mist: [0.088, 0.13, 0.118], lamp: [0.8, 1, 0.9], view: [0.05, 1.2, 0.7, 0.011], lamps: [0, 40, 1, 8], land: [1.5, 0.3, 0.2, 0], road: [0.25, 0.4, 0, 0], more: [1, 0, 0.1, 0.4] },
  { id: "lanterns", name: "Lanterns", top: [0.014, 0.013, 0.02], low: [0.075, 0.058, 0.052], glow: [0.24, 0.14, 0.08], mist: [0.075, 0.056, 0.05], lamp: [1, 0.72, 0.38], view: [0.03, 1.15, 0, 0.012], lamps: [0.85, 15, 2, 4.6], land: [0, 0, 0, 0], road: [0.95, 0, 0, 1], more: [2, 0, 0, 0.35] }
];

const VERTEX = "attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }";
const FRAGMENT = `precision highp float;
uniform vec2 uSize; uniform vec3 uTop, uLow, uGlow, uMist, uLamp; uniform vec4 uView, uLamps, uLand, uRoad, uMore;
const float H = 1.45;
float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1., 0.)), f.x), mix(h2(i + vec2(0., 1.)), h2(i + 1.), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 6; i++) { s += a * n2(p); p = p * 2.03 + 17.3; a *= .5; } return s; }
float bend(float z){ return uView.z * z * z * .0022 / (1. + abs(z) * .012); }
vec2 screen(vec3 p){ return vec2(p.x / p.z * uView.y, uView.x + (p.y - H) / p.z * uView.y); }
float mistAt(float z){ return 1. - exp(-z * uView.w); }

vec3 sky(vec2 p, float asp){
  float up = max(0., p.y - uView.x);
  vec3 c = mix(uLow, uTop, 1. - exp(-up * 2.6));
  float side = (p.x / asp - uMore.z);
  c += uGlow * exp(-up * (3.2 / max(.1, uMore.w))) * exp(-side * side * 2.2);
  vec2 q = vec2(p.x, up);
  if (uLand.z > 0.) {
    vec2 k = vec2(q.x * .55, 1.) / (up + .16) * vec2(1., .34);
    float d = smoothstep(.42, .86, fbm(k * 2.3 + 3.)) * smoothstep(0., .16, up) * uLand.z;
    vec3 lit = uLow * .55 + uGlow * .55 * exp(-up * 2.4) * exp(-side * side * 1.6) + uMore.y * vec3(.16, .2, .27) * exp(-length(q - vec2(.42 * asp, .62)) * 1.7);
    c = mix(c, lit, d * .82);
    c *= 1. - .3 * d * smoothstep(.55, .95, fbm(k * 4.1 + 9.));
  }
  if (uLand.w > 0.) {
    vec2 g = p * 58.; vec2 i = floor(g); float r = h2(i); vec2 o = fract(g) - .5 - (vec2(h2(i + 3.), h2(i + 7.)) - .5) * .7;
    c += vec3(.8, .88, 1.) * step(.86, r) * smoothstep(.07 + .06 * h1(r), 0., length(o)) * (.15 + pow(h1(r * 9.), 4.) * .9) * uLand.w * smoothstep(.08, .7, up);
  }
  if (uMore.y > 0.) {
    vec2 m = q - vec2(.42 * asp, .62); float r = length(m);
    c += vec3(.9, .94, 1.) * smoothstep(.052, .049, r) * (.72 + .28 * fbm(m * 42.)) * uMore.y;
    c += vec3(.35, .45, .62) * (exp(-r * 9.) * .5 + exp(-r * 2.6) * .16) * uMore.y;
  }
  return c;
}
/** A row of trees as a black edge: high noise is a tree, the fine part of it its twigs. */
float trees(float x, float y, float seed, float big, float dense){
  float w = big * .42; float i = floor(x / w); float t = 0.;
  for (float k = -1.; k <= 1.; k++) { float r = h2(vec2(i + k, seed)); float c = (i + k + .5 + (r - .5) * .7) * w; float tall = big * (.5 + .75 * h2(vec2(i + k, seed + 5.))); float a = clamp(1. - y / tall, 0., 1.); float wide = w * (.5 + .34 * r) * pow(a, .85) * (.72 + .28 * abs(sin(y / big * 26. + r * 9.))) + .02 * big; wide *= .8 + .4 * n2(vec2(x, y) / big * 22. + seed); t = max(t, step(abs(x - c), wide) * step(y, tall) * step(.5, i + k) * step(1. - dense, n2(vec2((i + k) * .37, seed + 9.)))); }
  return max(t, step(y, big * .17 * smoothstep(0., big * .9, x) * (.25 + 1.3 * fbm(vec2(x / big * 6., seed)))));
}
void main(){
  float asp = uSize.x / uSize.y; vec2 p = (gl_FragCoord.xy / uSize * 2. - 1.) * vec2(asp, 1.);
  float f = uView.y; float under = uView.x - p.y; vec3 c; float dist = 900.;
  vec3 mist = uMist;
  if (under <= 0.0012) {
    c = sky(p, asp);
    // Hills, three deep, the further the paler.
    for (float k = 0.; k < 3.; k++) { float hh = uLand.y * (.235 - k * .068) * (.32 + .95 * fbm(vec2(p.x * (1.05 + k * .8) + k * 9.7 + uMore.x * 3., k + 2.))); float e = p.y - uView.x - hh; vec3 s = mix(mist * 1.05 + uGlow * .05, uTop * .5, .3 + k * .3); c = mix(c, s, smoothstep(.0025, -.0025, e) * step(.001, uLand.y)); }
  } else {
    dist = H * f / under;
    c = mist;
  }
  float z = min(dist, 900.); float X = p.x / f * z - bend(z);
  float half_ = uRoad.w > 0. ? 3.6 : 5.6;
  vec3 spill = vec3(0.);
  // Light that lies on the ground under each lamp, and its long image on a wet road.
  vec3 wet = vec3(0.);
  if (uLamps.x > 0.) for (float i = 0.; i < 16.; i++) for (float s = -1.; s <= 1.; s += 2.) {
    if (uLamps.z < 1.5 && s > 0.) continue;
    float lz = uLamps.y * (i + .55 + (uLamps.z > 1.5 ? 0. : .2)); float lx = s * (half_ + 1.3 - (uRoad.w > 0. ? 0. : 2.6)); float far = exp(-lz * uView.w * 1.15);
    if (dist < 899.) { vec2 d = vec2(X - lx, z - lz); spill += uLamp * uLamps.x * .62 * far / (1. + dot(d, d) / (uLamps.w * uLamps.w * .55)); }
    vec2 r = screen(vec3(lx + bend(lz), -uLamps.w, lz)); float w = (.02 + .5 / lz) * (1. + under * 1.5);
    if (under > 0.) { float n = .55 + .9 * n2(vec2(p.x * 16., p.y * 95.)); wet += uLamp * uLamps.x * far * exp(-abs(p.x - r.x + (n - 1.) * .035) / w) * exp(-abs(p.y - r.y) * 2.1) * n * .5; }
  }
  if (dist < 899.) {
    float g = fbm(vec2(X * 1.7, z * .9)) * .6 + n2(vec2(X * 26., z * 13.)) * .4;
    vec3 earth = mix(uLow, uTop, .55) * (.16 + .34 * g) + .003;
    vec3 tar = mix(uLow, uTop, .45) * (.3 + .3 * g) + .006;
    // Where wheels have worn it smooth.
    tar *= 1. - .16 * exp(-pow((abs(abs(X) - 2.7) - .85) * 3.2, 2.));
    float in_ = smoothstep(half_ + .32, half_ + .05, abs(X) + (g - .5) * .35);
    vec3 base = mix(earth, tar, in_);
    float px = 1.4 * z / (f * uSize.y) ;
    float edge = smoothstep(.075 + px, .055, abs(abs(X) - half_ + .42));
    float mid = uMore.x > .5 ? max(smoothstep(.05 + px, .035, abs(X - .16)), smoothstep(.05 + px, .035, abs(X + .16)) * step(.42, fract(z / 11. + .2))) : smoothstep(.07 + px, .055, abs(X)) * smoothstep(0., .04, fract(z / 11.) - .52);
    if (uRoad.w > 0.) { edge = 0.; mid = 0.; vec2 b = vec2(X * 3.1, z * 2.2); b.x += .5 * mod(floor(b.y), 2.); vec2 e = abs(fract(b) - .5); base *= .66 + .5 * h2(floor(b)) ; base *= 1. - .5 * smoothstep(.4, .5, max(e.x, e.y)) * exp(-z * .07); }
    float worn = .55 + .45 * n2(vec2(X * 9., z * 2.7));
    vec3 paint = mix(vec3(.62, .66, .7), vec3(.86, .56, .14), uMore.x > .5 && uMore.x < 1.5 ? step(abs(X), 1.) : 0.);
    vec3 light = uLow * 1.15 + uGlow * .22 + uMore.y * vec3(.1, .13, .19) + spill;
    float beam = uRoad.y * smoothstep(3.2, 8., z) * exp(-z * .034) * exp(-pow((X - .7) / (2.4 + z * .13), 2.)) * 1.5;
    light += vec3(1., .93, .8) * beam;
    c = base * (1. + 7. * spill + 11. * beam * vec3(1., .95, .85));
    c += paint * light * worn * max(edge * .8, mid) * in_;
    vec3 up = sky(vec2(p.x, 2. * uView.x - p.y + (g - .5) * .08), asp);
    float shine = uRoad.x * (.18 + .82 * smoothstep(.34, .62, fbm(vec2(X * .62, z * .21) + 4.) + uRoad.x * .16)) * in_ * (.35 + .65 * exp(-under * 1.2));
    c = mix(c, up * .8, shine * .5) + wet * shine;
    c = mix(c, mist, mistAt(z));
  }
  // Houses along both sides, and the light in some of their windows.
  if (uRoad.w > 0.) for (float s = -1.; s <= 1.; s += 2.) {
    float wall = 7.; float zz = wall * f / max(.0001, p.x * s); if (p.x * s < 0. || zz > dist && under > 0. && zz * under / f > H) continue;
    float y = H + (p.y - uView.x) / f * zz; float id = floor(zz / 7.5) + s * 40.; float tall = 7.5 + 6. * h1(id); if (y < 0. || y > tall || zz < 2.) continue;
    vec2 w = vec2(fract(zz / 7.5) * 3., y / 3.); vec2 wi = floor(w); vec2 wf = fract(w);
    float pane = step(.27, wf.x) * step(wf.x, .73) * step(.3, wf.y) * step(wf.y, .84) * step(.4, y); float bars = step(.035, abs(wf.x - .5)) * step(.03, abs(wf.y - .57));
    float on = step(.74, h2(wi + id * 3.1)); vec3 brick = mix(uLow, uTop, .4) * (.32 + .22 * n2(vec2(zz * 3., y * 9.)) + .2 * h1(id + 2.));
    float lz = (floor(zz / uLamps.y) + .55) * uLamps.y; vec2 d = vec2(zz - lz, y - uLamps.w); brick += brick * uLamp * uLamps.x * 9. / (1. + dot(d, d) * .28);
    vec3 b = mix(brick, brick * .5 + on * bars * vec3(1., .66, .3) * (.34 + .4 * h2(wi + id)), pane);
    c = mix(b, mist, mistAt(zz)); dist = min(dist, zz);
  }
  // Trees, from far to near, each row in more mist than the next.
  if (uLand.x > 0.) for (float k = 0.; k < 7.; k++) {
    float tz = 250. / pow(1.62, k); float tx = p.x / f * tz - bend(tz); float y = H + (p.y - uView.x) / f * tz;
    for (float s = -1.; s <= 1.; s += 2.) {
      float off = tx * s - (half_ + 5.5 + 3. * h1(k + s)); if (off < -7. || y < -.9 * fbm(vec2(off * .9, k * 3. + s)) * smoothstep(0., 5., off)) continue;
      float t = trees(off, y, k * 7. + s, 7.5 * min(1.25, uLand.x) * (.8 + .4 * h1(k * 3. + s)), min(1., .25 + uLand.x));
      vec3 lit = uTop * .28 + spill * .02 + vec3(1., .93, .8) * uRoad.y * .032 * exp(-tz * .022) * (.35 + .65 * fbm(vec2(off, y) * 2.6)) * exp(-off * .11);
      c = mix(c, mix(lit, mist, mistAt(tz)), t);
    }
  }
  // Posts and lamps, and the halo each one has in the mist.
  if (uLamps.x > 0.) for (float i = 15.; i >= 0.; i--) for (float s = -1.; s <= 1.; s += 2.) {
    if (uLamps.z < 1.5 && s > 0.) continue;
    float lz = uLamps.y * (i + .55 + (uLamps.z > 1.5 ? 0. : .2)); float far = exp(-lz * uView.w * 1.15); float b = bend(lz); float foot = s * (half_ + 1.3); float reach = uRoad.w > 0. ? 0. : 2.6;
    vec2 a = screen(vec3(foot + b, 0., lz)), t = screen(vec3(foot + b, uLamps.w, lz)), l = screen(vec3(foot - s * reach + b, uLamps.w + (reach > 0. ? .45 : .1), lz));
    float thick = max(.09 / lz * f, 1. / uSize.y); vec3 post = mix(uTop * .35, mist, mistAt(lz));
    if (p.y > a.y && p.y < t.y) c = mix(c, post, smoothstep(thick, thick * .5, abs(p.x - a.x)));
    if (reach > 0.) { vec2 d = l - t; float q = clamp(dot(p - t, d) / dot(d, d), 0., 1.); c = mix(c, post, smoothstep(thick * .8, thick * .3, length(p - t - d * q))); }
    float r = length((p - l) * vec2(1., uRoad.w > 0. ? .8 : 1.4)); float size = .16 / lz * f;
    c += uLamp * uLamps.x * far * (1.5 * smoothstep(size * 1.3, size * .5, r) + .42 * exp(-r / (size * 2.6 + .004)) + (.1 + 9. * uView.w) * .55 * exp(-r / (.035 + 1.1 / lz)) + .05 * exp(-r * 3.4));
  }
  // Others on the road: red going, white coming.
  if (uRoad.z > 0.) for (float i = 0.; i < 5.; i++) {
    float go = step(.5, fract(i * .5 + .25)); float cz = 34. + i * i * 17. + 14. * h1(i + uView.z); if (i + 1. > uRoad.z * 3.4) continue; float cx = (go > .5 ? 2.6 : -2.7) + bend(cz); float far = exp(-cz * uView.w);
    for (float s = -1.; s <= 1.; s += 2.) { vec2 l = screen(vec3(cx + s * .72, .78, cz)); vec2 m = screen(vec3(cx + s * .72, -.7, cz)); float r = length(p - l); vec3 k = go > .5 ? vec3(1., .07, .035) : vec3(1., .93, .8); float size = .1 / cz * f;
      c += k * far * (1.4 * smoothstep(size * 1.5, size * .5, r) + .5 * exp(-r / (size * 2.2 + .002)) + .11 * exp(-r * (go > .5 ? 24. : 13.)));
      if (under > 0.) c += k * far * (.1 + uRoad.x * .5) * exp(-abs(p.x - m.x) / (.006 + .16 / cz)) * exp(-abs(p.y - m.y) * 9.); }
  }
  c *= 1. - .26 * dot(p / vec2(asp, 1.), p / vec2(asp, 1.)) * .5;
  c = c * (1. + c * .35) / (1. + c); c = pow(max(c, 0.), vec3(.86));
  c += (h2(gl_FragCoord.xy + .5) - .5) * .011;
  gl_FragColor = vec4(c, 1.);
}`;

/** Draws one onto a canvas of its own size. False without a graphics driver that can. */
export function drawRoad(to: HTMLCanvasElement, r: Road): boolean {
  const c = document.createElement("canvas");
  [c.width, c.height] = [to.width, to.height];
  const gl = c.getContext("webgl", { antialias: false, depth: false, preserveDrawingBuffer: true });
  const g = to.getContext("2d");
  if (!gl || !g) return false;
  const program = gl.createProgram()!;
  for (const [kind, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (import.meta.env?.DEV && !gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(program, 0, "a");
  gl.vertexAttribPointer(gl.getAttribLocation(program, "a"), 2, gl.FLOAT, false, 0, 0);
  const at = (n: string) => gl.getUniformLocation(program, n);
  gl.uniform2f(at("uSize"), c.width, c.height);
  for (const [n, v] of [["uTop", r.top], ["uLow", r.low], ["uGlow", r.glow], ["uMist", r.mist], ["uLamp", r.lamp]] as const) gl.uniform3fv(at(n), v);
  for (const [n, v] of [["uView", r.view], ["uLamps", r.lamps], ["uLand", r.land], ["uRoad", r.road], ["uMore", r.more]] as const) gl.uniform4fv(at(n), v);
  gl.viewport(0, 0, c.width, c.height);
  // In strips, so a slow graphics chip never works on one piece for so long that the window stops.
  gl.enable(gl.SCISSOR_TEST);
  const strip = Math.ceil(c.height / 12);
  for (let y = 0; y < c.height; y += strip) (gl.scissor(0, y, c.width, strip), gl.drawArrays(gl.TRIANGLES, 0, 3), gl.flush());
  g.drawImage(c, 0, 0);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return true;
}
