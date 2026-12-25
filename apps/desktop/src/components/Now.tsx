import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppWindow, Bot, ChevronDown, Globe, Music2, Pause, Play, Radio, SkipBack, SkipForward, SquareTerminal, Timer, X, type LucideIcon } from "lucide-react";
import { client } from "../api";
import { useAct, useCoreEvent, useOnline } from "../hooks";
import { t } from "../look";
import { usePlace } from "../nav";
import { quiet, useRadio } from "../radio";
import { ease } from "./Page";

/** One thing that goes on right now, as the core tells it (active.ts there). */
interface Item {
  id: string;
  kind: "media" | "app" | "page" | "timer" | "command" | "browser" | "helper" | "radio";
  title: string;
  sub?: string;
  since?: number;
  can: string[];
  state?: "playing" | "paused";
  art?: string;
  at?: number;
  as?: number;
  long?: number;
  speed?: number;
  due?: number;
}
const ICON: Record<Item["kind"], LucideIcon> = { media: Music2, app: AppWindow, page: Globe, timer: Timer, command: SquareTerminal, browser: Globe, helper: Bot, radio: Radio };
const END: Partial<Record<Item["kind"], string>> = { timer: "Cancel", command: "Stop", helper: "Stop", radio: "Stop" };

export const clock = (s: number): string => {
  const v = Math.max(0, Math.round(s));
  const [h, m, r] = [Math.floor(v / 3600), Math.floor((v % 3600) / 60), v % 60];
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(r).padStart(2, "0")}`;
};
/** Where a song is at this moment. The core says it only when something changes. */
export const place = (i: Pick<Item, "at" | "as" | "long" | "speed" | "state">, now: number): number => Math.min(i.long ?? 0, Math.max(0, (i.at ?? 0) + (i.state === "playing" ? ((now - (i.as ?? now)) / 1000) * (i.speed ?? 1) : 0)));

function useNow(): Item[] {
  const online = useOnline();
  const [items, setItems] = useState<Item[]>([]);
  const radio = useRadio();
  useCoreEvent((e) => {
    if (e.type === "active.changed") setItems(e.items as Item[]);
  });
  useEffect(() => {
    if (online) void client.call<Item[]>("active.list").then(setItems, () => undefined);
    else setItems([]);
  }, [online]);
  // The station is told by Windows too. Once is enough.
  return radio ? [{ id: "radio", kind: "radio", title: radio.name, sub: radio.state === "loading" ? "Tuning in" : radio.state === "failed" ? "Does not answer right now" : "Radio", can: ["close"] }, ...items.filter((i) => !(i.kind === "media" && i.title === radio.name))] : items;
}
/** The time, once a second, only while somebody needs it. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

const SOME = 4;
/** What plays, and what Jini has started that is still there. In the sidebar, or as a small tab when that is hidden. */
export function Now({ tab }: { tab?: boolean }) {
  const all = useNow();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const act = useAct();
  const at = usePlace();
  const song = all.find((i) => i.kind === "media");
  const rest = all.filter((i) => i !== song);
  const now = useSecond(song?.state === "playing" || rest.some((i) => i.kind === "timer"));
  const go = (i: Item, what: string, to?: number) => (i.id === "radio" ? quiet() : void act(() => client.call("active.do", { id: i.id, do: what, to })));
  const body = (
    <>
      {song && <Song i={song} now={now} go={(what, to) => go(song, what, to)} />}
      {rest.length > 0 && (
        <ul>
          <AnimatePresence initial={false}>
            {(more ? rest : rest.slice(0, SOME)).map((i) => {
              const I = ICON[i.kind];
              return (
                <motion.li key={i.id} layout="position" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: t(0.3), ease }}>
                  <button className="now-row" disabled={!i.can.includes("show")} onClick={() => go(i, "show")} title={i.can.includes("show") ? `Show ${i.title}` : i.title}>
                    <I size={16} strokeWidth={1.7} aria-hidden />
                    <span>
                      {i.title}
                      {i.sub && <small>{i.sub}</small>}
                    </span>
                    {i.due && <time>{clock((i.due - now) / 1000)}</time>}
                  </button>
                  {i.can.includes("close") && <button className="mini" onClick={() => go(i, "close")} aria-label={`${END[i.kind] ?? "Close"} ${i.title}`} title={END[i.kind] ?? "Close"}><X size={13} /></button>}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
      {rest.length > SOME && <button className="now-more" onClick={() => setMore(!more)}>{more ? "Show less" : `${rest.length - SOME} more`}</button>}
    </>
  );
  if (!tab)
    return (
      <AnimatePresence initial={false}>
        {all.length > 0 && (
          <motion.section key="now" className="now" aria-label="Going on now" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: t(0.4), ease }}>
            {body}
          </motion.section>
        )}
      </AnimatePresence>
    );
  const first = song ?? rest[0];
  const I = first && ICON[first.kind];
  return (
    <AnimatePresence>
      {first && I && (
        <motion.aside key="tab" className={`now now-tab${open ? " now-open" : ""}${/^(globe|workshop)$/.test(at) ? " now-high" : ""}`} aria-label="Going on now" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 18 }} transition={{ duration: t(0.36), ease }}>
          {open && <div className="now-all">{body}</div>}
          <button className="now-pill" onClick={() => setOpen(!open)} aria-expanded={open}>
            {first.art ? <img src={first.art} alt="" /> : <I size={15} aria-hidden />}
            <span>{first.title}</span>
            {all.length > 1 && <small>{all.length}</small>}
            <ChevronDown size={14} aria-hidden />
          </button>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function Song({ i, now, go }: { i: Item; now: number; go: (what: string, to?: number) => void }) {
  const on = i.state === "playing";
  // While the thumb is held, it is where the finger is, not where the song is.
  const [held, setHeld] = useState<number>();
  const drop = useRef(0);
  useEffect(() => setHeld(undefined), [i.as, i.title]);
  const at = held ?? place(i, now);
  const let_ = () => {
    if (held === undefined) return;
    go("seek", held);
    window.clearTimeout(drop.current);
    drop.current = window.setTimeout(() => setHeld(undefined), 2500);
  };
  return (
    <div className="now-song">
      <button className="now-art" onClick={() => go("show")} title="Show where it plays" aria-label={`Show where ${i.title} plays`}>
        {i.art ? <img src={i.art} alt="" /> : <Music2 size={20} strokeWidth={1.6} aria-hidden />}
      </button>
      <div className="now-what" title={i.sub ? `${i.title}, ${i.sub}` : i.title}>
        <b>{i.title}</b>
        {i.sub && <small>{i.sub}</small>}
      </div>
      <div className="now-keys">
        {i.can.includes("back") && <button onClick={() => go("back")} aria-label="Previous" title="Previous"><SkipBack size={15} fill="currentColor" /></button>}
        {i.can.includes("toggle") && <button className="now-play" onClick={() => go("toggle")} aria-label={on ? "Pause" : "Play"} title={on ? "Pause" : "Play"}>{on ? <Pause size={16} fill="currentColor" strokeWidth={1} /> : <Play size={16} fill="currentColor" strokeWidth={1} />}</button>}
        {i.can.includes("next") && <button onClick={() => go("next")} aria-label="Next" title="Next"><SkipForward size={15} fill="currentColor" /></button>}
      </div>
      {!!i.long && (
        <div className="now-line">
          <small>{clock(at)}</small>
          <input type="range" min={0} max={i.long} step={1} value={at} disabled={!i.can.includes("seek")} onChange={(e) => setHeld(+e.target.value)} onPointerUp={let_} onKeyUp={let_} style={{ "--at": `${(at / i.long) * 100}%` } as React.CSSProperties} aria-label="Where it is" aria-valuetext={`${clock(at)} of ${clock(i.long)}`} />
          <small>{clock(i.long)}</small>
        </div>
      )}
    </div>
  );
}
