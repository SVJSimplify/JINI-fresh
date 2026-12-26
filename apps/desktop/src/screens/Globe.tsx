import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, AudioLines, ChevronLeft, ChevronRight, Pause, Play, ExternalLink, Layers, Locate, PersonStanding, Rotate3d, Scan, Square, Maximize2, Minimize2, Telescope, Volume2, VolumeX, X } from "lucide-react";
import { client } from "../api";
import * as chats from "../chat";
import { Echo } from "../components/Echo";
import { HandsCam } from "../components/HandsCam";
import { ease, Offline } from "../components/Page";
import { VoiceBar, VoiceTrouble } from "../components/Voice";
import type { Area, Mark } from "../globe/stage";
import { Film } from "../globe/Film";
import { Replay } from "../globe/Replay";
import { StreetView } from "../globe/StreetView";
import { useGlobe, type Doing as Going, type Stop } from "../globe/useGlobe";
import { useAct, useOnline, useRpc } from "../hooks";
import { change, t, type Look } from "../look";
import { go } from "../nav";
import { listen, quiet, useRadio } from "../radio";
import * as voice from "../voice";
import { stepWords } from "../words";
import type { Doing } from "../workshop/gestures";

const HOW: [Doing, string, string][] = [
  ["turn", "Pinch and move", "turns it"],
  ["zoom", "Two pinches", "closer, further, lean"],
  ["point", "Point", "names what is there"]
];
const GROUPS: [string, string[]][] = [
  ["Up there", ["flights", "military", "satellites", "launches"]],
  ["Weather and air", ["rain", "weather", "air"]],
  ["The earth", ["quakes", "storms", "fires", "volcanoes"]],
  ["People and places", ["mine", "people", "news", "ships", "cameras", "radio"]]
];
const RAD = Math.PI / 180;
const far = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => 6371 * Math.acos(Math.min(1, Math.sin(a.lat * RAD) * Math.sin(b.lat * RAD) + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((a.lon - b.lon) * RAD)));
const LIGHT: [Look["globe"], string][] = [["auto", "Automatic"], ["low", "Light"], ["medium", "Medium"], ["high", "Full"]];
const DRESS: [Look["earth"], string][] = [["real", "Real"], ["holo", "Hologram"], ["thermal", "Thermal"], ["night", "Night vision"], ["crt", "Old screen"]];
/** On the web page there is no language model, so there only what the globe understands by itself is proposed. */
const TRY = import.meta.env.VITE_SITE ? ["take me round Paris", "show me flights over Berlin, Hyderabad and Tokyo", "switch to night vision", "live video from Los Angeles", "tour of the wonders of the world", "where is the ISS?"] : [
  "switch to thermal", "take me round Tokyo", "replay the last day", "tour of the wonders of the world", "live video from Tokyo", "show me the cameras in London and Hong Kong at once", "the full picture of Tokyo", "show me flights over Berlin, Hyderabad and Tokyo", "where is the space station?", "earthquakes today", "the sky over my city tonight", "is it safe to go for a run?", "tell me when the ISS comes over", "where is the Charminar?", "find a pharmacy near me", "street view of the Eiffel Tower", "the way from Pune to Goa", "mark 50 km around my home in blue", "which flights here land next?"];

