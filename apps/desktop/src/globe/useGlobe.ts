import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { client } from "../api";
import { plain, useCoreEvent, useOnline, useReducedMotion } from "../hooks";
import { blend, paint, useLight, useLook } from "../look";
import { LEVELS, type Level } from "./levels";
import type { Area, GlobeStage, Layer, Mark, View } from "./stage";

export interface StreetPhoto {
  id: string;
  from: string;
  lat: number;
  lon: number;
  way?: number;
  round: boolean;
  taken?: number;
  by?: string;
  licence: string;
  link: string;
}
export interface Street {
  name: string;
  at: { lat: number; lon: number };
  photo?: StreetPhoto;
  /** Google's own page for the same spot. */
  google: string;
}
export interface Stop {
  name: string;
  lat: number;
  lon: number;
  text: string;
  link?: string;
}
interface State {
  tour?: { name: string; stops: Stop[]; at: number; held: boolean };
  time?: { at?: number; speed: number; n: number };
  layers: string[];
  places: { name: string; lat: number; lon: number }[];
  pins: Mark[];
  areas: Area[];
  way?: { path: [number, number][]; car: boolean };
  focus?: View;
  follow?: string;
  street?: Street;
  /** Cameras side by side. */
  wall?: Mark[];
  boxes?: boolean;
  line?: [number, number][];
  sky?: { name: string; lat: number; lon: number };
  n: number;
  at: number;
}
export interface Known {
  state: State;
  home?: { name: string; lat: number; lon: number };
  layers: { id: string; label: string; keep: number }[];
  ships: string;
  /** The end of the key for Windy's webcams, when there is one. */
  windy?: string;
  /** The end of the key for adsb.lol, when there is one. */
  flight?: string;
  towns: { name: string; lat: number; lon: number }[];
}
/** How a layer is doing: how many there are, or why there are none. */
export interface Doing {
  n?: number;
  note?: string;
  from?: string;
  wrong?: string;
  loading?: boolean;
}
/** Only these look at where the view is. */
const LOCAL = new Set(["flights", "ships", "cameras"]);
/** These come from the last day while one looks at another time (Replay.tsx). */
export const HAD = new Set(["flights", "military", "ships", "quakes"]);
/** What the globe of the window can be, to be driven by hand and by words. */
const guess = (): Level => {
  const kept = localStorage.getItem("globe.level");
  if (kept === "low" || kept === "medium" || kept === "high") return kept;
  const [cores, memory] = [navigator.hardwareConcurrency || 4, (navigator as { deviceMemory?: number }).deviceMemory ?? 4];
  return cores <= 4 && memory <= 4 ? "low" : cores >= 12 && memory >= 8 ? "high" : "medium";
};
const FROM = { rough: () => import("world-atlas/countries-110m.json"), fine: () => import("world-atlas/countries-50m.json") };
const maps: Partial<Record<keyof typeof FROM, Promise<import("./earth").Earth>>> = {};
/** The coasts, in two grades. The finer one comes only when one is close enough to see the difference. */
const world = (how: keyof typeof FROM) =>
  (maps[how] ??= Promise.all([import("./earth"), FROM[how]()]).then(([{ Earth }, w]) => new Earth((w as { default: unknown }).default)));

const bytes = (b: string | null) => (b ? Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) : null);

