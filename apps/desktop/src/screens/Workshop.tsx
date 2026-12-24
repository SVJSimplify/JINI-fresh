import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, AudioLines, Box, FileUp, Hand, LayoutGrid, Rotate3d, Scan, Square, Trash2, Undo2, X } from "lucide-react";
import { client } from "../api";
import * as chats from "../chat";
import { Echo } from "../components/Echo";
import { VoiceBar, VoiceTrouble } from "../components/Voice";
import { ease, Offline } from "../components/Page";
import { useAct, useOnline, useReducedMotion, useRpc } from "../hooks";
import { blend, paint, t, useLight, useLook } from "../look";
import { go } from "../nav";
import * as voice from "../voice";
import { stepWords } from "../words";
import type { Doing } from "../workshop/gestures";
import { HandLight, watchHands, type Speed, type Watching } from "../workshop/hands";
import { numbers, verdict } from "../workshop/speed";
import { Labels } from "../workshop/labels";
import { done, keepThumb, thumb, useWanted } from "../workshop/now";
import type { Model } from "../workshop/shape";
import type { Stage } from "../workshop/stage";

interface Item {
  id: string;
  name: string;
  about?: string;
  kind: "parts" | "file";
  at: number;
  starter?: boolean;
  parts?: number;
}
type Whole = Item & { model?: Model };
interface Tripo {
  on: boolean;
  key: string;
  keyUrl: string;
  credits?: number;
}

const PICTURES = import.meta.glob<string>("../assets/workshop/*.webp", { eager: true, query: "?url", import: "default" });
const pictureOf = (i: Item) => (i.starter ? PICTURES[`../assets/workshop/${i.id}.webp`] : thumb(i.id, i.at));
const HOW: [Doing, string, string][] = [
  ["turn", "Pinch and move", "turns it"],
  ["zoom", "Two pinches", "closer, further, tilt"],
  ["pull", "Open hands apart", "to pieces. Palms together: whole"],
  ["take", "Pinch a piece", "takes it out"]
];

