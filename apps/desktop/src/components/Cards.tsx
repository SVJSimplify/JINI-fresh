import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { AnimatePresence, motion, useMotionValue } from "motion/react";
import { ChevronLeft, ChevronRight, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, ExternalLink, Maximize2, Minimize2, Moon, Play, Sun, X, type LucideIcon } from "lucide-react";
import { Markdown } from "@astryxdesign/core/Markdown";
import { client } from "../api";
import { plain, useCoreEvent, useOnline, useRpc } from "../hooks";
import { isOpen, jobWord, useJobs, wantJob } from "../jobs";
import { t } from "../look";
import { go } from "../nav";
import { folderName, useBoard } from "../runs";
import { showTerminal } from "../screens/Terminal";
import { shell } from "../shell";
import { GlobeCard } from "../globe/GlobeCard";
import { ErrorBoundary } from "./ErrorBoundary";
import { LivePage } from "./LivePage";
import { ease, when } from "./Page";

/** What was pulled up, as cards over the window. The core keeps them, so voice, mouse and model share one state. */
interface Weather {
  place: string;
  unit: "C" | "F";
  now: { temp: number; feels: number; code: number; day: boolean; wind: number; damp: number };
  hours: { at: string; temp: number; rain: number; code: number }[];
  days: { at: string; code: number; high: number; low: number; rain: number }[];
}
type Body =
  | { kind: "weather"; weather: Weather }
  | { kind: "web"; by: string; hits: { title: string; url: string; snippet: string }[]; page?: { n: number; text: string } }
  | { kind: "pictures"; pictures: { title: string; src?: string; by?: string; link?: string }[] }
  | { kind: "videos"; videos: { id: string; title: string; channel: string; length: string }[]; playing?: boolean }
  | { kind: "file"; name: string; shows: "text" | "markdown" | "image" | "pdf" | "other"; text?: string }
  | { kind: "note"; text: string }
  | { kind: "reminders" }
  | { kind: "agents" }
  | { kind: "globe" }
  | { kind: "browser"; page: string; url: string; held: boolean };
export type Card = Body & { id: string; title: string; big?: boolean; n: number; at: number };
type Of<K extends Card["kind"]> = Extract<Card, { kind: K }>;

const act = (c: Card, what: string, n?: number) => void client.call("cards.act", { id: c.id, act: what, n }, 60000).catch(() => undefined);
const open = (url: string) => void client.call("link.open", { url }).catch(() => undefined);
const many = (c: Card): number => (c.kind === "web" ? c.hits.length : c.kind === "pictures" ? c.pictures.length : c.kind === "videos" ? c.videos.length : 0);