export function useGlobe(canvas: RefObject<HTMLCanvasElement | null>, over: RefObject<HTMLCanvasElement | null>, { small = false, onPoint, onFlip, onSave }: { small?: boolean; onPoint?(m?: Mark): void; onFlip?(way: 1 | -1): void; onSave?(): void } = {}) {
  const online = useOnline();
  const look = useLook();
  const light = useLight();
  const still = useReducedMotion();
  const flame = useMemo(() => (light ? blend(paint(look).vars["--flame"]!, "#ffffff", 0.42) : paint(look).vars["--flame"]!), [look, light]);
  const stage = useRef<GlobeStage>(undefined);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const [known, setKnown] = useState<Known>();
  const [state, setState] = useState<State>();
  const [doing, setDoing] = useState<Record<string, Doing>>({});
  const [level, setLevel] = useState<Level>(() => (small ? "low" : guess()));
  const [rest, setRest] = useState<View>();
  const calls = useRef({ onPoint, onFlip, onSave, swap: () => undefined as void });
  calls.current = { ...calls.current, onPoint, onFlip, onSave };
  const pointed = useRef<Mark>(undefined);

  /** Tells the core what is on the screen, so that "this" means something. */
  const tell = useCallback(() => {
    if (small) return;
    const s = stage.current;
    void client.call("globe.point", { on: true, at: pointed.current, middle: s && !s.isInside ? s.middle : undefined }).catch(() => undefined);
  }, [small]);

  useEffect(() => {
    let live = true;
    void Promise.all([import("./stage"), world("rough")])
      .then(([{ GlobeStage }, earth]) => {
        if (!live) return;
        const s = new GlobeStage(canvas.current!, over.current!, {
          onPoint: (m) => {
            pointed.current = m;
            calls.current.onPoint?.(m);
            tell();
          },
          onRest: (v) => {
            setRest(v);
            tell();
            const how = s.wants();
            if (how) void world(how).then((fine) => live && s.dress(earth, fine, how)).catch(() => undefined);
          },
          tile: async (z, x, y) => {
            return bytes(await client.call<string | null>("globe.tile", { z, x, y }, 20_000));
          },
          photo: async (z, x, y) => bytes(await client.call<string | null>("globe.photoTile", { z, x, y }, 20_000)),
          cloud: async (z, x, y) => bytes(await client.call<string | null>("globe.cloudTile", { z, x, y }, 25_000)),
          onFlip: (way) => calls.current.onFlip?.(way),
          onSave: () => calls.current.onSave?.(),
          onSwap: () => calls.current.swap(),
          onLevel: (l) => {
            setLevel(l);
            if (!small) try { localStorage.setItem("globe.level", l); } catch { /* only a convenience */ }
          }
        });
        s.dress(earth);
        stage.current = s;
        if (import.meta.env.DEV && !small) (window as unknown as { globe: GlobeStage }).globe = s;
        setReady(true);
      })
      .catch(() => live && setBroken(true));
    return () => {
      live = false;
      stage.current?.close();
      stage.current = undefined;
      if (!small) void client.call("globe.point", { on: false }).catch(() => undefined);
    };
  }, []);

  // What it was told last, and from then on what it is told.
  useEffect(() => {
    if (!online) return;
    void client.call<Known>("globe.state").then((k) => (setKnown(k), setState(k.state), stage.current?.towns(k.towns)), () => undefined);
  }, [online, ready]);
  useCoreEvent((e) => {
    if (e.type === "globe.changed") setState(e.state as State);
  });

  useEffect(() => stage.current?.paint({ flame, ground: look.ground[0]!, moves: !still }), [ready, flame, look, still]);
  const chosen = small ? "low" : look.globe === "auto" ? level : look.globe;
  useEffect(() => stage.current?.setLevel(chosen, small || look.globe === "auto"), [ready, chosen, look.globe, small]);

  useEffect(() => void (ready && stage.current?.dressAs(small ? "holo" : look.earth)), [ready, look.earth, small]);

  useEffect(() => void (ready && stage.current?.boxes(!!state?.boxes)), [ready, state?.boxes]);

  // Needles and the way between them.
  const pins = state?.pins;
  useEffect(() => {
    if (ready) stage.current?.put("pins", pins?.length ? { items: pins, from: "" } : undefined);
  }, [ready, pins]);
  const areas = state?.areas;
  useEffect(() => void (ready && stage.current?.areas(areas ?? [])), [ready, areas, flame]);
  const way = state?.way;
  useEffect(() => void (ready && stage.current?.route(way)), [ready, way, flame]);

  // Where to look. Only when it was asked for, so that a switch does not pull the view away.
  const went = useRef<{ at?: number; layers?: string }>({});
  useEffect(() => {
    const s = stage.current;
    if (!ready || !s || !state || !known) return;
    const first = went.current.at === undefined;
    const now = state.layers.join();
    s.stay(state.follow, state.line && state.follow ? { id: state.follow, path: state.line } : undefined);
    if (first || went.current.at !== state.at) {
      const start = state.focus ?? (known.home ? { lat: Math.max(-30, Math.min(38, known.home.lat)), lon: known.home.lon, km: 13200 } : { lat: 18, lon: -new Date().getTimezoneOffset() / 4, km: 13200 });
      if (first) s.go({ ...start, km: 15000 }, true);
      if (state.sky) void s.inside(state.sky);
      else void s.inside().then(() => stage.current === s && (first || state.focus) && s.go(state.focus ?? start));
    } else if (now !== went.current.layers && !state.focus && !state.places.length && state.layers.length && !state.layers.some((l) => LOCAL.has(l)) && s.middle.km < 9000 && !s.isInside) s.go({ km: 11500 });
    went.current = { at: state.at, layers: now };
  }, [ready, state, known]);
  calls.current.swap = () => void client.call("globe.do", state?.sky ? { what: "earth" } : { what: "sky", at: stage.current?.middle }).catch(() => undefined);

  // The layers: each one is fetched while it is on, again when it has gone stale, and let go when it is off.
  const local = state && !state.places.length && rest && state.layers.some((l) => LOCAL.has(l)) ? `${rest.lat.toFixed(1)} ${rest.lon.toFixed(1)} ${Math.round(Math.log2(rest.km) * 2)}` : "";
  const on = state?.layers.join() ?? "";
  const over_ = state?.places.map((p) => p.name).join() ?? "";
  const keeps = known?.layers;
  const past = !!state?.time;
  const touring = !!state?.tour;
  useEffect(() => {
    if (!ready || !touring) return;
    stage.current?.leanOver(0.6);
    return () => stage.current?.leanOver(0);
  }, [ready, touring]);
  useEffect(() => {
    if (!ready || !online || !keeps) return;
    const s = stage.current!;
    const ids = on ? on.split(",") : [];
    for (const id of s.shown()) if (id !== "pins" && !ids.includes(id)) s.put(id);
    setDoing((d) => Object.fromEntries(Object.entries(d).filter(([k]) => ids.includes(k))));
    let live = true;
    const timers = new Set<number>();
    const say = (id: string, p: Doing) => live && setDoing((d) => ({ ...d, [id]: { ...d[id], ...p } }));
    const get = async (id: string) => {
      // Planes are asked for every few seconds on any PC: that is a small answer, and what makes them live.
      const keep = (keeps.find((l) => l.id === id)?.keep ?? 60) * (id === "flights" ? 1 : chosen === "low" ? 2 : chosen === "medium" ? 1.2 : 1);
      if (!document.hidden) {
        say(id, { loading: true });
        try {
          const l = await client.call<Layer>("globe.data", { layer: id, most: LEVELS[chosen].most }, 45_000);
          if (!live) return;
          s.put(id, l);
          say(id, { loading: false, n: l.orbits?.length || l.items.length, note: l.note, from: l.from, wrong: undefined });
        } catch (e) {
          say(id, { loading: false, wrong: plain(e) });
        }
      }
      if (live) timers.add(window.setTimeout(() => void get(id), Math.max(4, Math.min(keep, 3600)) * 1000 + 300));
    };
    for (const id of ids) if (!(past && HAD.has(id))) void get(id);
    return () => {
      live = false;
      timers.forEach((x) => window.clearTimeout(x));
    };
  }, [ready, online, on, over_, past ? "" : local, chosen, keeps, state?.sky?.name, past]);

  return { stage, ready, broken, state, known, doing, flame, light, level: chosen, look, rest };
}
