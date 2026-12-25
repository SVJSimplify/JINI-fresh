export type Level = "low" | "medium" | "high";
/** What each level costs: points per centimetre, pictures per second, things of one kind, and how fine the ground is. */
export const LEVELS: Record<Level, { px: number; fps: number; most: number; map: number; round: number }> = {
  low: { px: 0.85, fps: 30, most: 80, map: 1024, round: 64 },
  medium: { px: 1.25, fps: 60, most: 220, map: 2048, round: 128 },
  high: { px: 2, fps: 60, most: 600, map: 4096, round: 192 }
};
