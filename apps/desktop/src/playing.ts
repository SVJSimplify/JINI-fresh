export const clock = (s: number): string => {
  const v = Math.max(0, Math.round(s));
  const [h, m, r] = [Math.floor(v / 3600), Math.floor((v % 3600) / 60), v % 60];
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(r).padStart(2, "0")}`;
};
/** Where a song is at this moment. The core says it only when something changes. */
export const place = (i: { at?: number; as?: number; long?: number; speed?: number; state?: string }, now: number): number => Math.min(i.long ?? 0, Math.max(0, (i.at ?? 0) + (i.state === "playing" ? ((now - (i.as ?? now)) / 1000) * (i.speed ?? 1) : 0)));
