import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AudioLines, Ear, Keyboard, MessageSquareText } from "lucide-react";
import * as chats from "../chat";
import { client } from "../api";
import type { Chat } from "../chat";
import { useBeside } from "../components/Beside";
import { Echo } from "../components/Echo";
import { ease, when } from "../components/Page";
import { useOnline, useRpc } from "../hooks";
import { count, jobWord, wantJob } from "../jobs";
import { useMoves } from "../motion";
import { go } from "../nav";
import * as voice from "../voice";
import type { OrbMood } from "./orb";
import { paint, t, useLook } from "../look";
import { folderName, useBoard } from "../runs";

/** The first thing one sees: Jini in the middle, what matters right now around it, and one button to talk. */
export function Hud({ chat, typing, onType, onTalk, onChat }: { chat: Chat; typing: boolean; onType: () => void; onTalk: () => void; onChat?: () => void }) {
  const v = voice.useVoice();
  const online = useOnline();
  const beside = useBeside();
  const look = useLook();
  // Agents at work outside a job of Jini: given by hand, or started by the person in a terminal.
  const board = useBoard(6000);
  const others = [...(board?.working ?? []).map((r) => ({ id: r.id, name: r.name, task: r.task, where: r.folder })), ...(board?.outside ?? []).filter((o) => o.status !== "done").map((o) => ({ id: o.id, name: o.status === "waiting" ? `${o.name} may need you` : o.name, task: o.task, where: o.folder }))];
  const show = (p: "clock" | "next" | "work" | "pc") => look.home === "hud" && look.panels.includes(p);
  const talking = v.state !== "off" && v.mode === "talk";
  const working = beside.running.filter((j) => j.state === "working").length;
  const busy = !!chat.live || v.state === "thinking" || v.state === "waking";
  const mood = useRef<OrbMood>({ work: 0, listen: 0, alive: 1 });
  mood.current = { work: busy ? 1 : working || others.length ? 0.45 : 0, listen: talking && !v.muted ? 1 : 0, alive: online ? 1 : 0 };
  const ask = beside.running.find((j) => j.state === "waiting" && (j.asks || j.draft));
  return (
    <motion.section className={`hud${look.home === "box" ? " hud-box" : ""}${talking ? " hud-talking" : ""}${typing ? " hud-typing" : ""}`} aria-label="Jini" exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: t(0.42), ease }}>
      <div className="hud-side hud-left">
        {show("clock") && <Clock />}
        {show("next") && beside.next.length > 0 && (
          <Panel title="Coming up" delay={0.5} onOpen={() => go("tasks")}>
            <ul>
              {beside.next.slice(0, 2).map((a) => (
                <li key={a.id}>
                  <span>{a.name}</span>
                  <small>{when(a.nextRun as number)}</small>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      <div className="hud-mid">
        <button className="orb" onClick={talking ? voice.stop : onTalk} onPointerEnter={voice.warm} disabled={!online} aria-label={talking ? "End the conversation" : "Talk with Jini"} title={talking ? "Press to end" : "Press to talk"}>
          {look.home === "hud" && look.ring !== "none" && <Orb mood={mood} ring={look.ring} />}
          <Echo size={look.home === "box" ? 96 : 148} mood={!online ? "offline" : busy ? "thinking" : "idle"} />
        </button>
      </div>
      <div className="hud-side hud-right">
        {!show("work") ? null : beside.running.length > 0 ? (
          <Panel title={ask ? "Needs you" : "Working on"} live={!ask} warn={!!ask} delay={0.4} onOpen={() => (wantJob((ask ?? beside.running[0]!).id), go("visual"))}>
            <ul>
              {(ask ? [ask] : beside.running.slice(0, 2)).map((j) => {
                const n = count(j);
                return (
                  <li key={j.id}>
                    <span>{j.goal}</span>
                    <small>{n.all ? `${jobWord(j)}, ${n.done} of ${n.all}` : jobWord(j)}</small>
                    {n.all > 0 && (
                      <i className="hud-bar" aria-hidden>
                        <b style={{ transform: `scaleX(${n.done / n.all})` }} />
                      </i>
                    )}
                  </li>
                );
              })}
            </ul>
          </Panel>
        ) : others.length > 0 ? (
          <Panel title="Agents at work" live delay={0.4} onOpen={() => go("agents")}>
            <ul>
              {others.slice(0, 2).map((o) => (
                <li key={o.id}>
                  <span>{o.task}</span>
                  <small>{o.where ? `${o.name}, ${folderName(o.where)}` : o.name}</small>
                </li>
              ))}
            </ul>
          </Panel>
        ) : beside.done.length > 0 ? (
          <Panel title="Done lately" delay={0.4} onOpen={() => go("activity")}>
            <ul>
              {beside.done.slice(0, 2).map((j) => (
                <li key={j.id}>
                  <span>{j.goal}</span>
                  <small>{when(j.updatedAt)}</small>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
        {show("pc") && <Machine />}
      </div>
      <div className="hud-says">
        <Says talking={talking} />
        <AnimatePresence initial={false}>
          {!talking && look.buttons.length > 0 && (!typing || look.home === "box") && (
            <motion.div key="own" className="hud-own" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: t(0.42), ease }}>
              {look.buttons.map((b) => (
                <button key={b.id} onClick={() => void chats.send(b.say)} disabled={!online} title={b.say}>
                  {b.label}
                </button>
              ))}
            </motion.div>
          )}
          {!talking && !typing && (
            <motion.div key="acts" className="hud-acts" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: t(0.42), ease }}>
              <button className="hud-talk" onClick={onTalk} onPointerEnter={voice.warm} disabled={!online}>
                <AudioLines size={19} strokeWidth={1.9} aria-hidden />
                Talk
              </button>
              <button className="hud-type" onClick={onType} disabled={!online}>
                <Keyboard size={18} strokeWidth={1.7} aria-hidden />
                {v.waiting ? "or type, or say “Hey Jini”" : "or just start typing"}
              </button>
              {v.setup?.state === "ready" && !v.setup.wake?.on && v.setup.wake?.state !== "getting" && (
                <button className="hud-type" onClick={() => void voice.setWake(true).catch(() => undefined)} disabled={!online} title="The microphone then stays open while Jini runs. Only its name is listened for, on this PC, and nothing is kept or sent until you say it">
                  <Ear size={18} strokeWidth={1.7} aria-hidden />
                  Listen for “Hey Jini”
                </button>
              )}
            </motion.div>
          )}
          {onChat && talking && (
            <motion.button key="chat" className="hud-type" onClick={onChat} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.36), ease }}>
              <MessageSquareText size={17} strokeWidth={1.7} aria-hidden />
              Show it as a chat
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}

/** The ring is a file of its own and comes a moment later. Without WebGL the same ring is drawn as plain lines. */
export function Orb({ mood, ring }: { mood: { current: OrbMood }; ring: "dial" | "halo" | "swarm" }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const moves = useMoves();
  const look = useLook();
  const p = paint(look);
  const [flame, flame2] = [p.vars["--flame"]!, p.vars["--flame2"]!];
  const key = `${moves}${ring}${flame}${flame2}${p.light}`;
  const [flat, setFlat] = useState(false);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import("./orb")
      .then(({ startOrb }) => {
        if (!gone && ref.current) stop = startOrb(ref.current, () => mood.current, !moves, { ring, flame, flame2, light: p.light });
      })
      .catch(() => !gone && setFlat(true));
    return () => {
      gone = true;
      stop?.();
    };
  }, [key]);
  if (flat)
    return (
      <svg className="orb-flat" viewBox="-160 -160 320 320" aria-hidden>
        <circle r="104" pathLength={180} strokeDasharray="0.35 0.65" strokeWidth="6" />
        <circle r="88" pathLength={100} strokeDasharray="24 9.33" />
        <circle r="134" pathLength={100} strokeDasharray="8 42" strokeWidth="2.5" />
      </svg>
    );
  // A new canvas each time: one that gave up its graphics context cannot get another.
  return <canvas key={key} ref={ref} aria-hidden />;
}

function Panel({ title, children, onOpen, live, warn, delay }: { title: string; children: ReactNode; onOpen: () => void; live?: boolean; warn?: boolean; delay: number }) {
  return (
    <motion.button className={`hud-panel${live ? " hud-live" : ""}${warn ? " hud-warn" : ""}`} onClick={onOpen} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.6), delay, ease }}>
      <h2>{title}</h2>
      {children}
    </motion.button>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    // On the minute, not every second.
    const tick = () => {
      setNow(new Date());
      timer = window.setTimeout(tick, 60050 - (Date.now() % 60000));
    };
    timer = window.setTimeout(tick, 60050 - (Date.now() % 60000));
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <motion.div className="hud-clock" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: t(0.6), delay: 0.3, ease }}>
      <time dateTime={now.toISOString()}>{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
      <p>{now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</p>
    </motion.div>
  );
}

