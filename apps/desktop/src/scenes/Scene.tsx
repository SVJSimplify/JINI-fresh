import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../hooks";
import { useLook } from "../look";
import { ownPicture } from "./own";
import { drawRoad, ROADS } from "./road";

/** What lies behind the first screen: a road, the person's own picture, or nothing. And snow over any of it. */
export function Scene({ dim }: { dim: boolean }) {
  const { scene, snow } = useLook();
  if (scene === "none" && !snow) return null;
  return (
    <div className={`scene${dim ? " scene-dim" : ""}`} aria-hidden>
      {scene === "own" ? <Own /> : scene !== "none" && <Road id={scene} />}
      {snow && <Snow />}
    </div>
  );
}

export function Own() {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const get = () => void ownPicture().then(setUrl, () => undefined);
    get();
    window.addEventListener("own-picture", get);
    return () => window.removeEventListener("own-picture", get);
  }, []);
  return url ? <img key={url.length} src={url} alt="" /> : null;
}

/** Drawn once at this size, and again only when the window has kept a new size for a moment. */
export function Road({ id, small = false }: { id: string; small?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const road = ROADS.find((r) => r.id === id);
    if (!road) return;
    let [timer, was] = [0, ""];
    const draw = () => {
      const px = small ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const [w, h] = [Math.round(c.clientWidth * px), Math.round(c.clientHeight * px)];
      if (w < 8 || h < 8 || was === `${w} ${h}`) return;
      was = `${w} ${h}`;
      const n = document.createElement("canvas");
      [n.width, n.height] = [w, h];
      if (!drawRoad(n, road)) return;
      [c.width, c.height] = [w, h];
      c.getContext("2d")!.drawImage(n, 0, 0);
      c.dataset.drawn = "";
    };
    const ro = new ResizeObserver(() => (window.clearTimeout(timer), (timer = window.setTimeout(draw, was ? 260 : 0))));
    ro.observe(c);
    return () => (ro.disconnect(), window.clearTimeout(timer));
  }, [id, small]);
  return <canvas ref={ref} key={id} />;
}

/** Quiet snow, at thirty pictures a second, and none while nobody can see it. */
export function Snow({ few = false }: { few?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext("2d")!;
    let [w, h, raf, last] = [0, 0, 0, 0];
    const flakes = Array.from({ length: few ? 26 : 150 }, () => ({ x: Math.random(), y: Math.random(), near: Math.random() ** 2.2, own: Math.random() * 7 }));
    const draw = (t: number) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = "#fff";
      for (const f of flakes) {
        const r = 0.6 + f.near * (few ? 1.1 : 2.1);
        g.globalAlpha = 0.28 + f.near * 0.5;
        g.beginPath();
        g.arc(((f.x + Math.sin(t / 2600 + f.own) * 0.012 * (0.4 + f.near)) % 1) * w, f.y * h, r, 0, 7);
        g.fill();
      }
      g.globalAlpha = 1;
    };
    const place = () => {
      const px = Math.min(2, window.devicePixelRatio || 1);
      [w, h] = [c.clientWidth, c.clientHeight];
      [c.width, c.height] = [Math.round(w * px), Math.round(h * px)];
      g.setTransform(px, 0, 0, px, 0, 0);
      draw(last);
    };
    const ro = new ResizeObserver(place);
    ro.observe(c);
    let seen = true;
    const io = new IntersectionObserver(([e]) => (seen = !!e?.isIntersecting));
    io.observe(c);
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (!seen || document.hidden || t - last < 31) return;
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      for (const f of flakes) {
        f.y += dt * (0.022 + f.near * 0.055);
        f.x += dt * 0.006 * (0.3 + f.near);
        if (f.y > 1.02) [f.y, f.x] = [-0.02, Math.random()];
        if (f.x > 1.01) f.x = -0.01;
      }
      draw(t);
    };
    if (!still) raf = requestAnimationFrame(loop);
    return () => (cancelAnimationFrame(raf), ro.disconnect(), io.disconnect());
  }, [still, few]);
  return <canvas ref={ref} className="snow" />;
}
