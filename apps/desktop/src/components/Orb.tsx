import { useEffect, useMemo, useRef } from "react";
import { voice } from "../voice";

export type OrbState = "offline" | "idle" | "listening" | "thinking" | "speaking";

const N = 96;
const R = 98;

const DEG: { a: number; t: string }[] = [
  { a: 0, t: "000" },
  { a: 90, t: "090" },
  { a: 180, t: "180" },
  { a: 270, t: "270" }
];

function wavePath(amp: (i: number) => number): string {
  let d = "";
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 - Math.PI / 2;
    const r = R + amp(i);
    d += `${i === 0 ? "M" : "L"}${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
  }
  return `${d}Z`;
}

export function Orb({ state }: { state: OrbState }) {
  const wave = useRef<SVGPathElement>(null);
  const glow = useRef<SVGPathElement>(null);
  const st = useRef(state);
  st.current = state;

  const ticks = useMemo(() => Array.from({ length: 120 }, (_, i) => i), []);
  const blades = useMemo(() => Array.from({ length: 10 }, (_, i) => i), []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      const s = st.current;
      let f: (i: number) => number;
      if (s === "offline") f = () => 0;
      else if (s === "listening") {
        const lvl = voice.sample();
        const bins = voice.bins;
        const half = N / 2;
        const usable = Math.max(1, Math.floor(bins.length * 0.7));
        f = (i) => {
          const k = i < half ? i : N - 1 - i;
          const v = bins[Math.floor((k / half) * usable)] / 255;
          return 1.5 + v * 20 + lvl * 6;
        };
      } else if (s === "speaking") {
        const env = Math.abs(Math.sin(t * 7.3) * Math.sin(t * 3.1)) * 0.8 + 0.2;
        f = (i) => 2 + env * 15 * (0.55 + 0.45 * Math.sin(i * 0.7 + t * 9));
      } else if (s === "thinking") f = (i) => 1.5 + 6 * Math.max(0, Math.sin(i * 0.2 - t * 5));
      else f = (i) => 1.4 + 0.9 * Math.sin(t * 0.9 + i * 0.3);
      const d = wavePath(reduce && s !== "offline" ? () => 1.5 : f);
      wave.current?.setAttribute("d", d);
      glow.current?.setAttribute("d", d);
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [state]);

  return (
    <div className={`orb orb-${state}`} role="img" aria-label={`Jini reactor, ${state}`}>
      <svg viewBox="-172 -172 344 344">
        <defs>
          <radialGradient id="core" r="50%">
            <stop offset="0%" stopColor="var(--core-a)" stopOpacity="1" />
            <stop offset="55%" stopColor="var(--core-b)" stopOpacity="0.5" />
            <stop offset="100%" stopColor="var(--core-b)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="ring r1">
          <circle r="160" fill="none" stroke="var(--cyan-dim)" strokeWidth="0.7" />
          {ticks.map((i) => (
            <line key={i} x1="0" y1="-160" x2="0" y2={i % 10 === 0 ? -148 : i % 5 === 0 ? -152 : -156} stroke="var(--cyan-dim)" strokeWidth={i % 10 === 0 ? 1.1 : 0.6} transform={`rotate(${i * 3})`} />
          ))}
        </g>
        <g className="gauge-lbl" aria-hidden>
          {DEG.map((d) => (
            <text key={d.t} className="mono" x="0" y="-166" textAnchor="middle" transform={`rotate(${d.a})`} fontSize="7" fill="var(--cyan-dim)">
              {d.t}
            </text>
          ))}
        </g>
        <g className="ring r2">
          <circle r="140" fill="none" stroke="var(--cyan)" strokeWidth="2.2" pathLength="360" strokeDasharray="24 6" opacity="0.85" />
        </g>
        <g className="ring r3">
          <circle r="128" fill="none" stroke="var(--cyan)" strokeWidth="0.8" pathLength="360" strokeDasharray="1 4" opacity="0.7" />
          <circle r="128" fill="none" stroke="var(--amber)" strokeWidth="2" pathLength="360" strokeDasharray="70 290" />
        </g>
        <path ref={glow} className="wave-glow" fill="none" stroke="var(--cyan)" strokeWidth="5" opacity="0.18" />
        <path ref={wave} className="wave" fill="color-mix(in srgb, var(--accent) 5%, transparent)" stroke="var(--cyan)" strokeWidth="1.2" strokeLinejoin="round" />
        <g className="ring r4">
          <circle r="80" fill="none" stroke="var(--cyan-dim)" strokeWidth="1" pathLength="360" strokeDasharray="2 6" />
          {blades.map((i) => (
            <path key={i} d="M-7 -70 L7 -70 L11 -56 L-11 -56 Z" fill="none" stroke="var(--cyan)" strokeWidth="0.9" transform={`rotate(${i * 36})`} />
          ))}
        </g>
        <g className="ring r5">
          <path d="M0 -48 L41.6 24 L-41.6 24 Z" fill="none" stroke="var(--cyan-dim)" strokeWidth="0.8" />
          <path d="M0 48 L41.6 -24 L-41.6 -24 Z" fill="none" stroke="var(--cyan-dim)" strokeWidth="0.8" />
        </g>
        <circle className="glow" r="40" fill="url(#core)" />
        <circle className="inner" r="20" fill="none" stroke="var(--core-a)" strokeWidth="1.6" />
        <circle className="pulse" r="20" fill="none" stroke="var(--core-a)" strokeWidth="0.8" />
      </svg>
    </div>
  );
}