export function Cards() {
  const online = useOnline();
  const [cards, setCards] = useState<Card[]>([]);
  const area = useRef<HTMLDivElement>(null);
  useCoreEvent((e) => {
    if (e.type !== "cards.changed") return;
    setCards(e.cards as Card[]);
    if (e.fresh && !document.hasFocus()) void shell("main_show").catch(() => undefined);
  });
  useEffect(() => {
    if (online) void client.call<Card[]>("cards.list").then(setCards, () => undefined);
  }, [online]);
  useEffect(() => {
    if (!cards.length) return;
    // Escape makes the big one small, then puts the last one away, unless something else is using the key.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "")) return;
      const last = cards.find((c) => c.big) ?? cards.reduce((a, b) => (b.at >= a.at ? b : a));
      act(last, last.big ? "smaller" : "close");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [cards]);
  // The first stands on the right, the next on the left, and so on. A big one stands in the middle.
  const side = (k: number) => cards.filter((c, i) => !c.big && i % 2 === k);
  return (
    <div className="cards" ref={area} data-n={cards.length} data-big={cards.some((c) => c.big) || undefined}>
      <div className="cards-sides">
        {[0, 1].map((k) => (
          <div key={k} className={k ? "cards-left" : "cards-right"}>
            <AnimatePresence>
              {side(k).map((c) => (
                <One key={c.id} c={c} area={area} />
              ))}
            </AnimatePresence>
          </div>
        ))}
      </div>
      <AnimatePresence>
        {cards.filter((c) => c.big).map((c) => (
          <One key={c.id} c={c} area={area} />
        ))}
      </AnimatePresence>
    </div>
  );
}

function One({ c, area }: { c: Card; area: RefObject<HTMLDivElement | null> }) {
  // Where it was pulled to. Done by hand: the ready-made way moves cards when their size changes.
  const at = { x: useMotionValue(0), y: useMotionValue(0) };
  const drag = (e: ReactPointerEvent<HTMLElement>) => {
    if (c.big || e.button !== 0) return;
    const head = e.currentTarget;
    const card = head.parentElement!.getBoundingClientRect();
    const room = area.current!.getBoundingClientRect();
    const [x, y, px, py] = [at.x.get(), at.y.get(), e.clientX, e.clientY];
    head.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      at.x.set(x + Math.max(room.left - card.left, Math.min(room.right - card.right, m.clientX - px)));
      // The top always stays in reach.
      at.y.set(y + Math.max(room.top - card.top, Math.min(room.bottom - card.top - 46, m.clientY - py)));
    };
    const end = () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", end);
      head.removeEventListener("pointercancel", end);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
  };
  const n = many(c);
  const reading = (c.kind === "web" && c.page) || (c.kind === "videos" && c.playing);
  return (
    <motion.article
      className={`card card-${c.kind}${c.big ? " card-big" : ""}`}
      aria-label={c.title}
      style={{ x: at.x, y: at.y }}
      initial={{ opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: t(0.2) } }}
      transition={{ duration: t(0.5), ease }}
    >
      <header onPointerDown={(e) => !(e.target as HTMLElement).closest("button") && drag(e)} onDoubleClick={() => act(c, c.big ? "smaller" : "bigger")}>
        {reading ? (
          <button className="card-back" onClick={() => void client.call("cards.shut", { id: c.id }).catch(() => undefined)}>
            <ChevronLeft size={15} aria-hidden />
            All {n}
          </button>
        ) : (
          <h2 title={c.title}>{c.title}</h2>
        )}
        {n > 1 && (c.kind === "pictures" || reading) && (
          <span className="card-step">
            <button aria-label="Previous" title="Previous" onClick={() => act(c, "back")}>
              <ChevronLeft size={16} aria-hidden />
            </button>
            <small>
              {c.n + 1} of {n}
            </small>
            <button aria-label="Next" title="Next" onClick={() => act(c, "next")}>
              <ChevronRight size={16} aria-hidden />
            </button>
          </span>
        )}
        <button aria-label={c.big ? "Make it smaller" : "Make it bigger"} title={c.big ? "Smaller" : "Bigger"} onClick={() => act(c, c.big ? "smaller" : "bigger")}>
          {c.big ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
        </button>
        <button aria-label={`Close ${c.title}`} title="Close" onClick={() => act(c, "close")}>
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="card-in">
        <ErrorBoundary name="This card">{inside(c)}</ErrorBoundary>
      </div>
    </motion.article>
  );
}

function inside(c: Card): ReactNode {
  switch (c.kind) {
    case "weather":
      return <Sky c={c} />;
    case "web":
      return <Web c={c} />;
    case "pictures":
      return <Pictures c={c} />;
    case "videos":
      return <Videos c={c} />;
    case "file":
      return <File c={c} />;
    case "note":
      return <Text md>{c.text}</Text>;
    case "reminders":
      return <Reminders />;
    case "agents":
      return <Agents />;
    case "globe":
      return <GlobeCard />;
    case "browser":
      return <LivePage id={c.id} page={c.page} url={c.url} held={c.held} big={!!c.big} />;
  }
}

// ---------------------------------------------------------------- weather

const icon = (code: number, day = true): LucideIcon =>
  code === 0 ? (day ? Sun : Moon) : code <= 2 ? (day ? CloudSun : CloudMoon) : code === 3 ? Cloud : code <= 48 ? CloudFog : code <= 57 ? CloudDrizzle : code <= 67 ? CloudRain : code <= 77 ? CloudSnow : code <= 82 ? CloudRain : code <= 86 ? CloudSnow : CloudLightning;
const word = (code: number): string => (code === 0 ? "Clear" : code <= 2 ? "Partly cloudy" : code === 3 ? "Cloudy" : code <= 48 ? "Fog" : code <= 57 ? "Drizzle" : code <= 67 ? "Rain" : code <= 77 ? "Snow" : code <= 82 ? "Showers" : code <= 86 ? "Snow showers" : "Thunderstorms");
/** "2026-12-25T14:00" is the clock of that place, so it is read as it stands. */
const hourOf = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric" });
const dayOf = (at: string, i: number) => (i === 0 ? "Today" : new Date(`${at}T12:00`).toLocaleDateString([], { weekday: "short" }));

