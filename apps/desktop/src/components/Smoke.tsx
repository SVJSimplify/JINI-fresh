import { useEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "../hooks";

export type SmokeMood = "idle" | "thinking" | "offline";

interface Look {
  speed: number;
  /** How far strands wander sideways. */
  spread: number;
  /** 0 drifts apart, 1 twists into one rope. */
  braid: number;
  ink: number;
}

const LOOK: Record<SmokeMood, Look> = {
  idle: { speed: 0.32, spread: 1.15, braid: 0, ink: 0.62 },
  thinking: { speed: 1.25, spread: 0.42, braid: 1, ink: 1 },
  offline: { speed: 0.08, spread: 0.6, braid: 0, ink: 0.18 }
};

const STRANDS = 46;
const POINTS = 44;
const TAU = Math.PI * 2;

/**
 * The smoke that rises from Jini's lamp, drawn as fine lines. It drifts when Jini is idle, twists
 * into a rope while it works, and sends one bright puff up when a reply lands.
 * Plain 2D canvas at 30 frames a second, so it runs the same on integrated graphics.
 */
export function Smoke({ from, spot, mood, lean = -0.35, puff = 0, className }: { from: RefObject<HTMLElement | null>; spot: [number, number]; mood: SmokeMood; lean?: number; puff?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const still = useReducedMotion();
  const want = useRef(mood);
  want.current = mood;
  const puffAt = useRef(-1);
  const seen = useRef(puff);
  if (seen.current !== puff) {
    seen.current = puff;
    puffAt.current = performance.now();
  }

  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext("2d");
    if (!cv || !g) return;
    let w = 0;
    let h = 0;
    let ox = 0;
    let oy = 0;
    const place = () => {
      const b = cv.getBoundingClientRect();
      const a = from.current?.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = b.width;
      h = b.height;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      ox = a ? a.left - b.left + a.width * spot[0] : w / 2;
      oy = a ? a.top - b.top + a.height * spot[1] : h;
    };
    const look = { ...LOOK[want.current] };
    // In the colours the user picked, which can change while it rises.
    let ink3 = ["57,255,20", "190,255,170", "210,255,196"];
    let asked = -1e9;
    const colours = (now: number): void => {
      if (now - asked < 700) return;
      asked = now;
      const css = getComputedStyle(cv);
      const [a, b] = ["--genie", "--genie2"].map((n) => /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(css.getPropertyValue(n).trim())?.slice(1).map((x) => parseInt(x, 16)));
      if (!a || !b) return;
      const to = (c: number[], k: number): string => c.map((v) => Math.round(v + (255 - v) * k)).join();
      ink3 = [a.join(), to(b, 0.12), to(b, 0.45)];
    };
    let t = 40;
    const draw = (now: number) => {
      g.clearRect(0, 0, w, h);
      colours(now);
      if (w < 2 || oy < 2) return;
      const grey = want.current === "offline";
      const p = puffAt.current < 0 ? 2 : (now - puffAt.current) / 1100;
      const rise = Math.min(oy, h);
      for (let layer = 0; layer < 2; layer++) {
        const ink = g.createLinearGradient(0, oy, 0, oy - rise);
        const c = grey ? "150,160,152" : ink3[layer]!;
        const a = look.ink * (layer ? 0.7 : 0.42);
        ink.addColorStop(0, `rgba(${c},0)`);
        ink.addColorStop(0.06, `rgba(${c},${a})`);
        ink.addColorStop(0.45, `rgba(${c},${a * 0.5})`);
        ink.addColorStop(0.7, `rgba(${c},${a * 0.14})`);
        ink.addColorStop(0.86, `rgba(${c},${a * 0.03})`);
        ink.addColorStop(1, `rgba(${c},0)`);
        if (p < 1) {
          const at = 0.05 + p * 0.85;
          ink.addColorStop(at, `rgba(${ink3[2]},${0.75 * (1 - p)})`);
          ink.addColorStop(Math.min(1, at + 0.1), `rgba(${c},${a * 0.4 * (1 - at)})`);
        }
        g.strokeStyle = ink;
        g.lineWidth = layer ? 1.1 : 0.8;
        g.beginPath();
        for (let i = layer ? 0 : 1; i < STRANDS; i += layer ? 7 : 1) {
          const own = i * 2.399;
          const turn = (i / STRANDS) * TAU;
          for (let k = 0; k <= POINTS; k++) {
            const s = k / POINTS;
            const open = 0.02 + Math.pow(s, 1.5);
            const drift = Math.sin(s * 4.2 - t * 0.9 + own) * 0.5 + Math.sin(s * 9.1 - t * 1.6 + own * 1.7) * 0.22 + Math.sin(s * 2.1 - t * 0.5) * 0.45;
            const rope = Math.sin(s * 11 - t * 2.1 + turn) * (0.32 + 0.16 * Math.sin(s * 5 - t));
            const x = ox + (drift * (1 - look.braid) + rope * look.braid) * open * look.spread * rise * 0.52 + lean * Math.pow(s, 1.7) * rise;
            const y = oy - s * rise;
            if (k) g.lineTo(x, y);
            else g.moveTo(x, y);
          }
        }
        g.stroke();
      }
    };

    place();
    if (still) {
      draw(performance.now());
      const ro = new ResizeObserver(() => (place(), draw(performance.now())));
      ro.observe(cv);
      return () => ro.disconnect();
    }
    let raf = 0;
    let last = 0;
    let seenNow = true;
    const io = new IntersectionObserver(([e]) => (seenNow = !!e?.isIntersecting));
    io.observe(cv);
    const ro = new ResizeObserver(place);
    ro.observe(cv);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!seenNow || document.hidden || now - last < 31) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const goal = LOOK[want.current];
      const ease = 1 - Math.exp(-dt * 2.6);
      for (const k of ["speed", "spread", "braid", "ink"] as const) look[k] += (goal[k] - look[k]) * ease;
      t += dt * look.speed * 2.4;
      draw(now);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, [from, lean, still, spot[0], spot[1]]);

  return <canvas ref={ref} className={`smoke ${className ?? ""}`} aria-hidden />;
}