/** How the PC is doing, looked at every five seconds while this is on the screen. */
function Machine() {
  const online = useOnline();
  const [s, setS] = useState<{ cpu?: number; ram?: number } | null>(null);
  useEffect(() => {
    if (!online) return setS(null);
    let live = true;
    const look = () => !document.hidden && void client.systemStats().then((x) => live && setS({ cpu: x.cpu, ram: x.ram ?? x.mem }), () => undefined);
    look();
    const timer = window.setInterval(look, 5000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [online]);
  if (!s || (s.cpu === undefined && s.ram === undefined)) return null;
  return (
    <motion.dl className="hud-pc" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: t(0.6), delay: 0.55, ease }}>
      {([["Processor", s.cpu], ["Memory", s.ram === undefined ? undefined : s.ram * 100]] as const).map(([name, n]) =>
        n === undefined ? null : (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <Roll n={Math.round(n)} />%
            </dd>
            <i className="hud-bar" aria-hidden>
              <b style={{ transform: `scaleX(${Math.min(1, n / 100)})` }} />
            </i>
          </div>
        )
      )}
    </motion.dl>
  );
}

/** A number whose digits roll when it changes. */
function Roll({ n }: { n: number }) {
  return (
    <span className="roll">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={n} initial={{ opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -9 }} transition={{ duration: t(0.4), ease }}>
          {n}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function hello(): string {
  const h = new Date().getHours();
  return h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 22 ? "Good evening" : "Up late";
}

/** The line under the ring: a greeting, or the conversation as it is spoken. */
function Says({ talking }: { talking: boolean }) {
  const me = useRpc(() => client.call<{ callMe: string }>("profile.get"), [], ["world.changed", "changed:settings"]).data?.callMe;
  const own = useLook().hello.trim();
  if (talking) return null;
  return (
    <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: t(0.6), delay: 0.2, ease }}>
      {own ? own.replace(/\{name\}/g, me ?? "").trim() : me ? `${hello()}, ${me}` : hello()}
    </motion.h1>
  );
}
