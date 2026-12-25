import { useEffect, useRef, useState, type RefObject } from "react";
import { motion } from "motion/react";
import { Pause, Play } from "lucide-react";
import { client } from "../api";
import { ease } from "../components/Page";
import { t } from "../look";
import { LEVELS, type Level } from "./levels";
import { worldAt, type History } from "./past";
import type { GlobeStage } from "./stage";
import { HAD } from "./useGlobe";

const DAY = 86400_000;
/** The last day over the time to talk. It goes through what the core has noted by itself, so nothing is fetched on the way. */
export function Replay({ stage, time, layers, level }: { stage: RefObject<GlobeStage | undefined>; time: { at?: number; speed: number; n: number }; layers: string[]; level: Level }) {
  const [had, setHad] = useState<History>();
  const [speed, setSpeed] = useState(time.speed);
  const [at, setAt] = useState(time.at ?? Date.now());
  const run = useRef({ at, drawn: 0 });
  const on = layers.filter((l) => HAD.has(l));
  const [to] = useState(() => Date.now());

  useEffect(() => {
    if (time.at !== undefined) setAt((run.current.at = time.at));
    setSpeed(time.speed);
  }, [time.n]);
  useEffect(() => {
    let live = true;
    void client.call<History>("globe.history", { most: LEVELS[level].most }, 45_000).then((h) => live && setHad(h), () => undefined);
    return () => void (live = false);
  }, [on.join()]);

  const draw = (x: number) => {
    const w = had && worldAt(had, x);
    stage.current?.at(x, Object.fromEntries(on.map((l) => [l, l === "quakes" ? (w?.quakes ?? []) : (w?.tracks[l] ?? [])])));
  };
  useEffect(() => draw(run.current.at), [had, on.join()]);
  useEffect(() => () => stage.current?.at(undefined), []);
  useEffect(() => {
    if (!speed) return;
    let last = performance.now();
    let shown = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      const next = Math.min(to, run.current.at + (now - last) * speed);
      last = now;
      if (document.hidden) return;
      run.current.at = next;
      draw(next);
      // The words need not change as often as the picture.
      if (now - shown > 120 || next === to) (shown = now), setAt(next);
      if (next === to) setSpeed(0), void client.call("globe.do", { what: "now" }).catch(() => undefined);
    }, level === "low" ? 125 : 60);
    return () => window.clearInterval(id);
  }, [speed, had, on.join(), level]);

  const ago = Math.max(0, to - at) / 60_000;
  const long = ago < 1 ? "now" : ago < 60 ? `${Math.round(ago)} min ago` : `${Math.floor(ago / 60)} h ${Math.round(ago % 60)} min ago`;
  return (
    <motion.section className="globe-replay" aria-label="Another time" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: t(0.4), ease }}>
      <button className="mini" onClick={() => setSpeed(speed ? 0 : time.speed || 1440)} aria-label={speed ? "Stop time" : "Let time run"}>{speed ? <Pause size={16} /> : <Play size={16} />}</button>
      <output>{new Date(at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}<small>{long}</small></output>
      <input type="range" min={to - DAY} max={to} step={60_000} value={at} aria-label="Time" aria-valuetext={long} onChange={(e) => (setSpeed(0), setAt((run.current.at = Number(e.target.value))), draw(run.current.at))} />
      <button className="shop-btn" onClick={() => void client.call("globe.do", { what: "now" }).catch(() => undefined)}>Now</button>
    </motion.section>
  );
}