/** Anything in three dimensions: built by Jini, turned by mouse or by hand, and taken apart. */
export function Workshop() {
  const online = useOnline();
  const act = useAct();
  const look = useLook();
  const light = useLight();
  const still = useReducedMotion();
  // In a light window the colours are made for white. In here it is dark.
  const [flame, flame2] = useMemo(() => ["--flame", "--flame2"].map((k) => (light ? blend(paint(look).vars[k]!, "#ffffff", 0.42) : paint(look).vars[k]!)), [look, light]) as [string, string];
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage>(undefined);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const [item, setItem] = useState<Whole | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"real" | "holo">(() => (localStorage.getItem("workshop.look") === "real" ? "real" : "holo"));
  const [apart, setApart] = useState(0);
  const [spin, setSpin] = useState(true);
  const [part, setPart] = useState<{ name: string; note?: string } | null>(null);
  /** The part that "this" means until another one is picked. */
  const [pick, setPick] = useState<{ name: string; note?: string } | null>(null);
  const [shelf, setShelf] = useState(false);
  const list = useRpc(() => client.call<{ items: Item[]; current?: string }>("workshop.list"), [], ["workshop.changed"]);
  const wanted = useWanted();
  const tripo = useRpc(() => client.call<Tripo>("sculpt.status"), [], ["workshop.changed"]);

  useEffect(() => {
    let live = true;
    const labels = new Labels(marks.current!);
    void import("../workshop/stage")
      .then(({ Stage }) => {
        if (!live) return;
        stage.current = new Stage(canvas.current!, { onPoint: setPart, onPick: setPick, onTags: (x) => labels.put(x), onApart: (v) => setApart(v) });
        setReady(true);
      })
      .catch(() => live && setBroken(true));
    return () => {
      live = false;
      stage.current?.close();
      stage.current = undefined;
      labels.clear();
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const c = canvas.current!;
    const fit = () => stage.current?.resize(c.clientWidth, c.clientHeight, c.clientWidth > 1080 ? 90 : 140);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, [ready]);

  useEffect(() => {
    stage.current?.paint({ flame, flame2, ground: look.ground, moves: !still, light });
  }, [ready, look, flame, flame2, light, still]);

  useEffect(() => {
    stage.current?.setLook(mode);
    try {
      localStorage.setItem("workshop.look", mode);
    } catch {
      /* only a convenience */
    }
  }, [mode, ready]);
  useEffect(() => stage.current?.setSpin(spin), [spin, ready]);

  const shown = useRef("");
  const put = useCallback(
    async (id: string, flash?: string[]) => {
      const s = stage.current;
      if (!s) return;
      const k = await client.call<Whole | null>("workshop.get", { id });
      if (!k) throw new Error("That model is not there any more");
      const now = `${k.id}.${k.at}`;
      if (shown.current === now) return;
      // A new colour is there before anybody could read that it is on its way.
      if (!flash) setLoading(true);
      try {
        let r;
        if (k.model) r = await s.show(k.model, flash);
        else {
          const f = await client.call<string | null>("workshop.file", { id });
          if (!f) throw new Error("The file of that model is not there any more");
          r = await s.showFile(Uint8Array.from(atob(f), (c) => c.charCodeAt(0)).buffer);
        }
        // Another one was asked for in the meantime.
        if (!r || stage.current !== s) return;
        shown.current = now;
        setItem(k);
        if (!flash) (setPart(null), setPick(null));
        void client.call("workshop.at", { id }).catch(() => undefined);
        // Whoever built it cannot see this window, so it gets a picture.
        const look = () => {
          const picture = s.picture();
          void client.call("workshop.seen", { id, picture, ...r }).catch(() => undefined);
          if (picture && !k.starter) void keepThumb(k.id, k.at, picture).catch(() => undefined);
        };
        // Taking the picture stops the view for a blink. After a change it waits until the change has been seen.
        if (flash) window.setTimeout(() => stage.current === s && shown.current === now && look(), 1600);
        else look();
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // The first one: what was asked for, what was there last, or the engine.
  const began = useRef(false);
  useEffect(() => {
    if (!ready || !list.data || began.current) return;
    began.current = true;
    if (!wanted) void act(() => put(list.data!.current ?? list.data!.items[0]?.id ?? "jet-engine"));
  }, [ready, list.data, wanted, put, act]);

  useEffect(() => {
    if (!ready || !wanted) return;
    void act(async () => {
      await put(wanted.id, wanted.flash);
      done();
      const s = stage.current;
      if (!s) return;
      if (wanted.look) setMode(wanted.look);
      if (wanted.explode !== undefined) s.explode(wanted.explode, false, true);
      if (wanted.spin !== undefined) setSpin(wanted.spin);
      if (wanted.part) s.point(wanted.part);
    });
  }, [ready, wanted, put, act]);

  // Jini has to know what is meant by "this": what is pointed at, or what was picked.
  const about = part?.name ?? pick?.name;
  useEffect(() => {
    if (!item || !online) return;
    const timer = window.setTimeout(() => void client.call("workshop.point", { id: item.id, part: about }).catch(() => undefined), 70);
    return () => window.clearTimeout(timer);
  }, [item, about, online]);
  useEffect(() => () => void client.call("workshop.point", {}).catch(() => undefined), []);

  const bring = (f?: File) =>
    f &&
    act(async () => {
      const bytes = new Uint8Array(await f.arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      const k = await client.call<Item>("workshop.bring", { name: f.name, data: btoa(text) }, 120000);
      await put(k.id);
    });

  if (!online) return <div className="page"><Offline /></div>;
  return (
    <div className={`shop shop-${mode}`} style={{ "--flame": flame, "--flame2": flame2, "--lamp": flame === flame2 ? flame : `linear-gradient(110deg, ${flame}, ${flame2})`, "--on-flame": light ? "#0b120d" : undefined } as React.CSSProperties} onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void bring(e.dataTransfer.files[0]))}>
      <canvas ref={canvas} className="shop-canvas" aria-label={item ? `${item.name}, in 3D` : "Workshop"} />
      <canvas ref={over} className="shop-hands" aria-hidden />
      <div ref={marks} className="shop-marks" aria-hidden />
      {broken && <p className="shop-sorry">This PC's graphics driver does not give Jini a 3D picture. Updating it usually helps.</p>}

      <header className="shop-head">
        <AnimatePresence mode="wait">
          {item && (
            <motion.div key={item.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: t(0.5), ease }}>
              <h1>{item.name}</h1>
              {item.about && <p>{item.about}</p>}
            </motion.div>
          )}
        </AnimatePresence>
        <div className="shop-acts">
          <div className="shop-two" role="radiogroup" aria-label="How it is drawn">
            {(["real", "holo"] as const).map((m) => (
              <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
                {mode === m && <motion.span layoutId="shop-two" className="shop-two-on" transition={{ duration: t(0.36), ease }} />}
                <span>{m === "real" ? "Real" : "Hologram"}</span>
              </button>
            ))}
          </div>
          <button className="shop-btn" onClick={() => setShelf(!shelf)} aria-expanded={shelf}>
            <LayoutGrid size={16} aria-hidden /> Models
          </button>
        </div>
      </header>

      <AnimatePresence>
        {(part ?? pick) && (
          <motion.aside className="shop-part" key="part" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} transition={{ duration: t(0.3), ease }}>
            <b>{(part ?? pick)!.name}</b>
            {(part ?? pick)!.note && <p>{(part ?? pick)!.note}</p>}
          </motion.aside>
        )}
      </AnimatePresence>

      <Watch stage={stage} over={over} flame={flame} />

      <footer className="shop-foot">
        <div className="shop-tools">
          <label className="shop-apart">
            <span>Take apart</span>
            <input type="range" min={0} max={1} step={0.01} value={apart} onChange={(e) => stage.current?.explode(+e.target.value, false, true)} style={{ "--at": `${apart * 100}%` } as React.CSSProperties} aria-label="Take apart" />
          </label>
          <button className="shop-btn shop-icon" aria-pressed={spin} onClick={() => setSpin(!spin)} title={spin ? "Stop turning" : "Turn by itself"} aria-label="Turn by itself"><Rotate3d size={17} /></button>
          <button className="shop-btn shop-icon" onClick={() => stage.current?.reset()} title="Back to the start (double-click)" aria-label="Back to the start"><Scan size={17} /></button>
          {item && !item.starter && item.kind === "parts" && (
            <button className="shop-btn shop-icon" onClick={() => void act(async () => { const was = await client.call<Item | null>("workshop.back", { id: item.id }); if (!was) throw new Error("There is no earlier version since Jini started"); await put(item.id); })} title="Take the last change back" aria-label="Take the last change back"><Undo2 size={17} /></button>
          )}
        </div>
        <Ask item={item} loading={loading} tripo={!!tripo.data?.on} pick={pick?.name} onUnpick={() => stage.current?.pin()} />
      </footer>

      <AnimatePresence>
        {shelf && (
          <motion.aside className="shop-shelf" key="shelf" aria-label="Models" initial={{ opacity: 0, x: 26 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 18 }} transition={{ duration: t(0.42), ease }}>
            <header>
              <b>Models</b>
              <button className="mini" onClick={() => setShelf(false)} aria-label="Close"><X size={16} /></button>
            </header>
            <ul>
              {(list.data?.items ?? []).map((i) => (
                <li key={i.id} className={item?.id === i.id ? "on" : ""}>
                  <button onClick={() => void act(() => put(i.id))}>
                    {pictureOf(i) ? <img src={pictureOf(i)} alt="" /> : <span className="shop-tile"><Box size={26} strokeWidth={1.2} aria-hidden /></span>}
                    <b>{i.name}</b>
                  </button>
                  {!i.starter && <button className="mini" onClick={() => void act(() => client.call("workshop.remove", { id: i.id }), `Removed ${i.name}`)} aria-label={`Remove ${i.name}`} title="Remove"><Trash2 size={14} /></button>}
                </li>
              ))}
            </ul>
            {tripo.data && <TripoKey s={tripo.data} />}
            <label className="shop-bring">
              <FileUp size={16} aria-hidden /> Open a .glb file
              <input type="file" accept=".glb" onChange={(e) => (void bring(e.target.files?.[0]), (e.target.value = ""))} />
            </label>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

// ------------------------------------------------------------ asking

const IDEAS = ["a mechanical keyboard", "a human heart", "a sports car from the sixties", "a lighthouse on a rock", "a robot arm", "a grand piano", "a space station", "a violin"];

const WAYS = { change: ["Change", "Changes this model"], new: ["New", "Builds it from parts. Costs nothing extra and comes apart"], sculpt: ["Tripo", "Sculpted by Tripo in one piece. Uses your credits there"] } as const;

/** Says what to build, or what should be different. It goes to the same chat as everything else. */
/** Words about what is there already, in whatever mode the box is. */
const ABOUT_IT = /^(?:(?:please|can you|could you|jini|now)[, ]+)*(?:what|why|how|make (?:this|that|it|the)|paint|colou?r|turn (?:this|that|it|the)|take|pull|put|show (?:it|this)|remove|delete|undo|spin|stop|explode|explain|tell me)\b/i;

function Ask({ item, loading, tripo, pick, onUnpick }: { item: Whole | null; loading: boolean; tripo: boolean; pick?: string; onUnpick: () => void }) {
  const v = voice.useVoice();
  const talking = v.state !== "off" && v.mode === "talk";
  const { chat, current } = chats.useChats();
  const [text, setText] = useState("");
  const [how, setHow] = useState<"change" | "new" | "sculpt">("new");
  const fresh = how !== "change";
  const [mine, setMine] = useState("");
  const [idea] = useState(() => IDEAS[Math.floor(Math.random() * IDEAS.length)]!);
  // Its own model is what one goes on working on.
  const own = !!item && !item.starter && item.kind === "parts";
  useEffect(() => setHow((h) => (own ? "change" : h === "sculpt" ? h : "new")), [item, own]);
  const ways = [...(own ? (["change"] as const) : []), "new" as const, ...(tripo ? (["sculpt"] as const) : [])];
  const step = chat.live?.items.filter((i) => i.kind === "tool" && i.status === "running").at(-1);
  const says = chat.live ? (step?.kind === "tool" ? stepWords(step) : chat.live.text.trim().split("\n").at(-1)?.slice(-140) || "Thinking about it") : mine === current ? chat.lines.at(-1)?.role !== "you" && chat.lines.at(-1)?.text.trim() : "";
  const talk = () => {
    // Setting the voice up needs the whole window.
    if (v.setup?.state !== "ready") go("home");
    window.dispatchEvent(new CustomEvent("voice-ready", { detail: "talk" }));
  };
  const send = () => {
    const q = text.trim();
    if (!q) return;
    setMine(current);
    setText("");
    void chats.send(item && how !== "sculpt" && (pick || !fresh || ABOUT_IT.test(q)) ? q : how === "sculpt" ? `Have Tripo sculpt this for the 3D workshop: ${q}` : `Build this in the 3D workshop: ${q}`);
  };
  return (
    <div className="shop-ask">
      <AnimatePresence initial={false}>
        {(says || loading) && !talking && (
          <motion.div key="says" className="shop-says" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: t(0.36), ease }}>
            <Echo size={22} mood={chat.live ? "thinking" : "idle"} />
            <p>{says || "Setting it up"}</p>
            {!chat.live && says && <button className="mini" onClick={() => setMine("")} aria-label="Hide"><X size={14} /></button>}
          </motion.div>
        )}
      </AnimatePresence>
      <VoiceTrouble />
      {talking ? <VoiceBar /> : (
      <form onSubmit={(e) => (e.preventDefault(), send())}>
        {pick && <button type="button" className="shop-kind shop-pick" onClick={onUnpick} title="This is what you talk about. Press to let go of it">{pick}<X size={12} aria-hidden /></button>}
        {!pick && ways.length > 1 && (
          <button type="button" className="shop-kind" onClick={() => setHow(ways[(ways.indexOf(how) + 1) % ways.length]!)} title={`${WAYS[how][1]}. Press for: ${WAYS[ways[(ways.indexOf(how) + 1) % ways.length]!][0]}`}>{WAYS[how][0]}</button>
        )}
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={pick ? "Make this red, or what does this do?" : how === "sculpt" ? "A small green dragon, sitting" : fresh ? `Build me ${idea}` : `What should be different about it?`} aria-label={fresh ? "What to build" : "What to change"} maxLength={2000} />
        {chat.live ? (
          <button type="button" className="shop-go" onClick={() => void chats.stop()} aria-label="Stop"><Square size={13} fill="currentColor" /></button>
        ) : !text.trim() ? (
          <button type="button" className="shop-go" onClick={talk} onPointerEnter={voice.warm} aria-label="Talk" title="Talk, and point at what you mean"><AudioLines size={17} strokeWidth={2} /></button>
        ) : (
          <button className="shop-go" disabled={!text.trim()} aria-label="Send"><ArrowUp size={17} strokeWidth={2.2} /></button>
        )}
      </form>
      )}
    </div>
  );
}

/** An extra for animals, people and other soft shapes, on the person's own account. */
function TripoKey({ s }: { s: Tripo }) {
  const act = useAct();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  if (s.on)
    return (
      <p className="shop-tripo">
        <span>Tripo is connected{s.credits !== undefined ? `, ${Math.round(s.credits)} credits` : ""}</span>
        <button onClick={() => void act(() => client.call("sculpt.forget"), "The Tripo key is gone")}>Forget the key</button>
      </p>
    );
  if (!open)
    return (
      <p className="shop-tripo">
        <span>Dragons and faces come out better with Tripo</span>
        <button onClick={() => setOpen(true)}>Connect</button>
      </p>
    );
  return (
    <form
      className="shop-key"
      onSubmit={(e) => {
        e.preventDefault();
        if (!key.trim() || busy) return;
        setBusy(true);
        void act(() => client.call("sculpt.connect", { key: key.trim() }, 40000), "Tripo is connected").then((ok) => (setBusy(false), ok && (setKey(""), setOpen(false))));
      }}
    >
      <p>Tripo turns a sentence into one finished shape. Each one uses credits on your account there, and Jini asks you before it starts. What you describe is sent to Tripo.</p>
      <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste your Tripo key" aria-label="Tripo key" autoComplete="off" autoFocus />
      <div>
        <button type="button" onClick={() => void client.call("link.open", { url: s.keyUrl })}>Get a key</button>
        <button type="submit" disabled={!key.trim() || busy}>{busy ? "Trying it out" : "Connect"}</button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------- hands

/** The webcam, only while it is switched on here, and with a sign that it is. */
function Watch({ stage, over, flame }: { flame: string; stage: React.RefObject<Stage | undefined>; over: React.RefObject<HTMLCanvasElement | null> }) {
  const [on, setOn] = useState<"off" | "starting" | "on">("off");
  const [wrong, setWrong] = useState("");
  const [doing, setDoing] = useState<Doing>("");
  const [seen, setSeen] = useState(false);
  const watching = useRef<Watching>(undefined);
  const video = useRef<HTMLVideoElement>(null);
  const alive = useRef(true);
  const [speed, setSpeed] = useState<Speed>();
  const told = useRef(0);
  const [light] = useState(() => new HandLight(() => over.current));
  light.colour = flame;
  const stop = useCallback(() => {
    watching.current?.stop();
    watching.current = undefined;
    light.stop();
    stage.current?.watch(false);
    over.current?.parentElement?.classList.remove("shop-watched");
    setOn("off");
    setSeen(false);
    setSpeed(undefined);
  }, [light, stage, over]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      watching.current?.stop();
      watching.current = undefined;
      light.stop();
    };
  }, []);
  const start = async () => {
    if (!stage.current) return;
    setWrong("");
    setOn("starting");
    try {
      const w = await watchHands(
        stage.current,
        ({ hands, doing, speed }) => {
          light.put(hands);
          // Numbers that change thirty times a second say nothing, and drawing them costs time.
          if (performance.now() - told.current > 700) (told.current = performance.now()), setSpeed(speed);
          setDoing(doing);
          setSeen(hands.length > 0);
        },
        (why) => (setWrong(why), stop())
      );
      // Gone to another screen while the camera was starting.
      if (!alive.current) return w.stop();
      watching.current = w;
      stage.current?.watch(true);
      over.current?.parentElement?.classList.add("shop-watched");
      setOn("on");
    } catch (e) {
      if (alive.current) (setWrong((e as Error).message), setOn("off"));
    }
  };
  useEffect(() => {
    if (on === "on" && video.current && watching.current) (video.current.srcObject = watching.current.stream), void video.current.play().catch(() => undefined);
  }, [on]);
  return (
    <div className="shop-watch">
      <AnimatePresence initial={false} mode="popLayout">
        {on === "on" ? (
          <motion.div key="on" className="shop-cam" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: t(0.42), ease }}>
            <div className="shop-eye">
              <video ref={video} muted playsInline aria-label="What the camera sees" />
              <span><i /> Camera on</span>
              <button className="mini" onClick={stop} aria-label="Switch the camera off" title="Switch the camera off"><X size={15} /></button>
            </div>
            <ul>
              {HOW.map(([id, what, does]) => (
                <li key={id} className={doing === id ? "on" : ""}><b>{what}</b> {does}</li>
              ))}
            </ul>
            {!seen || !speed ? <p>Hold a hand up to the camera</p> : <p className={verdict(speed).ok ? "" : "warn"}>{verdict(speed).says}</p>}
            {speed && <small>{numbers(speed)}</small>}
          </motion.div>
        ) : (
          <motion.button key="off" className="shop-btn shop-hand" onClick={() => void start()} disabled={on === "starting"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Hand size={16} aria-hidden /> {on === "starting" ? "Getting ready" : "Use your hands"}
          </motion.button>
        )}
      </AnimatePresence>
      {wrong && <p className="shop-wrong" role="alert">{wrong}</p>}
    </div>
  );
}