function Sky({ c }: { c: Of<"weather"> }) {
  const w = c.weather;
  const [hot, setHot] = useState<number | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => void client.call("cards.again", { id: c.id }).catch(() => undefined), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [c.id]);
  const I = icon(w.now.code, w.now.day);
  const temps = w.hours.map((h) => h.temp);
  const [low, high] = [Math.min(...temps), Math.max(...temps)];
  const x = (i: number) => (i / Math.max(1, w.hours.length - 1)) * 300;
  const y = (v: number) => 50 - ((v - low) / Math.max(1, high - low)) * 38;
  const line = w.hours.map((h, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(h.temp).toFixed(1)}`).join("");
  const at = hot === null ? undefined : w.hours[hot];
  const week = [Math.min(...w.days.map((d) => d.low)), Math.max(...w.days.map((d) => d.high))] as const;
  const part = (v: number) => ((v - week[0]) / Math.max(1, week[1] - week[0])) * 100;
  return (
    <div className="sky">
      <div className="sky-now">
        <strong>{at ? at.temp : w.now.temp}°</strong>
        <I size={34} strokeWidth={1.3} aria-hidden />
        <p>
          {at ? `${hourOf(at.at)}, ${word(at.code).toLowerCase()}` : word(w.now.code)}
          <small>{at ? `${at.rain}% chance of rain` : `Feels like ${w.now.feels}°`}{!at && <i>{`, wind ${w.now.wind} ${w.unit === "F" ? "mph" : "km/h"}, humidity ${w.now.damp}%`}</i>}</small>
        </p>
      </div>
      <div
        className="sky-day"
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setHot(Math.max(0, Math.min(w.hours.length - 1, Math.round(((e.clientX - b.left) / b.width) * (w.hours.length - 1)))));
        }}
        onPointerLeave={() => setHot(null)}
      >
        <svg viewBox="0 0 300 60" preserveAspectRatio="none" role="img" aria-label={`The next 24 hours, between ${low} and ${high} degrees`}>
          {w.hours.map((h, i) => h.rain >= 10 && <rect key={h.at} x={x(i) - 4} width="8" y={60 - h.rain * 0.24} height={h.rain * 0.24} className="sky-rain" />)}
          <path d={line} pathLength={1} />
          {hot !== null && <line x1={x(hot)} x2={x(hot)} y1="0" y2="60" />}
        </svg>
        <div className="sky-hours">
          {[0, 6, 12, 18].map((i) => w.hours[i] && <small key={i}>{i ? hourOf(w.hours[i]!.at) : "Now"}</small>)}
        </div>
      </div>
      <ul>
        {w.days.map((d, i) => {
          const D = icon(d.code);
          return (
            <li key={d.at} title={word(d.code)}>
              <span>{dayOf(d.at, i)}</span>
              <D size={17} strokeWidth={1.6} aria-label={word(d.code)} />
              <small>{d.rain >= 20 ? `${d.rain}%` : ""}</small>
              <span>{d.low}°</span>
              <i aria-hidden>
                <b style={{ left: `${part(d.low)}%`, right: `${100 - part(d.high)}%` }} />
              </i>
              <span>{d.high}°</span>
            </li>
          );
        })}
      </ul>
      <button className="card-from" onClick={() => open("https://open-meteo.com/")}>
        Weather by Open-Meteo
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- web

const host = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

function Web({ c }: { c: Of<"web"> }) {
  const on = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers answer with a promise here, which React would take for a clean-up.
    void on.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [c.n]);
  if (c.page) {
    const h = c.hits[c.page.n]!;
    return (
      <div className="card-page" key={c.page.n}>
        <h3>{h.title}</h3>
        <button className="card-from" onClick={() => open(h.url)}>
          {host(h.url)}
          <ExternalLink size={13} aria-hidden />
        </button>
        <button className="card-real" onClick={() => void client.call("page.live", { url: h.url }, 60000).catch(() => undefined)}>
          See the real page here
        </button>
        {c.page.text ? c.page.text.split(/\n+/).map((p, i) => <p key={i}>{p}</p>) : <p className="shine">Opening it</p>}
      </div>
    );
  }
  return (
    <ol className="card-hits">
      {c.hits.map((h, i) => (
        <li key={h.url} ref={i === c.n ? on : undefined}>
          <button aria-current={i === c.n || undefined} onClick={() => act(c, "pick", i + 1)}>
            <strong>{h.title}</strong>
            <small>{host(h.url)}</small>
            {h.snippet && <span>{h.snippet}</span>}
          </button>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- pictures, videos and files

/** Files of this PC come through the core, one at a time, and are let go again when the card closes. */
function useData(id: string, n: number, on: boolean): { url?: string; problem?: string } {
  const kept = useRef(new Map<number, string>());
  const [, again] = useState(0);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    setProblem(undefined);
    if (!on || kept.current.has(n)) return;
    let live = true;
    void client.call<{ type: string; data: string }>("cards.data", { id, n }, 60000).then(
      ({ type, data }) => {
        if (!live) return;
        kept.current.set(n, URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))], { type })));
        again((k) => k + 1);
      },
      (e) => live && setProblem(plain(e))
    );
    return () => {
      live = false;
    };
  }, [id, n, on]);
  useEffect(() => {
    const all = kept.current;
    return () => {
      all.forEach((u) => URL.revokeObjectURL(u));
      all.clear();
    };
  }, [id]);
  return { url: kept.current.get(n), problem };
}

function Pictures({ c }: { c: Of<"pictures"> }) {
  const p = c.pictures[c.n]!;
  const own = useData(c.id, c.n, !p.src);
  const [bad, setBad] = useState<string>();
  const src = p.src ?? own.url;
  return (
    <figure className="card-pic">
      <button onClick={() => act(c, c.pictures.length > 1 ? "next" : "bigger")} aria-label={c.pictures.length > 1 ? "Next picture" : "Bigger"}>
        <AnimatePresence initial={false}>{src && bad !== src && <motion.img key={src} src={src} alt={p.title} draggable={false} onError={() => setBad(src)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.35), ease }} />}</AnimatePresence>
        {(own.problem || (src && bad === src)) && <span>{own.problem ?? "This picture did not load"}</span>}
      </button>
      <figcaption>
        <span title={p.title}>{p.title}</span>
        {p.link && (
          <button className="card-from" onClick={() => open(p.link!)}>
            {p.by || "Where it is from"}
          </button>
        )}
      </figcaption>
    </figure>
  );
}

function Videos({ c }: { c: Of<"videos"> }) {
  if (c.playing) {
    const v = c.videos[c.n]!;
    return (
      <div className="card-video">
        <iframe key={v.id} src={`https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0`} title={v.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        <p>{v.title}</p>
        <button className="card-from" onClick={() => open(`https://www.youtube.com/watch?v=${v.id}`)}>
          Open on YouTube
          <ExternalLink size={13} aria-hidden />
        </button>
      </div>
    );
  }
  return (
    <ol className="card-films">
      {c.videos.map((v, i) => (
        <li key={v.id}>
          <button aria-current={i === c.n || undefined} onClick={() => act(c, "pick", i + 1)}>
            <span className="card-still">
              <img src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" onError={(e) => (e.currentTarget.hidden = true)} />
              <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden />
            </span>
            <span>
              <strong>{v.title}</strong>
              <small>{[v.channel, v.length].filter(Boolean).join(", ")}</small>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Text({ children, md }: { children: string; md?: boolean }) {
  if (!md) return <pre className="card-text">{children}</pre>;
  return (
    <Markdown className="md" contentWidth="100%" headingLevelStart={3} autolink="gfm" onLinkClick={(href) => (open(href), false)}>
      {children}
    </Markdown>
  );
}

function File({ c }: { c: Of<"file"> }) {
  const own = useData(c.id, 0, c.shows === "pdf");
  if (c.shows !== "pdf") return <Text md={c.shows === "markdown"}>{c.text ?? ""}</Text>;
  if (own.problem) return <p>{own.problem}</p>;
  return own.url ? <iframe className="card-pdf" src={own.url} title={c.name} /> : <p className="shine">Opening it</p>;
}

// ---------------------------------------------------------------- always as things are right now

function Reminders() {
  const autos = useRpc(() => client.automations(), [], ["automation.fired", "changed:schedule"]);
  const next = (autos.data ?? []).filter((a) => a.enabled && a.nextRun).sort((a, b) => Number(a.nextRun) - Number(b.nextRun));
  if (autos.data && !next.length) return <p className="card-none">Nothing is coming up. Say “remind me at five to call Sam”.</p>;
  return (
    <>
      <ul className="card-rows">
        {next.slice(0, 12).map((a) => (
          <li key={a.id}>
            <span>{a.name}</span>
            <small>{when(a.nextRun as number)}</small>
          </li>
        ))}
      </ul>
      {next.length > 0 && (
        <button className="card-from" onClick={() => go("tasks")}>
          Change them
        </button>
      )}
    </>
  );
}

function Agents() {
  const jobs = (useJobs() ?? []).filter(isOpen);
  const board = useBoard(4000);
  const rows = [
    ...jobs.map((j) => ({ id: j.id, what: j.goal, who: `Jini, ${jobWord(j).toLowerCase()}`, live: j.state === "working", see: () => (wantJob(j.id), go("visual")) })),
    ...(board?.working ?? []).map((r) => ({ id: r.id, what: r.task.split("\n")[0]!, who: [r.name, r.folder && folderName(r.folder)].filter(Boolean).join(", "), live: true, see: () => (r.view ? showTerminal(r.view) : go("agents")) })),
    ...(board?.outside ?? []).filter((o) => o.status !== "done").map((o) => ({ id: o.id, what: o.task, who: `${o.status === "waiting" ? `${o.name} may need you` : o.name}, ${folderName(o.folder)}`, live: o.status === "working", see: () => go("agents") }))
  ];
  if (board && !rows.length) return <p className="card-none">Nobody is working on anything right now.</p>;
  return (
    <ul className="card-rows card-crew">
      {rows.map((r) => (
        <li key={r.id}>
          <button onClick={r.see} data-live={r.live || undefined}>
            <span>{r.what}</span>
            <small>{r.who}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}
