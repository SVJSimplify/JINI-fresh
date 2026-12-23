import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, Mic, Square, Volume2, VolumeX, X } from "lucide-react";
import mark from "../assets/brand/jini-mark-dark.svg";
import { client, type StepEvent } from "../api";
import { targetOf } from "../chat";
import { plain, useCoreEvent, useOnline, usePermissionQueue } from "../hooks";
import { shell } from "../shell";
import { sentence } from "../words";
import { stepLine } from "./Steps";
import { ease } from "./Page";

/** After this pause, what was spoken is taken as finished. */
const PAUSE_MS = 1500;
/** Typed or spoken, these end what is going on, also in the middle of it. */
const STOP = /^(stop|cancel|enough|halt)[.! ]*$/i;
const HINTS = ["Scroll down", "Open Spotify", "Click Sign in", "What does this page say?", "Type hello there"];

const remembered = (k: string) => {
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
};

/** What it is doing, in one line. */
const lineOf = (tool: string, args: unknown): string => {
  const l = stepLine({ id: "", tool, status: "running", args, target: targetOf(args) });
  return `${l.name}${l.what ? `${l.code ? ": " : " "}${l.what}` : ""}`.slice(0, 160);
};

/** The small bar over every other window. What is said here happens in the app underneath it. */
export function LiveBar() {
  const online = useOnline();
  const { queue, drop } = usePermissionQueue();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [say, setSay] = useState<{ text: string; ok: boolean } | null>(null);
  const [mic, setMic] = useState(false);
  const [aloud, setAloud] = useState(() => remembered("live.aloud"));
  const [hint, setHint] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const chat = useRef("");
  const run = useRef(0);
  const escaped = useRef(0);
  /** Windows ends voice typing when another window gets the keyboard. */
  const lost = useRef(true);
  const ask = queue[0];

  useCoreEvent((e) => {
    if (e.type === "live.started") chat.current = String(e.sessionId);
    if (e.type === "step.started" && e.sessionId === chat.current && e.step) {
      const s = e.step as StepEvent;
      setStep(lineOf(s.title, s.action?.params));
    }
    if (e.type === "live.step") setStep(lineOf(String(e.tool), e.args));
  });

  const listen = useCallback(async () => {
    box.current?.focus();
    if (!lost.current) return;
    lost.current = false;
    await client.call("live.dictate").catch((e: unknown) => {
      setMic(false);
      setSay({ text: plain(e), ok: false });
    });
  }, []);

  const stop = useCallback(() => {
    run.current++;
    setBusy(false);
    setStep("");
    speechSynthesis?.cancel();
    void client.call("live.stop").catch(() => undefined);
  }, []);

  const send = useCallback(
    async (raw: string) => {
      const said = raw.trim();
      if (!said) return;
      setText("");
      if (STOP.test(said)) {
        stop();
        setSay({ text: "Stopped", ok: true });
        return;
      }
      const mine = ++run.current;
      setBusy(true);
      setSay(null);
      setStep("");
      try {
        const r = await client.call<{ say: string; ok: boolean; stay: boolean }>("live.do", { text: said }, 600000);
        if (mine !== run.current) return;
        setSay({ text: r.say, ok: r.ok });
        // The keyboard goes back to the bar, unless the person asked to be somewhere else.
        const next = () => (r.stay || mic ? shell("live_focus").then(() => (mic ? listen() : box.current?.focus())) : undefined);
        if (aloud && r.say) {
          const u = new SpeechSynthesisUtterance(r.say.slice(0, 400));
          // It does not listen while it speaks, or it would answer itself.
          u.onend = () => void next();
          speechSynthesis.speak(u);
        } else void next();
      } catch (e) {
        if (mine === run.current) setSay({ text: plain(e), ok: false });
      } finally {
        if (mine === run.current) {
          setBusy(false);
          setStep("");
        }
      }
    },
    [aloud, listen, mic, stop]
  );

  // Spoken words arrive as if typed. A short silence sends them.
  useEffect(() => {
    if (!mic || !text.trim()) return;
    const t = window.setTimeout(() => void send(text), PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [mic, text, send]);

  useEffect(() => {
    const t = window.setInterval(() => setHint((h) => (h + 1) % HINTS.length), 4000);
    const left = () => (lost.current = true);
    const came = () => box.current?.focus();
    window.addEventListener("blur", left);
    window.addEventListener("focus", came);
    came();
    return () => {
      window.clearInterval(t);
      window.removeEventListener("blur", left);
      window.removeEventListener("focus", came);
    };
  }, []);

  // The box is closed until Jini has started, and a closed box cannot hold the keyboard.
  useEffect(() => {
    if (online) box.current?.focus();
  }, [online]);

  // The window is exactly as tall as what it shows, so it never covers more than it has to.
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => void shell("live_size", { height: Math.ceil(el.getBoundingClientRect().height) }).catch(() => undefined);
    const o = new ResizeObserver(fit);
    o.observe(el);
    fit();
    return () => o.disconnect();
  }, []);

  const close = () => {
    stop();
    setMic(false);
    setSay(null);
    void shell("live_hide");
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) void send(text);
    else if (e.key === "Escape") {
      // Once stops, twice closes.
      if (Date.now() - escaped.current < 600) close();
      else stop();
      escaped.current = Date.now();
    }
  };
  const answer = (approved: boolean, always = false) => {
    if (!ask) return;
    void client
      .permissionRespond({ requestId: ask.id, approved, always })
      .then(() => drop(ask.id))
      .catch((e: unknown) => setSay({ text: plain(e), ok: false }));
  };

  const line = busy ? step || "Working on it" : say?.text;
  return (
    <div className="live" ref={frame} onKeyDown={onKey}>
      <AnimatePresence initial={false} mode="popLayout">
        {ask ? (
          <motion.div key={ask.id} className={`live-ask${ask.risk === "critical" ? " crit" : ""}`} role="alertdialog" aria-label="Jini needs your OK" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease }}>
            <p>{sentence(ask.action.description).slice(0, 700)}</p>
            <button className="live-no" onClick={() => answer(false)}>No</button>
            {ask.canRemember !== false && ask.risk !== "critical" && <button className="live-no" title={`Covers ${ask.remember ?? "this"}`} onClick={() => answer(true, true)}>Always</button>}
            <button className="live-yes" onClick={() => answer(true)}>Allow</button>
          </motion.div>
        ) : (
          line && (
            <motion.p key={busy ? "busy" : line} className={`live-say${busy ? " now" : say?.ok === false ? " bad" : ""}`} role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease }}>
              {line}
            </motion.p>
          )
        )}
      </AnimatePresence>
      <div className={`live-row${busy ? " busy" : ""}`}>
        <img src={mark} alt="" width={22} height={22} data-tauri-drag-region />
        <input ref={box} value={text} onChange={(e) => setText(e.target.value)} placeholder={!online ? "Starting up" : mic ? "Listening" : HINTS[hint]} aria-label="Tell Jini what to do in the app underneath" disabled={!online} autoFocus spellCheck={false} />
        <button className={mic ? "on" : ""} title={mic ? "Stop listening" : "Speak (Windows voice typing)"} aria-label="Speak" aria-pressed={mic} onClick={() => {
          setMic(!mic);
          if (!mic) void listen();
          else void client.call("live.dictate").catch(() => undefined).then(() => (lost.current = true));
        }}><Mic size={17} /></button>
        <button title={aloud ? "Stop reading answers aloud" : "Read answers aloud"} aria-label="Read answers aloud" aria-pressed={aloud} className={aloud ? "on" : ""} onClick={() => {
          setAloud(!aloud);
          if (aloud) speechSynthesis?.cancel();
          try {
            localStorage.setItem("live.aloud", aloud ? "0" : "1");
          } catch {
            /* only a convenience */
          }
        }}>{aloud ? <Volume2 size={17} /> : <VolumeX size={17} />}</button>
        {busy ? (
          <button className="live-stop" title="Stop (Esc)" aria-label="Stop" onClick={stop}><Square size={13} fill="currentColor" /></button>
        ) : (
          <button className="live-go" title="Do it (Enter)" aria-label="Do it" disabled={!text.trim() || !online} onClick={() => void send(text)}><ArrowUp size={17} /></button>
        )}
        <button title="Close (Esc twice)" aria-label="Close" onClick={close}><X size={16} /></button>
      </div>
    </div>
  );
}
