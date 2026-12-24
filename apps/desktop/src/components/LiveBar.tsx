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
import { Wave } from "./Voice";
import * as voice from "../voice";
import { t } from "../look";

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
  const [aloud, setAloud] = useState(() => remembered("live.aloud"));
  const [hint, setHint] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const chat = useRef("");
  const run = useRef(0);
  const escaped = useRef(0);
  const busyNow = useRef(false);
  busyNow.current = busy;
  const sendNow = useRef<(t: string) => Promise<void>>(async () => undefined);
  const ask = queue[0];

  useCoreEvent((e) => {
    if (e.type === "live.started") chat.current = String(e.sessionId);
    if (e.type === "step.started" && e.sessionId === chat.current && e.step) {
      const s = e.step as StepEvent;
      setStep(lineOf(s.title, s.action?.params));
    }
    if (e.type === "live.step") setStep(lineOf(String(e.tool), e.args));
  });

  const v = voice.useVoice();
  const mic = v.state !== "off";
  const listen = () =>
    void voice.start("dictate", undefined, (said) => {
      // While it works, only "stop" is for now. The rest would be about something that is not there yet.
      if (busyNow.current && !STOP.test(said)) return;
      void sendNow.current(said);
    });

  const stop = useCallback(() => {
    run.current++;
    setBusy(false);
    setStep("");
    voice.interrupt();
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
        if (r.stay) void shell("live_focus").then(() => box.current?.focus());
        if (aloud && r.say) void voice.aloud(r.say.slice(0, 600));
      } catch (e) {
        if (mine === run.current) setSay({ text: plain(e), ok: false });
      } finally {
        if (mine === run.current) {
          setBusy(false);
          setStep("");
        }
      }
    },
    [aloud, stop]
  );
  sendNow.current = send;

  useEffect(() => {
    if (v.error) setSay({ text: v.error, ok: false });
  }, [v.error]);

  useEffect(() => {
    const t = window.setInterval(() => setHint((h) => (h + 1) % HINTS.length), 4000);
    const came = () => {
      box.current?.focus();
      voice.warm();
    };
    window.addEventListener("focus", came);
    came();
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", came);
      voice.stop();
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
    voice.stop();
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

  const setup = v.asking ? v.setup : null;
  useEffect(() => {
    if (v.asking && v.setup?.state === "ready") {
      const what = v.asking;
      voice.askSetup("");
      if (what !== "aloud") listen();
    }
  }, [v.asking, v.setup?.state]);
  const line = busy ? step || "Working on it" : say?.text;
  return (
    <div className="live" ref={frame} onKeyDown={onKey}>
      <AnimatePresence initial={false} mode="popLayout">
        {setup ? (
          <motion.div key="setup" className="live-ask" role="alertdialog" aria-label="Set up the voice" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.34), ease }}>
            <p>{setup.state === "getting" ? `${setup.what} ${Math.round((setup.progress ?? 0) * 100)}%` : setup.state === "failed" ? setup.error : `Jini can listen by itself after one download of ${setup.megabytes} MB. Everything stays on this PC.`}</p>
            <button className="live-no" onClick={() => voice.askSetup("")}>{setup.state === "getting" ? "Hide" : "Not now"}</button>
            {setup.state !== "getting" && <button className="live-yes" onClick={() => void voice.install()}>Download</button>}
          </motion.div>
        ) : ask ? (
          <motion.div key={ask.id} className={`live-ask${ask.risk === "critical" ? " crit" : ""}`} role="alertdialog" aria-label="Jini needs your OK" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.34), ease }}>
            <p>{sentence(ask.action.description).slice(0, 700)}</p>
            <button className="live-no" onClick={() => answer(false)}>No</button>
            {ask.canRemember !== false && ask.risk !== "critical" && <button className="live-no" title={`Covers ${ask.remember ?? "this"}`} onClick={() => answer(true, true)}>Always</button>}
            <button className="live-yes" onClick={() => answer(true)}>Allow</button>
          </motion.div>
        ) : (
          line && (
            <motion.p key={busy ? "busy" : line} className={`live-say${busy ? " now" : say?.ok === false ? " bad" : ""}`} role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.34), ease }}>
              {line}
            </motion.p>
          )
        )}
      </AnimatePresence>
      <div className={`live-row${busy ? " busy" : ""}`}>
        <img src={mark} alt="" width={22} height={22} data-tauri-drag-region />
        {mic && <Wave bars={12} height={20} quiet={v.state === "waking"} />}
        <input ref={box} value={mic && v.heard ? v.heard : text} onChange={(e) => setText(e.target.value)} placeholder={!online ? "Starting up" : v.state === "waking" ? "Waking up" : mic ? "Listening" : HINTS[hint]} aria-label="Tell Jini what to do in the app underneath" disabled={!online} readOnly={mic && !!v.heard} autoFocus spellCheck={false} />
        <button className={mic ? "on" : ""} title={mic ? "Stop listening" : "Speak"} aria-label="Speak" aria-pressed={mic} disabled={!online} onClick={() => (mic ? voice.stop() : listen())}><Mic size={17} /></button>
        <button title={aloud ? "Stop reading answers aloud" : "Read answers aloud"} aria-label="Read answers aloud" aria-pressed={aloud} className={aloud ? "on" : ""} onClick={() => {
          setAloud(!aloud);
          if (aloud) voice.interrupt();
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
