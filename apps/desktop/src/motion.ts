import { useSyncExternalStore } from "react";

/** Whether things move. Windows' own switch counts until the person chooses here. */
const KEY = "look.motion";
const os = window.matchMedia("(prefers-reduced-motion: reduce)");
const subs = new Set<() => void>();

function chosen(): "on" | "off" | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "on" || v === "off" ? v : null;
  } catch {
    return null;
  }
}
let pick = chosen();
export const moves = (): boolean => (pick ? pick === "on" : !os.matches);
/** Windows has its animations switched off, and nobody chose otherwise here. */
export const stillByWindows = (): boolean => !pick && os.matches;

function tell() {
  document.documentElement.dataset.motion = moves() ? "on" : "off";
  subs.forEach((f) => f());
}
os.addEventListener("change", tell);
window.addEventListener("storage", (e) => e.key === KEY && ((pick = chosen()), tell()));

export function setMotion(on: boolean): void {
  pick = on ? "on" : "off";
  try {
    localStorage.setItem(KEY, pick);
  } catch {
    /* then it lasts until the window closes */
  }
  tell();
}

export const useMoves = (): boolean =>
  useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), moves);

const PRESS = "button, a[href], [role=button], [role=tab], [role=radio], [role=menuitem], [role=option], [role=switch], summary";
/** What was pressed lights up in the lamp's colour and lets go slowly. Nothing runs while nobody presses. */
function light(target: EventTarget | null) {
  const el = target instanceof Element ? target.closest<HTMLElement>(PRESS) : null;
  if (!el || !moves() || el.matches(":disabled, [aria-disabled=true]")) return;
  el.animate(
    [
      { boxShadow: "inset 0 0 0 999px #5fe37a2b, 0 0 0 0 #5fe37a5c" },
      { boxShadow: "inset 0 0 0 999px #5fe37a00, 0 0 0 9px #5fe37a00" }
    ],
    { duration: 720, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
  );
  el.animate([{ scale: "1" }, { scale: "0.975", offset: 0.22 }, { scale: "1" }], { duration: 420, easing: "ease-out" });
}

export function startMotion(): void {
  tell();
  document.addEventListener("pointerdown", (e) => e.button === 0 && light(e.target), { passive: true });
  // Enter and the space bar press too, and a screen reader does it without a pointer.
  document.addEventListener("click", (e) => e.detail === 0 && light(e.target), { passive: true });
}