/** The world right now. Nothing on it is fetched before somebody wants to see it. */
export function GlobeScreen() {
  const online = useOnline();
  const act = useAct();
  const [canvas, over, hands] = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const [at, setAt] = useState<Mark>();
  const [panel, setPanel] = useState(false);
  const [looking, setLooking] = useState(false);
  const [spin, setSpin] = useState(() => localStorage.getItem("globe.spin") !== "0");
  const flip = useRef<(way: 1 | -1) => void>(() => undefined);
  const keep = useRef<() => void>(() => undefined);
  const g = useGlobe(canvas, over, { onPoint: setAt, onFlip: (w) => flip.current(w), onSave: () => keep.current() });
  const { stage, state, known, doing } = g;

  useEffect(() => {
    if (!g.ready) return;
    const c = canvas.current!;
    const fit = () => stage.current?.resize(c.clientWidth, c.clientHeight, panel && c.clientWidth > 900 ? 330 : 0);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, [g.ready, panel]);
  useEffect(() => {
    stage.current?.setSpin(spin);
    try {
      localStorage.setItem("globe.spin", spin ? "1" : "0");
    } catch {
      /* only a convenience */
    }
  }, [spin, g.ready]);

  flip.current = (way) => {
    const all = state?.places ?? [];
    if (!all.length) return;
    const m = stage.current!.middle;
    const now = all.reduce((b, p, i) => (Math.hypot(p.lat - m.lat, p.lon - m.lon) < Math.hypot(all[b]!.lat - m.lat, all[b]!.lon - m.lon) ? i : b), 0);
    const next = all[(now + way + all.length) % all.length]!;
    stage.current!.go({ lat: next.lat, lon: next.lon, km: Math.min(m.km, 700) });
  };
  keep.current = () => void act(async () => {
    const picture = stage.current?.shot();
    if (!picture) throw new Error("There is nothing to keep yet");
    await client.call("workshop.keep", { name: "Globe", picture });
  }, "Kept a picture in Documents, Jini");

  if (!online) return <div className="page"><Offline /></div>;
  const near = (g.rest?.km ?? 9999) < 40;
  const label = (id: string) => known?.layers.find((l) => l.id === id)?.label ?? id;
  const wrong = state?.layers.map((id) => [id, doing[id]] as const).filter(([id, d]) => d?.wrong || (id !== "rain" && d && !d.n && d.note)) ?? [];
  return (
    <div className={`shop globe${panel ? " globe-open" : ""}`} style={{ "--flame": g.flame, "--flame2": g.flame, "--lamp": g.flame, "--on-flame": g.light ? "#0b120d" : undefined } as React.CSSProperties}>
      <canvas ref={canvas} className="shop-canvas" tabIndex={0} aria-label="The world right now. Arrow keys turn it, plus and minus zoom" />
      <canvas ref={over} className="globe-names" aria-hidden />
      <canvas ref={hands} className="shop-hands" aria-hidden />
      {g.broken && <p className="shop-sorry">This PC's graphics driver does not give Jini a 3D picture. Updating it usually helps.</p>}

      <header className="shop-head">
        <div>
          <h1>{state?.sky ? `The sky over ${state.sky.name}` : "Globe"}</h1>
          <p>{state?.sky ? "Drag to look around. Stars, planets and what flies up there, where they are right now." : state?.layers.length ? <>{state.layers.map(label).join(", ")}{state.places.length > 0 && ` over ${state.places.map((p) => p.name).join(", ")}`}</> : state?.pins.length ? <>{state.pins.slice(0, 5).map((p) => p.name).join(state.way ? " to " : ", ")}{state.pins.length > 5 && ` and ${state.pins.length - 5} more`}</> : "Nothing is loaded until you ask for it."}</p>
          {wrong.map(([id, d]) => <p key={id} className="globe-note">{label(id)}: {d!.wrong ?? d!.note}</p>)}
        </div>
        <div className="shop-acts">
          {near && !state?.sky && (
            <button className="shop-btn" disabled={looking} onClick={() => (setLooking(true), void act(() => client.call("globe.street", { at: stage.current?.middle }, 60_000)).finally(() => setLooking(false)))}>
              <PersonStanding size={16} aria-hidden /> {looking ? "Looking for photos" : "Street view"}
            </button>
          )}
          <button className="shop-btn" aria-pressed={!!state?.sky} onClick={() => void act(() => client.call("globe.do", state?.sky ? { what: "earth" } : { what: "sky", at: known?.home ?? stage.current?.middle }))}>
            <Telescope size={16} aria-hidden /> {state?.sky ? "Back to earth" : "Look up"}
          </button>
          <button className="shop-btn" onClick={() => setPanel(!panel)} aria-expanded={panel}>
            <Layers size={16} aria-hidden /> Layers
          </button>
        </div>
      </header>

      {!state?.sky && <Credit km={g.rest?.km ?? 9999} holo={g.look.earth === "holo"} />}
      {!state?.sky && (state?.boxes || LENS.has(g.look.earth)) && <Where at={() => stage.current?.middle} />}

      <AnimatePresence>
        {at && at.layer !== "land" && <Point key="point" m={at} follow={state?.follow} onFollow={(id) => void client.call("globe.do", { what: "follow", name: id }).catch(() => undefined)} onClose={() => stage.current?.pin()} />}
        {at?.layer === "land" && (
          <motion.aside className="shop-part" key="land" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.2) }}>
            <b>{at.name}</b>
          </motion.aside>
        )}
      </AnimatePresence>

      <AnimatePresence>{!!state?.wall?.length && <Wall key="wall" all={state.wall} go={(m) => stage.current?.go({ lat: m.lat, lon: m.lon, km: 6 })} />}</AnimatePresence>

      <AnimatePresence>{state?.street && <StreetView key="street" s={state.street} />}</AnimatePresence>

      {!panel && <HandsCam to={() => stage.current} over={hands} flame={g.flame} how={HOW} extras={["twist", "fist", "swipe", "thumb", "home", "peace", "stop", "city"]} />}

      <footer className="shop-foot">
        <div className="shop-tools">
          <button className="shop-btn shop-icon" aria-pressed={spin} onClick={() => setSpin(!spin)} title={spin ? "Stop turning" : "Turn by itself"} aria-label="Turn by itself"><Rotate3d size={17} /></button>
          <button className="shop-btn shop-icon" onClick={() => stage.current?.reset()} title="The whole world" aria-label="The whole world"><Scan size={17} /></button>
          {known?.home && !state?.sky && <button className="shop-btn shop-icon" onClick={() => stage.current?.go({ lat: known.home!.lat, lon: known.home!.lon, km: 900 })} title={`To ${known.home.name}`} aria-label={`To ${known.home.name}`}><Locate size={17} /></button>}
        </div>
        <Ask quiet={!!state?.tour}>
          <AnimatePresence initial={false} mode="popLayout">
            {state?.tour && <Round key="tour" t={state.tour} />}
            {state?.time && !state.sky && <Replay key="time" stage={stage} time={state.time} layers={state.layers} level={g.level} />}
          </AnimatePresence>
        </Ask>
      </footer>

      <AnimatePresence>
        {panel && (
          <motion.aside className="shop-shelf globe-panel" key="panel" aria-label="Layers" initial={{ opacity: 0, x: 26 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 18 }} transition={{ duration: t(0.42), ease }}>
            <header>
              <b>Layers</b>
              <button className="mini" onClick={() => setPanel(false)} aria-label="Close"><X size={16} /></button>
            </header>
            <div className="globe-list">
              <section>
                <h2>How it looks</h2>
                <div className="globe-light globe-dress" role="radiogroup" aria-label="How it looks">
                  {DRESS.map(([id, word]) => <button key={id} role="radio" aria-checked={g.look.earth === id} onClick={() => change({ earth: id })}>{word}</button>)}
                </div>
                <Switch label="Boxes and figures" on={!!state?.boxes} onClick={() => void act(() => client.call("globe.do", { what: "boxes" }))} />
                <div className="globe-both">
                  <button onClick={() => void act(() => client.call("globe.do", { what: "context" }, 60_000))}>Everything here at once</button>
                  <button onClick={() => void act(() => client.call("globe.do", { what: "before" }))}>Back as it was</button>
                  <button onClick={() => void act(() => client.call("globe.do", { what: "tour" }, 60_000))}>{(g.rest?.km ?? 9999) < 400 ? "Show me round here" : "Tour of the wonders"}</button>
                  <button onClick={() => void act(() => client.call("globe.do", state?.time ? { what: "now" } : { what: "time", ago: 86400_000, speed: 1440 }))}>{state?.time ? "Back to now" : "Replay the last day"}</button>
                </div>
              </section>
              {GROUPS.map(([name, ids]) => (
                <section key={name}>
                  <h2>{name}</h2>
                  {ids.map((id) => <Switch key={id} label={label(id)} on={!!state?.layers.includes(id)} d={doing[id]} onClick={() => void act(() => client.call("globe.toggle", { layer: id, on: !state?.layers.includes(id) }))} />)}
                </section>
              ))}
              {state && (state.layers.length > 0 || state.pins.length > 0) && <button className="globe-clear" onClick={() => void act(() => client.call("globe.do", { what: "clear" }))}>Clear the globe</button>}
              <Areas all={state?.areas ?? []} go={(a) => stage.current?.go({ lat: a.lat, lon: a.lon, km: a.km * 2.9 })} />
              <Mine />
              <section>
                <h2>How much it may ask of this PC</h2>
                <div className="globe-light" role="radiogroup" aria-label="How much it may ask of this PC">
                  {LIGHT.map(([id, word]) => <button key={id} role="radio" aria-checked={g.look.globe === id} onClick={() => change({ globe: id })}>{word}</button>)}
                </div>
                <p className="globe-hint">{g.look.globe === "auto" ? `Now: ${LIGHT.find(([l]) => l === g.level)![1].toLowerCase()}. It steps down by itself when the picture gets choppy.` : "Light shows fewer things with simpler coasts, and refreshes less often."}</p>
              </section>
              {known && <FlightKey has={known.flight ?? ""} />}
              {known && <WindyKey has={known.windy ?? ""} />}
              {known && <ShipKey has={known.ships} />}
              <p className="globe-hint">{[...new Set(Object.values(doing).map((d) => d.from).filter(Boolean))].map((f) => f).join(", ") || "Every layer says here where it comes from."}</p>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Being shown round: where one is, what there is to know, and on to the next. */
function Round({ t: tour }: { t: { name: string; stops: Stop[]; at: number; held: boolean } }) {
  const s = tour.stops[tour.at]!;
  const tell = (what: string, more = {}) => void client.call("globe.do", { what, ...more }).catch(() => undefined);
  return (
    <motion.section className="globe-round" aria-label={`Tour of ${tour.name}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: t(0.4), ease }}>
      <header>
        <b>{s.name}</b>
        <small>{tour.at + 1} of {tour.stops.length}</small>
        <button className="mini" onClick={() => tell("back")} disabled={!tour.at} aria-label="The one before"><ChevronLeft size={17} /></button>
        <button className="mini" onClick={() => tell("hold", { on: !tour.held })} aria-label={tour.held ? "Go on" : "Wait here"}>{tour.held ? <Play size={15} /> : <Pause size={15} />}</button>
        <button className="mini" onClick={() => tell("next")} aria-label="The next one"><ChevronRight size={17} /></button>
        <button className="mini" onClick={() => tell("end")} aria-label="End the tour"><X size={16} /></button>
      </header>
      <p>{s.text}</p>
      {s.link && <button className="globe-source" onClick={() => void client.call("link.open", { url: s.link })}>From Wikipedia, CC BY-SA 4.0</button>}
      <i aria-hidden>{tour.stops.map((x, i) => <span key={x.name + i} data-on={i <= tour.at || undefined} />)}</i>
    </motion.section>
  );
}

const LENS = new Set(["thermal", "night", "crt"]);
/** Whose pictures and maps these are. Their licences ask for it. */
function Credit({ km, holo }: { km: number; holo: boolean }) {
  const of = [
    !holo && km < 4200 ? "Sentinel-2 cloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016 & 2017)" : "",
    !holo && km >= 700 ? "NASA Blue Marble, GIBS" : "",
    km < 700 ? "OpenFreeMap, OpenMapTiles, © OpenStreetMap contributors" : ""
  ].filter(Boolean);
  return of.length ? <p className="globe-credit">{of.join(". ")}</p> : null;
}

/** Where one looks and what time it is there, as on an instrument. */
function Where({ at }: { at: () => { lat: number; lon: number; km: number } | undefined }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  const v = at();
  if (!v) return null;
  const deg = (x: number, a: string, b: string) => `${Math.abs(x).toFixed(3)}° ${x < 0 ? b : a}`;
  return <p className="globe-where" aria-hidden><span>{deg(v.lat, "N", "S")} {deg(v.lon, "E", "W")}</span><span>{v.km < 10 ? v.km.toFixed(1) : Math.round(v.km).toLocaleString("en-US")} km across</span><span>{new Date().toISOString().slice(11, 19)} UTC</span></p>;
}

/** Up to six cameras side by side: live, or with a new picture now and then. */
function Wall({ all, go }: { all: Mark[]; go: (m: Mark) => void }) {
  return (
    <motion.section className="globe-wall" data-films={all.some((m) => m.film) || undefined} aria-label="Cameras" initial={{ opacity: 0, x: 22 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 14 }} transition={{ duration: t(0.4), ease }}>
      <header><b>{all.length === 1 ? "Camera" : `${all.length} cameras`}</b><button className="mini" onClick={() => void client.call("globe.do", { what: "wall" }).catch(() => undefined)} aria-label="Close the cameras"><X size={16} /></button></header>
      <div>{all.map((m, i) => <Eye key={m.id} m={m} wait={i * 180} go={go} />)}</div>
    </motion.section>
  );
}
function Eye({ m, wait, go }: { m: Mark; wait: number; go: (m: Mark) => void }) {
  const [p, setP] = useState<{ src?: string; at?: Date; wrong?: string }>({});
  // A film that does not come leaves the place to a picture.
  const [gone, setGone] = useState(false);
  const [big, setBig] = useState(false);
  const film = !gone ? m.film : undefined;
  useEffect(() => {
    if (film || !m.picture) return;
    let live = true;
    const get = () => void (document.hidden || client.call<string>("globe.picture", { url: m.picture }, 25_000).then((src) => live && setP({ src, at: new Date() }), (e: Error) => live && setP((o) => ({ ...o, wrong: e.message }))));
    const first = window.setTimeout(get, wait);
    const again = window.setInterval(get, 30_000);
    return () => ((live = false), window.clearTimeout(first), window.clearInterval(again));
  }, [m.id, !!film]);
  return (
    <figure data-big={big || undefined}>
      {film ? <Film film={film} name={m.name} onGone={() => setGone(true)} /> : p.src ? <img src={p.src} alt={`What the camera at ${m.name} sees`} /> : <span>{p.wrong || (gone && !m.picture) ? "This camera does not answer" : "Getting the picture"}</span>}
      <figcaption>
        <button onClick={() => go(m)} title="Go there on the globe">{m.name}</button>
        {film ? <b data-live={film.live || undefined}>{film.live ? "Live" : "Last day"}</b> : p.at && <time>{p.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>}
        <button className="mini" onClick={() => setBig(!big)} aria-pressed={big} aria-label={big ? "Smaller" : "Larger"} title={big ? "Smaller" : "Larger"}>{big ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
      </figcaption>
    </figure>
  );
}

function Switch({ label, on, d, onClick }: { label: string; on: boolean; d?: Going; onClick: () => void }) {
  return (
    <button className="globe-switch" role="switch" aria-checked={on} onClick={onClick}>
      <span>{label}</span>
      {on && <small>{d?.wrong ? "no answer" : d?.n ?? (d?.loading ? "loading" : "")}</small>}
      <i aria-hidden />
    </button>
  );
}

/** Where a plane comes from, where it goes, and how far it has come. */
function Trip({ m }: { m: Mark }) {
  // The airline's name comes from a second service, so only for the one that is looked at.
  const [airline, setAirline] = useState("");
  useEffect(() => {
    setAirline("");
    let live = true;
    const wait = window.setTimeout(() => void client.call<Mark["trip"]>("globe.trip", { call: m.call, lat: m.lat, lon: m.lon, fast: m.fast }, 15_000).then((r) => live && setAirline(r?.airline ?? ""), () => undefined), 250);
    return () => ((live = false), window.clearTimeout(wait));
  }, [m.id]);
  const { from, to, left } = m.trip!;
  const [gone, still] = [far(from, m), far(m, to)];
  return (
    <div className="trip">
      {airline && <p>{airline}</p>}
      <div className="trip-ends">
        <span><strong>{from.code}</strong>{from.name}</span>
        <span><strong>{to.code}</strong>{to.name}</span>
      </div>
      <i style={{ "--at": `${(gone / Math.max(1, gone + still)) * 100}%` } as React.CSSProperties} role="img" aria-label={`${Math.round((gone / Math.max(1, gone + still)) * 100)} percent of the way`} />
      <p className="trip-left">{Math.round(still).toLocaleString("en-US")} km to go{left ? `, lands around ${new Date(Date.now() + left * 60_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} your time` : ""}</p>
    </div>
  );
}

/** What is pointed at. A camera shows its picture, a station plays. */
function Point({ m, follow, onFollow, onClose }: { m: Mark; follow?: string; onFollow: (id?: string) => void; onClose: () => void }) {
  const [picture, setPicture] = useState<string>();
  const [wrong, setWrong] = useState("");
  const [gone, setGone] = useState(false);
  useEffect(() => setGone(false), [m.id]);
  useEffect(() => {
    setPicture(undefined);
    setWrong("");
    if (!m.picture || (m.film && !gone)) return;
    let live = true;
    const get = () => void client.call<string>("globe.picture", { url: m.picture }, 20_000).then((p) => live && setPicture(p), (e: Error) => live && setWrong(e.message));
    // Going past with the pointer is no reason to fetch.
    const first = window.setTimeout(get, 220);
    const again = window.setInterval(get, 30_000);
    return () => {
      live = false;
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, [m.id, gone]);
  const radio = useRadio();
  const play = radio?.id === m.id;
  const moves = /^[fos]:/.test(m.id);
  return (
    <motion.aside className="shop-part globe-point" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} transition={{ duration: t(0.3), ease }}>
      <b>{m.name}</b>
      {m.trip && <Trip m={m} />}
      <p>{m.info.startsWith(m.name) && /^[.,] /.test(m.info.slice(m.name.length)) ? m.info.charAt(m.name.length + 2).toUpperCase() + m.info.slice(m.name.length + 3) : m.info}</p>
      {m.film && !gone ? <Film key={m.id} film={m.film} name={m.name} onGone={() => setGone(true)} /> : m.picture && (picture ? <img src={picture} alt={`What the camera at ${m.name} sees`} /> : <span className="globe-wait">{wrong || "Getting the picture"}</span>)}
      {(m.sound || m.link || moves) && (
        <div>
          {m.sound && <button className="shop-btn" onClick={() => (play ? quiet() : listen({ id: m.id, name: m.name, url: m.sound! }))}>{play ? <VolumeX size={15} aria-hidden /> : <Volume2 size={15} aria-hidden />} {play ? "Stop" : "Listen"}</button>}
          {moves && <button className="shop-btn" aria-pressed={follow === m.id} onClick={() => onFollow(follow === m.id ? undefined : m.id)}>{follow === m.id ? "Let go" : "Follow"}</button>}
          {m.link && <button className="shop-btn" onClick={() => void client.call("link.open", { url: m.link })}><ExternalLink size={14} aria-hidden /> {m.film ? (m.film.kind === "windy" ? "On Windy" : "On YouTube") : "Read more"}</button>}
          <button className="shop-btn shop-icon" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
      )}
      {play && radio?.state === "failed" && <p>This station does not answer right now</p>}
      {!m.picture && wrong && <p>{wrong}</p>}
    </motion.aside>
  );
}

/** Parts of the map somebody marked. */
function Areas({ all, go }: { all: Area[]; go: (a: Area) => void }) {
  const act = useAct();
  const [name, setName] = useState("");
  return (
    <section>
      <h2>Marked areas</h2>
      {all.map((a) => (
        <div key={a.id} className="globe-area" data-colour={a.colour}>
          <button onClick={() => go(a)} title={a.note}>{a.name}<small>{a.km < 10 ? a.km.toFixed(1) : Math.round(a.km)} km around</small></button>
          <button className="mini" onClick={() => void act(() => client.call("globe.area", { what: "off", id: a.id }))} aria-label={`Take ${a.name} off the map`}><X size={14} /></button>
        </div>
      ))}
      <form className="globe-home" onSubmit={(e) => (e.preventDefault(), void act(() => client.call("globe.area", { name: name.trim() || undefined })).then(() => setName("")))}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name for what is in the middle now" aria-label="Name of the area" maxLength={40} />
        <button type="submit">Mark it</button>
      </form>
    </section>
  );
}

/** Home, people, trips, and what Jini looks out for. */
function Mine() {
  const act = useAct();
  const { data, reload } = useRpc(() => client.call<{ home?: string; people: { who: string; place: string }[]; trips: { id: string; to: string; when: string }[]; alerts: { id: string; name: string }[] }>("globe.mine"), [], ["globe.changed", "changed"]);
  const [home, setHome] = useState("");
  if (!data) return null;
  const away = (kind: string, id: string) => void act(() => client.call("globe.forget", { kind, id })).then(() => reload());
  const rows: [string, string, string, string][] = [...data.people.map((p): [string, string, string, string] => ["person", p.who, p.who, p.place]), ...data.trips.map((x): [string, string, string, string] => ["trip", x.id, `To ${x.to}`, x.when]), ...data.alerts.map((a): [string, string, string, string] => ["alert", a.id, a.name, "Jini tells you"])];
  return (
    <section>
      <h2>Yours</h2>
      <form className="globe-home" onSubmit={(e) => (e.preventDefault(), home.trim() && void act(() => client.call("globe.do", { what: "home", name: home.trim() })).then(() => (setHome(""), reload())))}>
        <input value={home} onChange={(e) => setHome(e.target.value)} placeholder={data.home ? `Home: ${data.home}` : "Which city do you live in?"} aria-label="Home city" maxLength={60} />
        <button disabled={!home.trim()}>Set</button>
      </form>
      {rows.map(([kind, id, name, more]) => (
        <p key={kind + id} className="globe-row"><span>{name}<small>{more}</small></span><button className="mini" onClick={() => away(kind, id)} aria-label={`Remove ${name}`} title="Remove"><X size={14} /></button></p>
      ))}
      {!rows.length && <p className="globe-hint">Say "my sister Priya lives in Pune", "I'm flying to Tokyo on Friday" or "tell me when the ISS comes over", and it shows up here.</p>}
    </section>
  );
}

function FlightKey({ has }: { has: string }) {
  const act = useAct();
  const [key, setKey] = useState("");
  const [now, setNow] = useState(has);
  const put = (k: string) => void act(() => client.call("globe.flightKey", { key: k }, 15_000), k ? "Your own key is used for flights from now on" : "The key is gone").then((ok) => ok && (setKey(""), setNow(k ? "set" : "")));
  return (
    <section>
      <h2>More flights</h2>
      {now ? (
        <p className="globe-row"><span>Your adsb.lol key is in use</span><button className="mini" onClick={() => put("")} aria-label="Remove the flight key"><X size={14} /></button></p>
      ) : (
        <>
          <form className="globe-home" onSubmit={(e) => (e.preventDefault(), key.trim() && put(key.trim()))}>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Key from adsb.lol" aria-label="adsb.lol key" autoComplete="off" />
            <button disabled={!key.trim()}>Set</button>
          </form>
          <p className="globe-hint">Flights need no key. Over some places, India among them, only one network hears well, and it answers a few hundred times a day. A free key makes that more: <button onClick={() => void client.call("link.open", { url: "https://www.adsb.lol/docs/open-data/api" })}>how to get one</button>.</p>
        </>
      )}
    </section>
  );
}

function WindyKey({ has }: { has: string }) {
  const act = useAct();
  const [key, setKey] = useState("");
  const [now, setNow] = useState(has);
  const put = (k: string) => void act(() => client.call("globe.windyKey", { key: k }, 15_000), k ? "Windy's webcams are in from now on" : "The key is gone").then((ok) => ok && (setKey(""), setNow(k ? "set" : "")));
  return (
    <section>
      <h2>More webcams</h2>
      {now ? (
        <p className="globe-row"><span>Your Windy key is in use</span><button className="mini" onClick={() => put("")} aria-label="Remove the Windy key"><X size={14} /></button></p>
      ) : (
        <>
          <form className="globe-home" onSubmit={(e) => (e.preventDefault(), key.trim() && put(key.trim()))}>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Key from Windy" aria-label="Windy webcams key" autoComplete="off" />
            <button disabled={!key.trim()}>Set</button>
          </form>
          <p className="globe-hint">Live video from YouTube and from California works without one. A free Windy key adds webcams all over the world: <button onClick={() => void client.call("link.open", { url: "https://api.windy.com/keys" })}>get one</button>.</p>
        </>
      )}
    </section>
  );
}

function ShipKey({ has }: { has: string }) {
  const act = useAct();
  const [key, setKey] = useState("");
  const [now, setNow] = useState(has);
  const put = (k: string) => void act(() => client.call("globe.shipKey", { key: k }), k ? "Ships from everywhere from now on" : "The key is gone").then((ok) => ok && (setKey(""), setNow(k ? "set" : "")));
  return (
    <section>
      <h2>Ships of the whole world</h2>
      {now ? (
        <p className="globe-row"><span>Your aisstream.io key is in use</span><button className="mini" onClick={() => put("")} aria-label="Remove the key"><X size={14} /></button></p>
      ) : (
        <>
          <form className="globe-home" onSubmit={(e) => (e.preventDefault(), key.trim() && put(key.trim()))}>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Key from aisstream.io" aria-label="aisstream.io key" autoComplete="off" />
            <button disabled={!key.trim()}>Set</button>
          </form>
          <p className="globe-hint">Without one Jini shows the Baltic Sea. The key is free: <button onClick={() => void client.call("link.open", { url: "https://aisstream.io" })}>get one</button>.</p>
        </>
      )}
    </section>
  );
}

/** The same chat as everywhere, right under the globe. */
function Ask({ quiet, children }: { quiet: boolean; children?: React.ReactNode }) {
  const v = voice.useVoice();
  const talking = v.state !== "off" && v.mode === "talk";
  const { chat, current } = chats.useChats();
  const [text, setText] = useState("");
  const [mine, setMine] = useState("");
  // Asked from somewhere else on this screen: the answer belongs here as well.
  useEffect(() => {
    const on = () => setMine(current);
    window.addEventListener("jini-asked", on);
    return () => window.removeEventListener("jini-asked", on);
  }, [current]);
  const [idea] = useState(() => TRY[Math.floor(Math.random() * TRY.length)]!);
  const step = chat.live?.items.filter((i) => i.kind === "tool" && i.status === "running").at(-1);
  const says = chat.live ? (step?.kind === "tool" ? stepWords(step) : chat.live.text.trim().split("\n").at(-1)?.slice(-140) || "Looking") : mine === current ? chat.lines.at(-1)?.role !== "you" && chat.lines.at(-1)?.text.trim() : "";
  const talk = () => {
    if (v.setup?.state !== "ready") go("home");
    window.dispatchEvent(new CustomEvent("voice-ready", { detail: "talk" }));
  };
  const send = () => {
    const q = text.trim();
    if (!q) return;
    setMine(current);
    setText("");
    void chats.send(q);
  };
  return (
    <div className="shop-ask">
      <AnimatePresence initial={false}>
        {says && !talking && !(quiet && !chat.live) && (
          <motion.div key="says" className="shop-says" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: t(0.36), ease }}>
            <Echo size={22} mood={chat.live ? "thinking" : "idle"} />
            <p>{says}</p>
            {!chat.live && <button className="mini" onClick={() => setMine("")} aria-label="Hide"><X size={14} /></button>}
          </motion.div>
        )}
      </AnimatePresence>
      {children}
      <VoiceTrouble />
      {talking ? <VoiceBar /> : (
        <form onSubmit={(e) => (e.preventDefault(), send())}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Try "${idea}"`} aria-label="Ask about the world" maxLength={2000} />
          {chat.live ? (
            <button type="button" className="shop-go" onClick={() => void chats.stop()} aria-label="Stop"><Square size={13} fill="currentColor" /></button>
          ) : !text.trim() ? (
            <button type="button" className="shop-go" onClick={talk} onPointerEnter={voice.warm} aria-label="Talk" title="Talk, and point at what you mean"><AudioLines size={17} strokeWidth={2} /></button>
          ) : (
            <button className="shop-go" aria-label="Send"><ArrowUp size={17} strokeWidth={2.2} /></button>
          )}
        </form>
      )}
    </div>
  );
}
