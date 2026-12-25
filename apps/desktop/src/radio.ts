import { useSyncExternalStore } from "react";

/** A radio station from the globe. It plays on when one goes to another screen. */
export interface Station {
  id: string;
  name: string;
  url: string;
  state: "loading" | "playing" | "failed";
}
let now: Station | undefined;
let audio: HTMLAudioElement | undefined;
const subs = new Set<() => void>();
const set = (s?: Station) => ((now = s), subs.forEach((f) => f()));

export function listen(s: { id: string; name: string; url: string }): void {
  quiet();
  const a = (audio = new Audio(s.url));
  set({ ...s, state: "loading" });
  const is = (state: Station["state"]) => () => audio === a && set({ ...s, state });
  a.addEventListener("playing", is("playing"));
  a.addEventListener("waiting", is("loading"));
  a.addEventListener("error", is("failed"));
  void a.play().catch(is("failed"));
  if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: s.name, artist: "Radio" });
}
export function quiet(): void {
  if (audio) (audio.pause(), audio.removeAttribute("src"), audio.load());
  audio = undefined;
  if (now) set();
}
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useRadio = (): Station | undefined => useSyncExternalStore(sub, () => now);
