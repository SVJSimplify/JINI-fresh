import { useSyncExternalStore } from "react";

/** What Jini asked the workshop to show. Kept here, because the screen may not be open yet when it asks. */
export interface Show {
  id: string;
  explode?: number;
  look?: "real" | "holo";
  spin?: boolean;
  part?: string;
  flash?: string[];
}
let last: (Show & { n: number }) | undefined;
let n = 0;
const subs = new Set<() => void>();
export function want(s: Show): void {
  last = { ...s, n: ++n };
  subs.forEach((f) => f());
}
export const done = (): void => void (last = undefined);
export const useWanted = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => last
  );

// Small pictures for the shelf. Only a convenience, so they live in this window.
const key = (id: string, at: number) => `thumb.${id}.${at}`;
export function thumb(id: string, at: number): string | undefined {
  try {
    return localStorage.getItem(key(id, at)) ?? undefined;
  } catch {
    return undefined;
  }
}
export async function keepThumb(id: string, at: number, jpeg: string): Promise<void> {
  const i = new Image();
  i.src = `data:image/jpeg;base64,${jpeg}`;
  await i.decode();
  const c = document.createElement("canvas");
  c.width = 264;
  c.height = 198;
  // The first of its two views, without the empty edge.
  const s = i.height;
  c.getContext("2d")!.drawImage(i, s * 0.06, s * 0.17, s * 0.88, s * 0.66, 0, 0, c.width, c.height);
  try {
    const old = Object.keys(localStorage).filter((k) => k.startsWith("thumb."));
    for (const k of old) if (k.startsWith(`thumb.${id}.`) || old.length > 60) localStorage.removeItem(k);
    localStorage.setItem(key(id, at), c.toDataURL("image/webp", 0.8));
  } catch {
    /* then the shelf shows a plain tile */
  }
}
