import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { voice } from "../voice";
import lampUrl from "../assets/brand/jini-mark-dark.svg";
import type { OrbState } from "./Orb";

/**
 * The HUD orb: one glassy shader sphere and one soft halo behind it (two draw calls).
 * Built for integrated graphics: pixel ratio starts low and adapts to frame time,
 * frames are capped, and rendering stops when the window is hidden or the orb is off screen.
 */

const STATE_ID: Record<OrbState, number> = { idle: 0, listening: 1, thinking: 2, speaking: 3, offline: 4 };

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const SPHERE_VS = /* glsl */ `
uniform float uTime; uniform float uLevel; uniform float uState;
varying vec3 vN; varying vec3 vView; varying vec3 vPos;
${NOISE}
void main(){
  // A calm, almost perfect sphere. Voice adds a soft, low-frequency swell, never spikes.
  float speed = uState == 2. ? .9 : .35;
  float amp = (uState == 4. ? .0 : .018) + uLevel * .09 + (uState == 2. ? .012 : 0.);
  float d = snoise(normal * .9 + vec3(uTime * speed)) * amp;
  vec3 p = position + normal * d;
  vPos = position;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vN = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const SPHERE_FS = /* glsl */ `
uniform float uTime; uniform float uState; uniform vec3 uColor; uniform float uLevel;
varying vec3 vN; varying vec3 vView; varying vec3 vPos;
${NOISE}
void main(){
  float ndv = max(dot(vN, vView), 0.);
  float fres = pow(1. - ndv, 3.);
  float on = uState == 4. ? .2 : 1.;
  float speed = uState == 2. ? .5 : .16;
  // Slow inner "smoke": two octaves of noise folded into soft bands.
  float n = snoise(vPos * 1.4 + vec3(0., uTime * speed, uTime * speed * .6));
  n += .5 * snoise(vPos * 2.8 - vec3(uTime * speed * .8));
  float wisps = smoothstep(.15, .9, n * .5 + .5);
  vec3 base = vec3(.018, .022, .02);
  vec3 col = base + uColor * wisps * (.16 + uLevel * .5) * ndv * on;
  col += uColor * fres * (.9 + uLevel * 1.2) * on;
  // Soft highlight from the top left, like light on glass.
  vec3 L = normalize(vec3(-.5, .7, .6));
  float spec = pow(max(dot(reflect(-L, vN), vView), 0.), 40.);
  col += vec3(.9, 1., .9) * spec * .35;
  // Thin neon rim that brightens and thickens with the voice level.
  float rim = smoothstep(.86 - uLevel * .12, .97, 1. - ndv);
  col += uColor * rim * (.55 + uLevel * 2.6) * on;
  gl_FragColor = vec4(col, 1.);
}`;

const HALO_FS = /* glsl */ `
uniform vec3 uColor; uniform float uLevel; uniform float uState; uniform float uTime;
varying vec2 vUv;
void main(){
  float d = length(vUv - .5) * 2.;
  float on = uState == 4. ? .15 : 1.;
  float pulse = .85 + .15 * sin(uTime * (uState == 2. ? 3. : 1.2));
  float a = smoothstep(1., .38, d) * (.22 + uLevel * .35) * pulse * on;
  gl_FragColor = vec4(uColor * a, a);
}`;

const HALO_VS = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function Orb3D({ state }: { state: OrbState }) {
  const host = useRef<HTMLDivElement>(null);
  const st = useRef(state);
  st.current = state;
  const [ok] = useState(hasWebGL);

  useEffect(() => {
    const el = host.current;
    if (!ok || !el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      return;
    }
    let dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
    camera.position.set(0, 0, 6.2);
    const color = new THREE.Color("#39ff14");
    const common = { uTime: { value: 0 }, uLevel: { value: 0 }, uState: { value: 0 }, uColor: { value: color } };

    const sphere = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.82, 28),
      new THREE.ShaderMaterial({ uniforms: common, vertexShader: SPHERE_VS, fragmentShader: SPHERE_FS })
    );
    scene.add(sphere);

    const haloMat = new THREE.ShaderMaterial({ uniforms: common, vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), haloMat);
    halo.position.z = -1.2;
    scene.add(halo);
    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = !!e?.isIntersecting));
    io.observe(el);

    let raf = 0;
    let last = performance.now();
    let t = 0;
    let level = 0;
    let frames = 0;
    let budget = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || !visible) {
        last = now;
        return;
      }
      const s = st.current;
      const minFrame = s === "idle" || s === "offline" ? 1000 / 30 : 1000 / 60;
      const dt = now - last;
      if (dt < minFrame - 1) return;
      last = now;
      t += Math.min(dt, 50) / 1000 * (reduce ? 0.25 : 1);
      level += (voice.sample() * 1.6 - level) * 0.25;
      common.uTime.value = t;
      common.uLevel.value = s === "speaking" || s === "listening" ? level : 0;
      common.uState.value = STATE_ID[s];
      sphere.rotation.y = t * 0.08;
      const k = 1 + Math.sin(t * 1.1) * 0.01 + common.uLevel.value * 0.05;
      sphere.scale.setScalar(k);
      const t0 = performance.now();
      renderer.render(scene, camera);
      // Adaptive quality: lower the pixel ratio if frames are slow, raise it back if there is headroom.
      budget += performance.now() - t0 + Math.max(0, dt - minFrame) * 0.5;
      if (++frames === 45) {
        const avg = budget / frames;
        const next = avg > 14 ? Math.max(0.6, dpr - 0.2) : avg < 5 ? Math.min(Math.min(window.devicePixelRatio || 1, 1.5), dpr + 0.1) : dpr;
        if (Math.abs(next - dpr) > 0.01) {
          dpr = next;
          renderer.setPixelRatio(dpr);
          resize();
        }
        frames = 0;
        budget = 0;
      }
    };
    raf = requestAnimationFrame(loop);

    const lost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
    };
    renderer.domElement.addEventListener("webglcontextlost", lost);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      sphere.geometry.dispose();
      (sphere.material as THREE.Material).dispose();
      halo.geometry.dispose();
      haloMat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [ok]);

  if (!ok)
    return (
      <div className="lamp-fallback" aria-hidden>
        <img src={lampUrl} alt="" />
      </div>
    );
  return <div ref={host} className="orb3d" aria-hidden />;
}
