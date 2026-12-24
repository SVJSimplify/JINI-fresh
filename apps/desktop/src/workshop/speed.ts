import type { Speed } from "./hands";

/** Which step of the way from the camera to the screen is the slow one, in words. So nobody has to guess whether it is Jini, the camera or the PC. */
export function verdict(s: Speed): { ok: boolean; says: string } {
  const n = (v: number) => Math.round(v);
  if (s.drawn < 25) return { ok: false, says: `Drawing is the slow part here: ${n(s.drawn)} pictures a second. Closing other programs helps, and so does the charger` };
  if (s.camera < 20) return { ok: false, says: `Your camera is the slow part: ${n(s.camera)} pictures a second. More light usually helps` };
  if (s.found < s.camera * 0.65) return { ok: false, says: `Finding hands is the slow part here: ${n(s.finding)} ms for each picture. Closing other programs helps, and so does the charger` };
  if (s.behind > 170) return { ok: false, says: `Your hands arrive ${n(s.behind)} ms late. Another program may be using the camera or the processor` };
  return { ok: true, says: "Running well. The picture stays on this PC" };
}
export const numbers = (s: Speed): string => `Camera ${Math.round(s.camera)}, hands ${Math.round(s.found)}, 3D ${Math.round(s.drawn)} a second. ${Math.round(s.behind)} ms behind you`;
