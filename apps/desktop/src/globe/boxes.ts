import type { Mark } from "./stage";

/**
 * Frames around what is in view, with what it is called, how high and how fast. How they look follows the detection
 * overlay of God's Eye View by Bilawal Sidhu (src/data/detectionDraw.js, commit 77cdafc; MIT, Copyright (c) 2026 Bilawal Sidhu).
 */
export interface Box {
  x: number;
  y: number;
  half: number;
  name: string;
  /** Fainter, behind the name. */
  more: string;
  colour: string;
  /** Something that stands still gets two corners and not four. */
  still: boolean;
  loud: boolean;
}
const INK: Record<string, string> = { flights: "#7fe3ff", military: "#ffb454", ships: "#8fb7ff", satellites: "#d7c5ff", quakes: "#ff9a76", storms: "#ff7a7a", fires: "#ff7043", volcanoes: "#ff9a76", launches: "#ffd25e", cameras: "#a6f0b4", people: "#ffd25e", mine: "#ffd25e" };
const MOVES = new Set(["flights", "military", "ships", "satellites"]);

/** A needle has its own name, and a temperature is a figure already. */
export const framed = (layer: string): boolean => !["pin", "land", "weather", "air", "rain"].includes(layer);

/** What stands behind the name: a flight level and knots for a plane, knots for a ship, the height for a satellite. */
export function figures(m: Mark): string {
  const kt = m.fast && m.fast > 1 ? `${Math.round(m.fast / 1.852)} kt` : "";
  if (m.layer === "satellites") return m.up ? `${Math.round(m.up)} km` : "";
  if (m.layer === "flights" || m.layer === "military") return [m.up && m.up > 0.05 ? `FL${String(Math.round((m.up * 3280.84) / 100)).padStart(3, "0")}` : "", kt].filter(Boolean).join(" ");
  return kt;
}
/** The boxes for what is on the screen: what moves first, the ones closest to the middle first, and no more than `most`. */
export function frames(all: { m: Mark; x: number; y: number; loud: boolean }[], most: number, w: number, h: number): Box[] {
  const far = (p: { m: Mark; x: number; y: number; loud: boolean }) => (p.loud ? -1 : Math.hypot(p.x - w / 2, p.y - h / 2) + (MOVES.has(p.m.layer) ? 0 : 1e4));
  return all
    .filter((p) => framed(p.m.layer))
    .sort((a, b) => far(a) - far(b))
    .slice(0, most)
    .map(({ m, x, y, loud }) => ({ x, y, loud, half: loud ? 15 : MOVES.has(m.layer) ? 11 : 9, name: (m.label ?? m.name).slice(0, 26), more: figures(m), colour: INK[m.layer] ?? "#d8dcd6", still: !MOVES.has(m.layer) }));
}
/** The corners of one box, 30 percent of its side and between 3 and 7 pixels long. */
export function corners(g: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void }, b: Pick<Box, "x" | "y" | "half" | "still">): void {
  const [x0, y0, x1, y1] = [Math.round(b.x - b.half) + 0.5, Math.round(b.y - b.half) + 0.5, Math.round(b.x + b.half) + 0.5, Math.round(b.y + b.half) + 0.5];
  const s = Math.max(3, Math.min(7, Math.round(b.half * 0.3)));
  const at = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (g.moveTo(ax, ay), g.lineTo(bx, by), g.lineTo(cx, cy));
  at(x0, y0 + s, x0, y0, x0 + s, y0);
  at(x1, y1 - s, x1, y1, x1 - s, y1);
  if (b.still) return;
  at(x1 - s, y0, x1, y0, x1, y0 + s);
  at(x0 + s, y1, x0, y1, x0, y1 - s);
}
