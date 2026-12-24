import { memo } from "react";

/**
 * Every agent has a face of its own: a small cousin of Echo, always the same for the same name.
 * Drawn here, so no company's logo is used.
 */
const HEADS = ["M9 20a15 14 0 0 1 30 0v3a15 14 0 0 1-30 0z", "M9 17a9 9 0 0 1 9-9h12a9 9 0 0 1 9 9v10a9 9 0 0 1-9 9H18a9 9 0 0 1-9-9z", "M8 22a10 10 0 0 1 10-10h12a10 10 0 0 1 0 20H18A10 10 0 0 1 8 22z", "M24 6 39 16v13L24 38 9 29V16z"];
const TOPS = ["M24 7c-3-3-1-6 1-7 0 3 3 4 2 7z", "M24 8V2M21.5 2h5", "M14 9 11 3M34 9l3-6", "M18 7c2-4 10-4 12 0"];
const EYES = [
  <g key="a"><rect x="17" y="18" width="3.6" height="8" rx="1.6" /><rect x="27.4" y="18" width="3.6" height="8" rx="1.6" /></g>,
  <g key="b"><circle cx="18.8" cy="22" r="2.7" /><circle cx="29.2" cy="22" r="2.7" /></g>,
  <g key="c" fill="none" strokeWidth="2.4" strokeLinecap="round"><path d="M16 23.5c1-3 4.5-3 5.5 0M26.5 23.5c1-3 4.5-3 5.5 0" /></g>,
  <g key="d"><rect x="15.5" y="20" width="17" height="4.4" rx="2.2" /></g>
];
/** Those people know are kept far apart in colour. The rest take what their name gives. */
const HUE: Record<string, number> = { jini: 148, "claude code": 35, codex: 165, hermes: 95, opencode: 300, "gemini cli": 255, "github copilot": 330, cursor: 215, goose: 130 };

function seed(s: string): number {
  let h = [...s.toLowerCase()].reduce((x, c) => Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  // Stirred once more, or short names would all look like brothers.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export const Face = memo(function Face({ name, size = 44, busy, off }: { name: string; size?: number; busy?: boolean; off?: boolean }) {
  const n = seed(name);
  return (
    <span className={`face${busy ? " face-busy" : ""}${off ? " face-off" : ""}`} style={{ width: size, height: size, "--hue": HUE[name.toLowerCase()] ?? (n >>> 7) % 360 } as React.CSSProperties} aria-hidden>
      <svg viewBox="0 0 48 48" width={size} height={size}>
        <path className="face-top" d={TOPS[(n >>> 3) % 4]} />
        <path className="face-head" d={HEADS[n % 4]} transform="translate(0 2)" />
        <g className="face-eyes" transform="translate(0 2)">{EYES[(n >>> 5) % 4]}</g>
        <path className="face-tail" d="M19 41c4 1 6 2 9 5M24 40c3 1 4 2 6 4" />
      </svg>
    </span>
  );
});
