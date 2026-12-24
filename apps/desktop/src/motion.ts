import { useSyncExternalStore } from "react";
import { t } from "./look";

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
const SPRING = "linear(0, 0.21 5.6%, 0.62 14%, 0.94 23%, 1.07 31%, 1.09 38%, 1.05 49%, 1.005 65%, 0.995 78%, 1)";
const pressable = (target: EventTarget | null): HTMLElement | null => {
  const el = target instanceof Element ? target.closest<HTMLElement>(PRESS) : null;
  return el && !el.matches(":disabled, [aria-disabled=true]") ? el : null;
};

/** What was pressed dips, pops up and lights up in the person's colour. Nothing runs while nobody presses. */
function light(target: EventTarget | null) {
  const el = pressable(target);
  if (!el || !moves()) return;
  const c = (n: number) => `color-mix(in srgb, var(--flame) ${n}%, transparent)`;
  el.animate([{ boxShadow: `inset 0 0 0 999px ${c(17)}, 0 0 0 0 ${c(36)}` }, { boxShadow: `inset 0 0 0 999px ${c(0)}, 0 0 0 9px ${c(0)}` }], { duration: t(0.72) * 1000, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  // Wide things move less, or the whole row would jump.
  const deep = el.offsetWidth > 260 ? 0.99 : el.offsetWidth > 120 ? 0.965 : 0.9;
  el.animate([{ scale: String(deep) }, { scale: "1" }], { duration: t(0.62) * 1000, easing: SPRING });
  const icon = el.querySelector<SVGElement>("svg.lucide");
  if (icon) stir(icon);
}

// ------------------------------------------------------------------- icons

type Frames = Keyframe[];
interface Act {
  /** Which parts move. Left out, the whole icon does. */
  parts?: string;
  frames: Frames | ((i: number) => Frames);
  ms?: number;
  /** Where it turns or grows from. */
  from?: string;
  /** How much later each part starts, in ms. */
  step?: number;
  easing?: string;
}
const rot = (...d: number[]): Frames => d.map((x) => ({ rotate: `${x}deg` }));
const to = (...p: string[]): Frames => p.map((x) => ({ translate: x }));
const grow = (...n: number[]): Frames => n.map((x) => ({ scale: String(x) }));

/** Each icon moves the way the thing it shows would. Found by the names Lucide gives its icons. */
const ACTS: [RegExp, Act][] = [
  [/settings|cog/, { frames: rot(0, 120), ms: 900 }],
  [/refresh|rotate-ccw/, { frames: rot(0, -360), ms: 850 }],
  [/lucide-(plus|x)\b/, { frames: rot(0, 90), ms: 460, easing: SPRING }],
  [/alarm|bell|clock/, { frames: rot(0, -14, 12, -9, 6, 0), ms: 700 }],
  [/trash/, { parts: "path:nth-child(-n+3)", frames: to("0 0", "0 -2.4px", "0 0"), ms: 520, step: 40 }],
  [/arrow-up|send/, { frames: [{ translate: "0 0", opacity: 1 }, { translate: "0 -70%", opacity: 0, offset: 0.42 }, { translate: "0 70%", opacity: 0, offset: 0.43 }, { translate: "0 0", opacity: 1 }], ms: 620 }],
  [/arrow-down/, { frames: to("0 0", "0 22%", "0 0"), ms: 520 }],
  [/chevron-right/, { frames: to("0 0", "24% 0", "0 0"), ms: 480 }],
  [/chevron-left/, { frames: to("0 0", "-24% 0", "0 0"), ms: 480 }],
  [/chevron-down/, { frames: to("0 0", "0 20%", "0 0"), ms: 480 }],
  [/lucide-search/, { frames: to("0 0", "12% -10%", "-10% -8%", "-6% 8%", "0 0"), ms: 780 }],
  [/pencil/, { frames: [{ rotate: "0deg", translate: "0 0" }, { rotate: "-12deg", translate: "-8% 6%" }, { rotate: "8deg", translate: "8% 2%" }, { rotate: "-6deg", translate: "-4% 4%" }, { rotate: "0deg", translate: "0 0" }], ms: 680 }],
  [/copy/, { parts: "rect", frames: to("0 0", "1.6px 1.6px", "0 0"), ms: 520 }],
  [/heart|brain/, { frames: grow(1, 1.16, 0.97, 1.09, 1), ms: 760 }],
  [/lucide-mic/, { frames: grow(1, 1.14, 1), ms: 520 }],
  [/audio-lines/, { parts: "path", frames: (i) => [{ scale: "1 1" }, { scale: `1 ${i % 2 ? 0.45 : 1.35}` }, { scale: `1 ${i % 2 ? 1.3 : 0.6}` }, { scale: "1 1" }], ms: 760, step: 45, from: "center" }],
  [/lucide-zap/, { frames: [{ opacity: 1, scale: "1" }, { opacity: 0.35, scale: "0.94" }, { opacity: 1, scale: "1.14" }, { opacity: 0.6, scale: "1" }, { opacity: 1, scale: "1" }], ms: 620 }],
  [/smartphone/, { frames: rot(0, -9, 9, -5, 0), ms: 620 }],
  [/lucide-plug/, { frames: to("0 0", "0 -18%", "0 6%", "0 0"), ms: 620 }],
  [/lucide-bot/, { frames: [{ translate: "0 0", rotate: "0deg" }, { translate: "0 -12%", rotate: "-7deg" }, { translate: "0 0", rotate: "6deg" }, { translate: "0 0", rotate: "0deg" }], ms: 720 }],
  [/paperclip/, { frames: rot(0, 20, -12, 6, 0), ms: 760, from: "70% 15%" }],
  [/palette/, { frames: rot(0, -16, 10, 0), ms: 760 }],
  [/dices/, { frames: [{ rotate: "0deg", scale: "1" }, { rotate: "200deg", scale: "0.82" }, { rotate: "360deg", scale: "1" }], ms: 760 }],
  [/keyboard/, { frames: to("0 0", "0 8%", "0 0", "0 8%", "0 0"), ms: 520 }],
  [/ellipsis/, { parts: "circle", frames: to("0 0", "0 -3px", "0 0"), ms: 440, step: 70 }],
  [/sliders/, { parts: "path, line", frames: (i) => to("0 0", i % 2 ? "2px 0" : "-2px 0", "0 0"), ms: 620 }],
  [/folder|file|notebook|scroll/, { frames: [{ rotate: "0deg", translate: "0 0" }, { rotate: "-6deg", translate: "0 -8%" }, { rotate: "0deg", translate: "0 0" }], ms: 560 }],
  [/octagon|circle-stop|square/, { frames: grow(1, 0.82, 1), ms: 420, easing: SPRING }],
  [/panel-left|panel-right/, { frames: to("0 0", "-10% 0", "0 0"), ms: 460 }],
  [/globe|network/, { frames: rot(0, 14, -8, 0), ms: 760 }]
];

/** Icons without a move of their own are drawn once more, line by line. */
function draw(svg: SVGElement) {
  [...svg.children].forEach((el, i) => {
    el.setAttribute("pathLength", "1");
    el.animate([{ strokeDasharray: "0 1", opacity: 0.2 }, { strokeDasharray: "1 0", opacity: 1 }], { duration: t(0.62) * 1000, delay: i * 50, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" });
  });
}

function stir(svg: SVGElement) {
  // Once at a time. A pointer resting on a button does not make it nervous.
  if (!moves() || svg.getAnimations({ subtree: true }).length) return;
  const act = ACTS.find(([re]) => re.test(svg.getAttribute("class") ?? ""))?.[1];
  if (!act) return draw(svg);
  const parts = act.parts ? [...svg.querySelectorAll<SVGElement>(act.parts)] : [svg];
  parts.forEach((el, i) => {
    if (act.parts) el.style.transformBox = "fill-box";
    el.style.transformOrigin = act.from ?? "center";
    el.animate(typeof act.frames === "function" ? act.frames(i) : act.frames, { duration: t((act.ms ?? 600) / 1000) * 1000, delay: i * (act.step ?? 0), easing: act.easing ?? "cubic-bezier(0.4, 0, 0.2, 1)" });
  });
}

let over: Element | null = null;
export function startMotion(): void {
  tell();
  document.addEventListener("pointerdown", (e) => e.button === 0 && light(e.target), { passive: true });
  // Enter and the space bar press too, and a screen reader does it without a pointer.
  document.addEventListener("click", (e) => e.detail === 0 && light(e.target), { passive: true });
  document.addEventListener(
    "pointerover",
    (e) => {
      const el = pressable(e.target);
      if (el === over) return;
      over = el;
      const icon = el?.querySelector<SVGElement>("svg.lucide");
      if (icon && e.pointerType !== "touch") stir(icon);
    },
    { passive: true }
  );
}
