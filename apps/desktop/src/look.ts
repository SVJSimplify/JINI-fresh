import { useSyncExternalStore } from "react";
import { client } from "./api";
import type { Extra } from "./workshop/gestures";

/** How Jini looks for this person. The core keeps it (look.ts there); here it is turned into the few colours the whole window is painted with. */
export interface Look {
  accent: string;
  accent2: string | null;
  ground: string[];
  angle: number;
  font: "book" | "plain" | "type";
  size: number;
  round: number;
  pace: number;
  blur: boolean;
  ring: "dial" | "halo" | "swarm" | "none";
  home: "hud" | "box";
  panels: ("clock" | "next" | "work" | "pc")[];
  hello: string;
  side: string[];
  buttons: { id: string; label: string; say: string }[];
  talk: "short" | "normal" | "full";
  manner: string;
  persona: "dry" | "warm" | "plain";
  gestures: Extra[];
  globe: "auto" | "low" | "medium" | "high";
  /** How the globe looks. */
  earth: "real" | "holo" | "thermal" | "night" | "crt";
  /** A road by its id (scenes/road.ts), "own" for a picture of their own, or "none". */
  scene: string;
  snow: boolean;
}

export const PLAIN: Look = { accent: "#ffb95c", accent2: "#ff7d5e", ground: ["#170b2e", "#2e1249", "#5a2142"], angle: 125, font: "book", size: 1, round: 1, pace: 1, blur: true, ring: "dial", home: "hud", panels: ["clock", "next", "work", "pc"], hello: "", side: ["agents", "globe", "workshop", "terminal", "memory", "reach"], buttons: [], talk: "normal", manner: "", persona: "dry", gestures: [], globe: "auto", earth: "real", scene: "none", snow: false };

export const STYLES: { id: string; name: string; look: Pick<Look, "accent" | "accent2" | "ground"> & { angle?: number } }[] = [
  { id: "dusk", name: "Dusk", look: { accent: "#ffb95c", accent2: "#ff7d5e", ground: ["#170b2e", "#2e1249", "#5a2142"], angle: 125 } },
  { id: "lamp", name: "Lamp", look: { accent: "#5fe37a", accent2: null, ground: ["#1a1a19"] } },
  { id: "aurora", name: "Aurora", look: { accent: "#5ff0c0", accent2: "#8f8bff", ground: ["#0d1b24", "#14142e", "#1c1033"], angle: 150 } },
  { id: "ember", name: "Ember", look: { accent: "#ff9b54", accent2: "#ff5d73", ground: ["#1d1210", "#2a1418"], angle: 170 } },
  { id: "ocean", name: "Ocean", look: { accent: "#5cc8ff", accent2: "#5ff0d0", ground: ["#0b1826", "#0c2430"], angle: 165 } },
  { id: "orchid", name: "Orchid", look: { accent: "#e48bff", accent2: "#ff8fc0", ground: ["#1a1022", "#24102a"], angle: 155 } },
  { id: "gold", name: "Gold", look: { accent: "#f0c75e", accent2: "#ff9d5c", ground: ["#17150f", "#221b10"], angle: 160 } },
  { id: "mono", name: "Mono", look: { accent: "#e8e6df", accent2: null, ground: ["#131313"] } },
  { id: "paper", name: "Paper", look: { accent: "#1f8f45", accent2: null, ground: ["#f6f4ee"] } }
];

// ------------------------------------------------------------------ colours

