import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Hand, SlidersHorizontal, X } from "lucide-react";
import { change, t, useLook } from "../look";
import type { Doing, Extra, Hands3D } from "../workshop/gestures";
import { HandLight, watchHands, type Speed, type Watching } from "../workshop/hands";
import { numbers, verdict } from "../workshop/speed";
import { ease } from "./Page";

/** The extra movements in words. All are off at the start: Jini should not have to guess between thirty. */
export const MOVES: Record<Extra, [string, string]> = {
  twist: ["Twist while pinching", "tilts it"],
  fist: ["Make a fist and move", "moves it over the screen"],
  swipe: ["Swipe an open hand", "the next one"],
  thumb: ["Thumb up", "keeps a picture"],
  home: ["Palms together", "back to the start"],
  peace: ["Peace sign", "real or hologram"],
  stop: ["Hold up an open palm", "stops it turning"],
  city: ["Pinch a place", "flies there"]
};

/** The webcam, only while it is switched on here, and with a sign that it is. */
export function HandsCam({ to, over, flame, how, extras }: { to: () => (Hands3D & { watch(on: boolean): void }) | undefined; over: RefObject<HTMLCanvasElement | null>; flame: string; how: [Doing, string, string][]; extras: Extra[] }) {
  const [on, setOn] = useState<"off" | "starting" | "on">("off");
  const [wrong, setWrong] = useState("");
  const [doing, setDoing] = useState<Doing>("");
  const [seen, setSeen] = useState(false);
  const [more, setMore] = useState(false);
  const mine = useLook().gestures;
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
    to()?.watch(false);
    over.current?.parentElement?.classList.remove("shop-watched");
    setOn("off");
    setSeen(false);
    setSpeed(undefined);
  }, [light, over]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      watching.current?.stop();
      watching.current = undefined;
      light.stop();
    };
  }, []);
  const live = extras.filter((e) => mine.includes(e));
  useEffect(() => watching.current?.extras(live), [live.join(), on]);
  const start = async () => {
    const stage = to();
    if (!stage) return;
    setWrong("");
    setOn("starting");
    try {
      const w = await watchHands(
        stage,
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
      stage.watch(true);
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
            {more ? (
              <fieldset className="shop-moves">
                <legend>More movements</legend>
                {extras.map((e) => (
                  <label key={e}>
                    <input type="checkbox" checked={mine.includes(e)} onChange={() => change({ gestures: mine.includes(e) ? mine.filter((x) => x !== e) : [...mine, e] })} />
                    <span><b>{MOVES[e][0]}</b> {MOVES[e][1]}</span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <ul>
                {how.map(([id, what, does]) => (
                  <li key={id} className={doing === id ? "on" : ""}><b>{what}</b> {does}</li>
                ))}
                {live.map((e) => <li key={e} className={doing === "move" && e === "fist" ? "on" : ""}><b>{MOVES[e][0]}</b> {MOVES[e][1]}</li>)}
              </ul>
            )}
            <button className="shop-more" onClick={() => setMore(!more)} aria-expanded={more}>
              <SlidersHorizontal size={13} aria-hidden /> {more ? "Done" : "Choose more movements"}
            </button>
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
