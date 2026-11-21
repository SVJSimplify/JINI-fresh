export type OrbState = "offline" | "idle" | "listening" | "thinking" | "speaking";

export function Orb({ state }: { state: OrbState }) {
  const ticks = Array.from({ length: 60 }, (_, i) => i);
  return (
    <div className={`orb orb-${state}`} role="img" aria-label={`Jini ${state}`}>
      <svg viewBox="-110 -110 220 220">
        <defs>
          <radialGradient id="core" r="50%">
            <stop offset="0%" stopColor="var(--core-a)" stopOpacity="1" />
            <stop offset="60%" stopColor="var(--core-b)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--core-b)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="ring r1">
          <circle r="104" fill="none" stroke="var(--line)" strokeWidth="0.6" />
          {ticks.map((i) => (
            <line key={i} x1="0" y1="-104" x2="0" y2={i % 5 === 0 ? -96 : -100} stroke="var(--line)" strokeWidth="0.6" transform={`rotate(${i * 6})`} />
          ))}
        </g>
        <g className="ring r2">
          <circle r="86" fill="none" stroke="var(--accent)" strokeWidth="1" strokeDasharray="40 14 8 14" />
        </g>
        <g className="ring r3">
          <circle r="70" fill="none" stroke="var(--amber)" strokeWidth="1.2" strokeDasharray="90 30" />
        </g>
        <g className="ring r4">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
            <path key={i} d="M-6 -58 L6 -58 L10 -44 L-10 -44 Z" fill="none" stroke="var(--accent)" strokeWidth="0.9" transform={`rotate(${i * 36})`} />
          ))}
        </g>
        <circle className="glow" r="42" fill="url(#core)" />
        <circle className="inner" r="22" fill="none" stroke="var(--core-a)" strokeWidth="1.5" />
        <circle className="pulse" r="22" fill="none" stroke="var(--core-a)" strokeWidth="0.8" />
      </svg>
    </div>
  );
}
