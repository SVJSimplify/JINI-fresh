import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, MousePointer2, RotateCw } from "lucide-react";
import { client } from "../api";
import { plain, useCoreEvent, useOnline } from "../hooks";
import { t } from "../look";
import { ease } from "./Page";

/** A page in Jini's own browser, as it is right now. The person can take it over: then mouse and keys go to the page. */
export function LivePage({ id, page, url, held, big }: { id: string; page: string; url: string; held: boolean; big: boolean }) {
  const online = useOnline();
  const by = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  /** How big the page is, in its own measure. */
  const size = useRef({ width: 1280, height: 800 });
  const [seen, setSeen] = useState(false);
  const [doing, setDoing] = useState<{ say: string; x?: number; y?: number; n: number }>({ say: "", n: 0 });
  const [address, setAddress] = useState<string>();
  const [problem, setProblem] = useState<string>();

  useCoreEvent((e) => {
    if (e.key !== page) return;
    if (e.type === "page.frame") {
      size.current = { width: Number(e.width), height: Number(e.height) };
      const c = canvas.current;
      const img = new Image();
      img.onload = () => {
        if (!c) return;
        if (c.width !== img.width) c.width = img.width;
        if (c.height !== img.height) c.height = img.height;
        c.getContext("2d")?.drawImage(img, 0, 0);
        setSeen(true);
      };
      img.src = `data:image/jpeg;base64,${String(e.jpeg)}`;
    } else if (e.type === "page.doing") {
      const at = typeof e.x === "number" ? { x: ((e.x as number) / size.current.width) * 100, y: ((e.y as number) / size.current.height) * 100 } : {};
      setDoing((d) => ({ ...d, ...at, ...(typeof e.say === "string" ? { say: e.say } : {}), n: "x" in at ? d.n + 1 : d.n }));
    }
  });
  useEffect(() => {
    if (!online) return;
    const look = () => void client.call("page.watch", { key: page, by, on: !document.hidden, big }).catch(() => undefined);
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      void client.call("page.watch", { key: page, by, on: false }).catch(() => undefined);
    };
  }, [online, page, big]);
  useEffect(() => {
    setAddress(undefined);
    setProblem(undefined);
    if (held) keys.current?.focus({ preventScroll: true });
  }, [held, url]);

  const hand = (h: object) => void client.call("page.hand", { key: page, hand: h }).then(() => setProblem(undefined), (e) => setProblem(plain(e)));
  const spot = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * size.current.width, y: ((e.clientY - b.top) / b.height) * size.current.height };
  };
  const mods = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const moved = useRef(0);
  const mouse = (type: "move" | "down" | "up") => (e: PointerEvent) => {
    if (type === "move" && performance.now() - moved.current < 40) return;
    moved.current = performance.now();
    if (type === "down") (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const button = type === "move" ? (e.buttons & 1 ? "left" : "none") : (["left", "middle", "right"] as const)[e.button] ?? "none";
    hand({ do: "mouse", type, ...spot(e), button, clicks: type === "move" ? 0 : Math.max(1, clicks.current), mods: mods(e) });
  };
  // Two quick presses at one spot are a double click, three mark a line.
  const clicks = useRef(0);
  const last = useRef({ at: 0, x: 0, y: 0 });
  const count = (e: PointerEvent) => {
    const l = last.current;
    clicks.current = e.timeStamp - l.at < 400 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 5 ? (clicks.current % 3) + 1 : 1;
    last.current = { at: e.timeStamp, x: e.clientX, y: e.clientY };
  };
  const wheel = (e: WheelEvent) => hand({ do: "wheel", ...spot(e), dx: e.deltaX, dy: e.deltaY });
  const key = (type: "down" | "up") => (e: KeyboardEvent) => {
    // Words that are put together by a keyboard for another script come as text when they are finished.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const paste = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v";
    if (paste) return;
    e.preventDefault();
    e.stopPropagation();
    const text = e.key === "Enter" ? "\r" : e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined;
    hand({ do: "key", type, key: e.key, code: e.code, vk: e.keyCode, text, mods: mods(e) });
  };
  const text = (s: string) => s && hand({ do: "text", text: s });
  const act = (what: "take" | "give") => void client.call("cards.act", { id, act: what }).catch((e) => setProblem(plain(e)));
  const shown = url.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "");
  return (
    <div className={`peek${held ? " peek-held" : ""}`}>
      {held && (
        <form
          className="peek-bar"
          onSubmit={(e) => {
            e.preventDefault();
            const to = (address ?? url).trim();
            // Words instead of an address: look them up.
            hand({ do: "go", url: /^https?:\/\//i.test(to) || (/^\S+\.\S+$/.test(to) && !/\s/.test(to)) ? to : `https://duckduckgo.com/?q=${encodeURIComponent(to)}` });
            keys.current?.focus({ preventScroll: true });
          }}
        >
          <button type="button" aria-label="Back" title="Back" onClick={() => hand({ do: "back" })}>
            <ArrowLeft size={16} aria-hidden />
          </button>
          <button type="button" aria-label="Forward" title="Forward" onClick={() => hand({ do: "forward" })}>
            <ArrowRight size={16} aria-hidden />
          </button>
          <button type="button" aria-label="Load again" title="Load again" onClick={() => hand({ do: "reload" })}>
            <RotateCw size={14} aria-hidden />
          </button>
          <input aria-label="Address" spellCheck={false} value={address ?? shown} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setAddress(e.target.value)} />
        </form>
      )}
      <div className="peek-page">
        <div className="peek-frame">
          <canvas ref={canvas} width={1280} height={800} role="img" aria-label={`Live picture of ${shown}`} />
          {!seen && <p className="shine">Opening it</p>}
          {!held && doing.x !== undefined && doing.say && (
            <motion.span className="peek-cursor" aria-hidden initial={false} animate={{ left: `${doing.x}%`, top: `${doing.y}%` }} transition={{ duration: t(0.4), ease }}>
              <MousePointer2 size={22} strokeWidth={1.4} aria-hidden />
              <i key={doing.n} />
            </motion.span>
          )}
          {held && (
            <textarea
              ref={keys}
              className="peek-hands"
              aria-label="The page. Mouse and keys go to it"
              autoComplete="off"
              spellCheck={false}
              onPointerDown={(e) => (e.preventDefault(), e.currentTarget.focus({ preventScroll: true }), count(e), mouse("down")(e))}
              onPointerUp={mouse("up")}
              onPointerMove={mouse("move")}
              onContextMenu={(e) => e.preventDefault()}
              onWheel={wheel}
              onKeyDown={key("down")}
              onKeyUp={key("up")}
              onPaste={(e) => (e.preventDefault(), text(e.clipboardData.getData("text")))}
              onCompositionEnd={(e) => (text(e.data), (e.currentTarget.value = ""))}
            />
          )}
        </div>
      </div>
      <footer>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={problem ?? (held ? "held" : doing.say)} className={problem ? "peek-bad" : undefined} title={url} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.2), ease }}>
            {problem ?? (held ? "Jini waits until you give it back" : doing.say || shown)}
          </motion.span>
        </AnimatePresence>
        <button onClick={() => act(held ? "give" : "take")}>{held ? "Give it back" : "Take over"}</button>
      </footer>
    </div>
  );
}