type Rgb = [number, number, number];
const rgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const hex = (c: Rgb) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
export const blend = (a: string, b: string, t: number): string => {
  const [x, y] = [rgb(a), rgb(b)];
  return hex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
};
const shine = (h: string): number => {
  const [r, g, b] = rgb(h).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string): number => {
  const [x, y] = [shine(a), shine(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** Moves a colour towards another until it can be told apart from what is behind it. */
const until = (c: string, to: string, ok: (c: string) => boolean): string => {
  for (let t = 0; t < 1; t += 0.04) {
    const n = blend(c, to, t);
    if (ok(n)) return n;
  }
  return to;
};

/** Everything the window is painted with. Whatever is picked, words stay easy to read. */
export function paint(l: Look) {
  const light = shine(l.ground[0]!) > 0.32;
  const ink = light ? "#1c1c1a" : "#f3f2ed";
  const far = light ? "#ffffff" : "#000000";
  const ground = l.ground.map((g) => until(g, far, (c) => contrast(c, ink) >= 10.5));
  const worst = (c: string) => Math.min(...ground.map((g) => contrast(c, g)));
  const flame = until(l.accent, ink, (c) => worst(c) >= 3);
  const flame2 = l.accent2 ? until(l.accent2, ink, (c) => worst(c) >= 3) : flame;
  const text = until(l.accent, ink, (c) => worst(c) >= 6);
  const dark = blend(l.accent, "#000000", 0.93);
  const on = Math.min(contrast(dark, flame), contrast(dark, flame2)) >= Math.min(contrast("#ffffff", flame), contrast("#ffffff", flame2)) ? dark : "#ffffff";
  const own = l.accent === "#5fe37a" && !l.accent2;
  return {
    light,
    vars: {
      "--ground": ground[0]!,
      "--paint": ground.length > 1 ? `linear-gradient(${l.angle}deg, ${ground.join(", ")})` : `linear-gradient(${ground[0]}, ${ground[0]})`,
      "--ink": ink,
      "--flame": flame,
      "--flame2": flame2,
      "--lamp": l.accent2 ? `linear-gradient(110deg, ${flame}, ${flame2})` : flame,
      "--on-flame": on,
      "--flame-text": text,
      "--red-text": light ? "#b03a20" : "#ff9a86",
      "--amber-text": light ? "#865700" : "#f0cb7a",
      "--green-text": light ? "#17764a" : "#7ddcab",
      // Messages in the corner are always light on dark.
      "--note": light ? "#2b2b28" : blend(ground[0]!, ink, 0.129),
      "--veil": light ? "#e9e6dc99" : `${blend(ground[0]!, "#000000", 0.45)}8c`,
      // The genie as it was drawn, until somebody picks another colour.
      "--genie": own ? "#39ff14" : flame,
      "--genie2": own ? "#b8ff9c" : flame2 === flame ? blend(flame, "#ffffff", 0.5) : flame2,
      "--round": String(l.round),
      "--pace": String(l.pace),
      "--size": String(l.size),
      "--mist": l.blur ? "blur(9px) saturate(0.8)" : "none",
      "--serif": { book: '"Source Serif 4 Variable", Georgia, serif', plain: '"Instrument Sans Variable", "Segoe UI", system-ui, sans-serif', type: '"JetBrains Mono", Consolas, monospace' }[l.font]
    } as Record<string, string>
  };
}

// ------------------------------------------------------------------- state

const KEY = "look";
let look: Look = (() => {
  try {
    return { ...PLAIN, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Look>) };
  } catch {
    return PLAIN;
  }
})();
let light = false;
const subs = new Set<() => void>();

function put(next: Look): void {
  look = next;
  const p = paint(next);
  light = p.light;
  for (const [k, v] of Object.entries(p.vars)) document.documentElement.style.setProperty(k, v);
  document.documentElement.style.colorScheme = light ? "light" : "dark";
  // The bar over other windows has no ground of its own.
  if (window.location.hash !== "#live") document.documentElement.style.background = p.vars["--ground"]!;
  try {
    // Only so the window opens in the right colours. The core has the real one.
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* then it is painted a moment later */
  }
  subs.forEach((f) => f());
}
put(look);

const on = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useLook = (): Look => useSyncExternalStore(on, () => look);
export const useLight = (): boolean => useSyncExternalStore(on, () => light);
export const now = (): Look => look;
/** How long something should take at the speed the person likes, in seconds. */
export const t = (seconds: number): number => seconds / look.pace;

/** Being tried out right now, so an answer from the core does not jump in between. */
let trying = 0;
const same = (a: Look, b: Look) => JSON.stringify(a) === JSON.stringify(b);
const take = () =>
  void client.call<Look>("look.get").then(
    (l) => !trying && !same({ ...PLAIN, ...l }, look) && put({ ...PLAIN, ...l }),
    () => undefined
  );
client.onStatus((s) => s === "connected" && take());
client.onEvent((e) => {
  if (e.type === "look.changed" || (e.type === "changed" && (e.topics as string[] | undefined)?.includes("settings"))) take();
});

let timer = 0;
/** Shown at once, and kept a moment after the last change, so a slider does not write a hundred times. */
export function change(patch: Partial<Look>): void {
  trying++;
  put({ ...look, ...patch });
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    void client
      .call<Look>("look.set", { patch: look })
      .catch(() => undefined)
      .finally(() => (trying = 0));
  }, 350);
}

/** A whole new style opens from where it was pressed, like light from a lamp. */
export function restyle(patch: Partial<Look>, at?: { x: number; y: number }, moves = true): void {
  const doc = document as Document & { startViewTransition?: (f: () => void) => { ready: Promise<void> } };
  if (!moves || !at || !doc.startViewTransition) return change(patch);
  const r = Math.hypot(Math.max(at.x, window.innerWidth - at.x), Math.max(at.y, window.innerHeight - at.y));
  doc
    .startViewTransition(() => change(patch))
    .ready.then(() =>
      document.documentElement.animate({ clipPath: [`circle(0px at ${at.x}px ${at.y}px)`, `circle(${r}px at ${at.x}px ${at.y}px)`] }, { duration: 900 / look.pace, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" })
    )
    .catch(() => undefined);
}

/** A style as a line of text, to keep or to give to somebody. Buttons and wishes about talking are private and stay out. */
export const asText = (l: Look): string => `jini:${btoa(JSON.stringify({ accent: l.accent, accent2: l.accent2, ground: l.ground, angle: l.angle, font: l.font, round: l.round, ring: l.ring }))}`;
export function fromText(s: string): Partial<Look> | undefined {
  try {
    const x = JSON.parse(atob(s.trim().replace(/^jini:/, ""))) as Partial<Look>;
    const good = (h: unknown) => typeof h === "string" && /^#[0-9a-f]{6}$/i.test(h);
    if (!good(x.accent) || !Array.isArray(x.ground) || !x.ground.length || x.ground.length > 3 || !x.ground.every(good)) return undefined;
    const { accent, accent2, ground, angle, font, round, ring } = x;
    return { accent: accent!, ground, accent2: good(accent2) ? accent2! : null, ...(typeof angle === "number" ? { angle: Math.max(0, Math.min(360, angle)) } : {}), ...(["book", "plain", "type"].includes(String(font)) ? { font } : {}), ...(typeof round === "number" ? { round: Math.max(0, Math.min(2, round)) } : {}), ...(["dial", "halo", "swarm", "none"].includes(String(ring)) ? { ring } : {}) };
  } catch {
    return undefined;
  }
}
