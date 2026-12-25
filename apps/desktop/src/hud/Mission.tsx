import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, MessageSquareText, Route, Square, SquareTerminal, X } from "lucide-react";
import { Echo } from "../components/Echo";
import { Face } from "../components/Face";
import { ease } from "../components/Page";
import { useAct } from "../hooks";
import { count, isOpen, jobWord, stopJob, wantJob, type Job } from "../jobs";
import { t, useLook } from "../look";
import { go } from "../nav";
import { showTerminal } from "../screens/Terminal";
import * as voice from "../voice";
import { clockOf, crewOf, type Hand } from "./crew";
import { Orb } from "./Hud";
import type { OrbMood } from "./orb";

/** One goal, and everybody who works on it, around Jini. A light runs to whoever is at it and stays with whoever is done. */
export function Mission({ job, says, onChat, children }: { job: Job; /** What Jini last said about it. */ says?: string; onChat: () => void; /** The answer, once there is one. */ children?: React.ReactNode }) {
  const act = useAct();
  const look = useLook();
  const v = voice.useVoice();
  const crew = crewOf(job);
  const n = count(job);
  const over = !isOpen(job);
  const busy = crew.some((h) => h.state === "works") || (!over && job.state === "working");
  const now = useNow(!over);
  const mood = useRef<OrbMood>({ work: 0, listen: 0, alive: 1 });
  mood.current = { work: busy ? 1 : 0, listen: v.state !== "off" && v.mode === "talk" && !v.muted ? 1 : 0, alive: 1 };
  const left = crew.filter((_, i) => i % 2 === 0);
  const right = crew.filter((_, i) => i % 2 === 1);
  const looking = job.steps.some((s) => s.check && s.state === "doing");
  const word = job.state === "waiting" ? jobWord(job) : over ? `${jobWord(job)} in ${clockOf(job.updatedAt - job.createdAt)}` : looking ? "Looking whether it is really done" : `${n.done} of ${n.all} done`;
  return (
    <motion.section className={`mission mission-${job.state}${over ? " mission-over" : ""}`} aria-label={`Mission: ${job.goal}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: t(0.42), ease }}>
      <header>
        <h1>{job.goal}</h1>
        <p role="status">
          <span className={job.state === "waiting" ? "mission-warn" : ""}>{word}</span>
          {!over && <time>{clockOf(now - job.createdAt)}</time>}
        </p>
      </header>
      <Floor crew={crew}>
        <Side crew={left} now={now} side="left" />
        <div className="mission-mid">
          <div className="mission-orb">
            {look.ring !== "none" && <Orb mood={mood} ring={look.ring} />}
            <Progress part={n.all ? n.done / n.all : 0} over={over} />
            <Echo size={104} mood={over ? "idle" : "thinking"} />
          </div>
        </div>
        <Side crew={right} now={now} side="right" />
      </Floor>
      <AnimatePresence initial={false} mode="popLayout">
        {!over && says && (
          <motion.p className="mission-says" key={says} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.4), ease }}>
            {says}
          </motion.p>
        )}
        {over && children && (
          <motion.div className="mission-end" key="end" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.6), delay: t(0.25), ease }}>
            {children}
            {job.evidence && job.state === "done" && <small>How Jini checked: {job.evidence}</small>}
          </motion.div>
        )}
      </AnimatePresence>
      <footer>
        <button onClick={onChat}>
          <MessageSquareText size={16} strokeWidth={1.8} aria-hidden />
          Back to the chat
        </button>
        <button onClick={() => (wantJob(job.id), go("visual"))}>
          <Route size={16} strokeWidth={1.8} aria-hidden />
          Every step
        </button>
        {!over && (
          <button onClick={() => void act(() => stopJob(job.id))}>
            <Square size={13} strokeWidth={2.2} aria-hidden />
            Stop
          </button>
        )}
      </footer>
    </motion.section>
  );
}

function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

/** How much of it is done, as an arc around Jini. */
function Progress({ part, over }: { part: number; over: boolean }) {
  return (
    <svg className={`mission-arc${over ? " mission-arc-over" : ""}`} viewBox="-100 -100 200 200" aria-hidden>
      <circle r="60" />
      <circle r="60" pathLength={1} style={{ strokeDasharray: `${part} 1.1`, opacity: part ? 1 : 0 }} />
    </svg>
  );
}

function Side({ crew, now, side }: { crew: Hand[]; now: number; side: "left" | "right" }) {
  return (
    <ul className={`mission-side mission-${side}`}>
      <AnimatePresence mode="popLayout">
        {crew.map((h, i) => (
          <Card key={h.name} h={h} now={now} from={side === "left" ? -26 : 26} delay={0.15 + i * 0.12} />
        ))}
      </AnimatePresence>
    </ul>
  );
}

const SAYS: Record<Hand["state"], string> = { waits: "waiting", works: "at work", done: "done", failed: "did not work" };

function Card({ h, now, from, delay, ref }: { h: Hand; now: number; from: number; delay: number; ref?: React.Ref<HTMLLIElement> }) {
  const { startedAt, endedAt } = h.step;
  return (
    <motion.li ref={ref} data-who={h.name} className={`hand hand-${h.state}`} aria-label={`${h.name}, ${SAYS[h.state]}`} layout="position" initial={{ opacity: 0, x: from }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: t(0.55), delay: t(delay), ease, layout: { duration: t(0.4), ease } }}>
      <div className="hand-top">
        <Face name={h.name} size={38} busy={h.state === "works"} off={h.state === "waits"} />
        <b>{h.name}</b>
        {h.state === "done" ? <Check className="hand-ok" size={17} strokeWidth={2.4} aria-hidden /> : h.state === "failed" ? <X className="hand-bad" size={17} strokeWidth={2.4} aria-hidden /> : startedAt && h.state === "works" ? <time>{clockOf((endedAt ?? now) - startedAt)}</time> : null}
      </div>
      <p>{h.step.text}</p>
      <small title={h.line}>{h.line}</small>
      {h.view && (
        <button className="hand-see" onClick={() => void showTerminal(h.view!)}>
          <SquareTerminal size={14} strokeWidth={1.8} aria-hidden />
          {h.state === "works" ? "Watch it work" : "See what it did"}
        </button>
      )}
      {h.steps.length > 1 && (
        <span className="hand-ticks" aria-hidden>
          {h.steps.map((s) => (
            <i key={s.id} className={`tick-${s.state}`} />
          ))}
        </span>
      )}
    </motion.li>
  );
}

/** The floor they stand on: draws a line from the ring to each of them, wherever they are. */
function Floor({ crew, children }: { crew: Hand[]; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ who: string; d: string }[]>([]);
  const names = crew.map((h) => h.name).join("|");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const draw = () => {
      const orb = el.querySelector<HTMLElement>(".mission-orb");
      const cards = [...el.querySelectorAll<HTMLElement>(".hand")];
      if (!orb || getComputedStyle(el).getPropertyValue("--beams").trim() === "0") return setLines([]);
      // Where things are laid out, not where an entrance has them at the moment.
      const at = (x: HTMLElement) => {
        let [l, u] = [0, 0];
        for (let e: HTMLElement | null = x; e && e !== el; e = e.offsetParent as HTMLElement | null) (l += e.offsetLeft), (u += e.offsetTop);
        return { l, u, w: x.offsetWidth, h: x.offsetHeight };
      };
      const o = at(orb);
      const [cx, cy, r] = [o.l + o.w / 2, o.u + o.h / 2, o.w * 0.4];
      setLines(
        cards.map((c) => {
          const k = at(c);
          const toLeft = k.l + k.w / 2 < cx;
          const [x, y] = [toLeft ? k.l + k.w : k.l, k.u + 34];
          const a = Math.atan2((y - cy) * 0.75, x - cx);
          const [sx, sy] = [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
          const bend = Math.max(24, Math.abs(x - sx) * 0.5) * (toLeft ? 1 : -1);
          return { who: c.dataset.who!, d: `M${sx.toFixed(1)} ${sy.toFixed(1)}C${(sx - bend * 0.8).toFixed(1)} ${sy.toFixed(1)} ${(x + bend).toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}` };
        })
      );
    };
    const eye = new ResizeObserver(draw);
    eye.observe(el);
    el.querySelectorAll(".hand, .mission-orb").forEach((x) => eye.observe(x));
    draw();
    return () => eye.disconnect();
  }, [names]);
  const state = new Map(crew.map((h) => [h.name, h.state]));
  return (
    <div className="mission-floor" ref={ref}>
      <svg className="beams" aria-hidden>
        {lines.map(({ who, d }) => (
          <g key={who} className={`beam beam-${state.get(who) ?? "waits"}`}>
            <path d={d} />
            <path d={d} pathLength={100} />
          </g>
        ))}
      </svg>
      {children}
    </div>
  );
}
