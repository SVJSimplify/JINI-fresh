import { LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderTarget, type WebGLRenderer } from "three";

/**
 * Looks through a heat camera, night-vision goggles or an old screen. How brightness becomes heat, the colours of it and the
 * answer of the tube are taken from God's Eye View by Bilawal Sidhu (src/styles/thermal.js, surveillance.js and retro.js,
 * commit 77cdafc; MIT, Copyright (c) 2026 Bilawal Sidhu), in one pass instead of three, so that any PC keeps up.
 */
export type LensId = "thermal" | "night" | "crt";
const HOW: Record<LensId, number> = { thermal: 0, night: 1, crt: 2 };

export class Lens {
  private readonly to = new WebGLRenderTarget(4, 4, { samples: 4, minFilter: LinearFilter, magFilter: LinearFilter });
  private readonly scene = new Scene();
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: { uMap: { value: this.to.texture }, uSize: { value: new Vector2(4, 4) }, uNow: { value: 0 }, uHow: { value: 0 } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `uniform sampler2D uMap; uniform vec2 uSize; uniform float uNow, uHow; varying vec2 vUv;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 iron(float t){ float s = clamp(t, 0., 1.) * 6.;
  vec3 a = vec3(0.), b = vec3(.13, 0., .3), c = vec3(.49, 0., .45), d = vec3(.86, .1, .18), e = vec3(1., .55, 0.), f = vec3(1., .91, .32);
  return s < 1. ? mix(a, b, s) : s < 2. ? mix(b, c, s - 1.) : s < 3. ? mix(c, d, s - 2.) : s < 4. ? mix(d, e, s - 3.) : s < 5. ? mix(e, f, s - 4.) : mix(f, vec3(1.), s - 5.); }
void main(){
  vec2 px = 1. / uSize; vec2 uv = vUv; vec2 m = (uv - .5) * vec2(uSize.x / uSize.y, 1.); float r = length(m); float step_ = mod(floor(uNow * 12.), 251.);
  if (uHow > 1.5) { vec2 q = uv * 2. - 1.; q *= 1. + dot(q.yx, q.yx) * .028; uv = q * .5 + .5; if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) { gl_FragColor = vec4(0., 0., 0., 1.); return; } }
  vec3 here = texture2D(uMap, uv).rgb; vec3 soft = here;
  for (int i = 0; i < 6; i++) { float a = float(i) * 1.0472; soft += texture2D(uMap, uv + vec2(cos(a), sin(a)) * px * 3.2).rgb; }
  soft /= 7.; float grain = hash(floor(gl_FragCoord.xy) + step_ * vec2(29., 61.)) - .5;
  if (uHow < .5) {
    float heat = dot(mix(here, soft, .35), vec3(.36, .5, .14)); heat = clamp(pow(heat * 1.5, .8), 0., 1.);
    float glow = max(0., dot(soft, vec3(.33)) - .5);
    vec3 c = iron(clamp(heat + glow * .35, 0., 1.)); c += grain * .04; c *= 1. - .22 * smoothstep(.5, 1.05, r);
    gl_FragColor = vec4(c, 1.);
  } else if (uHow < 1.5) {
    float l = dot(here, vec3(.42, .45, .13)); float s = dot(soft, vec3(.42, .45, .13));
    float a = pow(1. - exp(-2.7 * l), 1.2) + (l - s) * .7 + max(0., s - .35) * .5; a += grain * (.05 + .09 * (1. - a)); a *= 1. - .08 * mod(floor(gl_FragCoord.y), 2.);
    vec3 c = mix(vec3(.01, .035, .015), mix(vec3(.24, 1., .3), vec3(.86, 1., .84), smoothstep(.72, 1.2, a)), clamp(a, 0., 1.));
    gl_FragColor = vec4(c * (1. - .75 * smoothstep(.56, .92, r)), 1.);
  } else {
    float l = dot(mix(here, soft, .5), vec3(.3, .59, .11)); float line = .78 + .22 * sin(gl_FragCoord.y * 2.1); float roll = 1. + .05 * smoothstep(.0, .02, fract(uv.y + uNow * .09) - .97);
    vec3 c = vec3(.2, 1., .45) * pow(l * 1.5, .85) * line * roll + vec3(.0, .035, .015); gl_FragColor = vec4((c + grain * .035) * (1. - .5 * smoothstep(.55, 1.1, r)), 1.);
  }
}`
  }));
  constructor() {
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }
  /** Draws what `scene` draws, seen through it. */
  through(gl: WebGLRenderer, how: LensId, now: number, draw: () => void): void {
    const size = gl.getDrawingBufferSize(new Vector2());
    if (this.to.width !== size.x || this.to.height !== size.y) this.to.setSize(size.x, size.y);
    const u = this.quad.material.uniforms;
    (u.uSize!.value as Vector2).copy(size);
    [u.uNow!.value, u.uHow!.value] = [now, HOW[how]];
    gl.setRenderTarget(this.to);
    draw();
    gl.setRenderTarget(null);
    gl.render(this.scene, this.cam);
  }
  close(): void {
    this.to.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
