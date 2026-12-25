import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Check, Mic, MicOff, Square, X } from "lucide-react";
import { client } from "../api";
import { plain } from "../hooks";
import { moves } from "../motion";
import * as voice from "../voice";
import { ease } from "./Page";
import { t } from "../look";

/** The sound as a row of bars. Drawn straight to a canvas, so it can follow every syllable. */
export function Wave({ bars = 28, height = 28, from = "in", quiet }: { bars?: number; height?: number; from?: "in" | "out" | "both"; quiet?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = bars * 5 - 2;
    c.width = w * dpr;
    c.height = height * dpr;
    g.scale(dpr, dpr);
    const past = new Array<number>(bars).fill(0);
    let now = 0;
    let last = 0;
    let id = 0;
    const colour = getComputedStyle(c).color;
    const still = !moves();
    const draw = (t: number) => {
      id = requestAnimationFrame(draw);
      const v = quiet ? 0 : from === "in" ? voice.loud.in : from === "out" ? voice.loud.out : Math.max(voice.loud.in, voice.loud.out);
      now += (Math.min(1, v * 1.35) - now) * (v > now ? 0.55 : 0.16);
      if (t - last > 45) {
        last = t;
        past.push(now);
        past.shift();
      }
      g.clearRect(0, 0, w, height);
      g.fillStyle = colour;
      for (let i = 0; i < bars; i++) {
        // It breathes a little while nobody speaks, so it is clear that it listens.
        const idle = still ? 0.06 : 0.07 + 0.045 * Math.sin(t / 420 + i * 0.5);
        const h = Math.max(3, Math.max(past[i]!, quiet ? 0.04 : idle) * height);
        g.beginPath();
        g.roundRect(i * 5, (height - h) / 2, 3, h, 1.5);
        g.fill();
      }
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [bars, height, from, quiet]);
  return <canvas ref={ref} className="wave" style={{ width: bars * 5 - 2, height }} aria-hidden />;
}

const SAYS: Record<voice.VoiceState, string> = { off: "", waking: "Waking up", listening: "Listening", hearing: "Listening", thinking: "Thinking", speaking: "Speaking. Just talk to interrupt" };

/** The conversation by voice. It takes the place of the message box, and the chat stays in view above it. */
export function VoiceBar() {
  const v = voice.useVoice();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") (v.state === "speaking" ? voice.interrupt : voice.stop)();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [v.state]);
  // Between two sentences the last one stays, so the line does not flicker.
  const said = useRef("");
  if (v.saying) said.current = v.saying;
  const line = v.state === "speaking" ? v.saying || said.current : v.heard;
  return (
    <motion.section className={`voice voice-${v.state}`} aria-label="Talking with Jini" initial={{ opacity: 0, y: 10, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.985 }} transition={{ duration: t(0.44), ease }}>
      <p className="voice-line" aria-live="polite">
        {line || <span>{v.muted ? "Your microphone is off" : v.state === "waking" ? "Go ahead, I'm waking up" : v.state === "thinking" ? "" : "Say something"}</span>}
      </p>
      <div className="voice-row">
        <button className={`round${v.muted ? " round-off" : ""}`} onClick={() => voice.mute(!v.muted)} aria-pressed={v.muted} title={v.muted ? "Turn the microphone on" : "Turn the microphone off"} aria-label={v.muted ? "Turn the microphone on" : "Turn the microphone off"}>
          {v.muted ? <MicOff size={18} /> : <Mic size={18} />}
        </button>
        <div className="voice-mid">
          <Wave bars={44} height={36} from={v.state === "speaking" ? "both" : "in"} quiet={v.muted || v.state === "waking"} />
          <small className={v.state === "thinking" || v.state === "waking" ? "shine" : ""}>{v.muted && v.state !== "speaking" ? "Muted" : SAYS[v.state]}</small>
        </div>
        {v.state === "speaking" ? (
          <button className="round" onClick={voice.interrupt} title="Stop speaking (Esc)" aria-label="Stop speaking">
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button className="round" onClick={() => void voice.commit()} disabled={v.state !== "hearing" && !(v.state === "listening" && v.heard)} title="Send now" aria-label="Send now">
            <Check size={18} />
          </button>
        )}
        <button className="round round-end" onClick={voice.stop} title="End (Esc)" aria-label="End the conversation">
          <X size={18} />
        </button>
      </div>
    </motion.section>
  );
}

/** Inside the message box, while somebody dictates. */
export function Dictating({ onDone }: { onDone: () => void }) {
  const v = voice.useVoice();
  return (
    <span className="dictating">
      <Wave bars={22} height={22} quiet={v.state === "waking"} />
      <button type="button" className="round round-sm" onClick={onDone} title="Done (Esc)" aria-label="Stop dictating">
        <Check size={16} />
      </button>
    </span>
  );
}

const mb = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} GB` : `${n} MB`);

/** A key for a voice service. Tried out before it is kept. */
export function CloudKey({ onDone }: { onDone?: () => void }) {
  const s = voice.useVoice().setup;
  const services = s?.cloud?.services ?? [];
  const [id, setId] = useState(s?.cloud?.now ?? services[0]?.id ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [own, setOwn] = useState<voice.OwnService>(s?.cloud?.custom ?? { url: "", hears: "", speaks: "", voice: "" });
  const one = services.find((x) => x.id === id) ?? services[0];
  if (!one) return null;
  const mine = one.id === "custom";
  // Many programs on a home network want no key.
  const ready = mine ? !!own.url.trim() && !!own.hears.trim() && !!own.speaks.trim() : !!key.trim() || !!one.key;
  const field = (k: keyof voice.OwnService) => ({ value: own[k], onChange: (v: string) => setOwn({ ...own, [k]: v }), width: "100%" as const, autoComplete: "off" });
  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      await voice.connectCloud(one.id, key.trim(), mine ? own : undefined);
      setKey("");
      onDone?.();
    } catch (e) {
      setError(plain(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="cloud-key"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && ready) void connect();
      }}
    >
      <div className="picks" role="radiogroup" aria-label="Voice service">
        {services.map((x) => (
          <button
            key={x.id}
            type="button"
            role="radio"
            aria-checked={x.id === one.id}
            onClick={() => {
              setId(x.id);
              setKey("");
              setError("");
            }}
          >
            <b>{x.name}</b>
            <span>{x.about}</span>
          </button>
        ))}
      </div>
      {mine && (
        <>
          <TextInput label="Address" {...field("url")} placeholder="https://api.example.com/v1" description="Anything that offers /audio/transcriptions and /audio/speech the way OpenAI does. http:// only on your own network" />
          <div className="cloud-own">
            <TextInput label="Model that listens" {...field("hears")} placeholder="whisper-large-v3-turbo" />
            <TextInput label="Model that speaks" {...field("speaks")} placeholder="kokoro" />
          </div>
          <TextInput label="Voice" isOptional {...field("voice")} placeholder="af_heart" />
        </>
      )}
      <TextInput isOptional={mine} label={mine ? "Key" : `${one.name} key`} type="password" value={key} onChange={setKey} placeholder={one.key ? `Saved: ${one.key}` : "Paste the key"} width="100%" autoComplete="off" status={error ? { type: "error", message: error } : undefined} />
      <div className="dialog-acts">
        {one.keyUrl && <Button label={`Get a ${one.name} key`} variant="ghost" onClick={() => void client.call("link.open", { url: one.keyUrl })} />}
        <Button label={busy ? "Trying it out" : "Connect"} type="submit" variant="primary" isLoading={busy} isDisabled={!ready} />
      </div>
    </form>
  );
}

/** Asked once, before the first word: a service on the internet, or a download that is then Jini's own. */
export function VoiceSetup({ onReady }: { onReady: (what: voice.VoiceMode) => void }) {
  const v = voice.useVoice();
  const s = v.setup;
  const what = v.asking;
  const [seen, setSeen] = useState(false);
  const [way, setWay] = useState<"cloud" | "here">("cloud");
  const getting = s?.state === "getting";
  useEffect(() => {
    if (what) {
      setSeen(true);
      setWay(s?.state === "getting" || s?.state === "failed" ? "here" : "cloud");
    }
  }, [what]);
  useEffect(() => {
    if (what && s?.state === "ready") {
      voice.askSetup("");
      if (what !== "aloud") onReady(what);
    }
  }, [what, s?.state]);
  if (!seen) return null;
  const close = () => voice.askSetup("");
  return (
    <Dialog isOpen={!!what} onOpenChange={(o) => !o && close()} width={480}>
      <DialogHeader title="Give Jini ears and a voice" onOpenChange={close} />
      <div className="dialog-form">
        <SegmentedControl label="Where" value={way} onChange={(x) => setWay(x as "cloud" | "here")}>
          <SegmentedControlItem value="cloud" label="Online service" />
          <SegmentedControlItem value="here" label="On this PC" />
        </SegmentedControl>
        {way === "cloud" ? (
          <>
            <p>Nothing to download. What you say while you talk with Jini is sent to the service you pick, and it counts on your account there.</p>
            <CloudKey />
          </>
        ) : (
          <>
            <p>One download of {mb(s?.megabytes ?? 612)}, then it works without internet. What you say is recognised on this PC, and no sound is sent anywhere.</p>
            {getting && (
              <div className="getting" role="progressbar" aria-valuenow={Math.round((s.progress ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Download">
                <i>
                  <b style={{ transform: `scaleX(${s.progress ?? 0})` }} />
                </i>
                <small>
                  {s.what}
                  <span>{Math.round((s.progress ?? 0) * 100)}%</span>
                </small>
              </div>
            )}
            {s?.state === "failed" && <p className="ask-care">{s.error}</p>}
            <div className="dialog-acts">
              {getting ? (
                <>
                  <Button label="Stop" variant="ghost" onClick={() => void voice.cancelInstall()} />
                  <Button label="Go on in the background" onClick={close} />
                </>
              ) : (
                <>
                  <Button label="Not now" variant="ghost" onClick={close} />
                  <Button label={s?.state === "failed" ? "Try again" : "Download"} variant="primary" onClick={() => void voice.install()} />
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Trouble with the microphone, said where the person is looking. */
export function VoiceTrouble() {
  const { error } = voice.useVoice();
  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(voice.clearError, 9000);
    return () => window.clearTimeout(t);
  }, [error]);
  return (
    <AnimatePresence>
      {error && (
        <motion.p className="dock-says" role="alert" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.34), ease }}>
          {error}
        </motion.p>
      )}
    </AnimatePresence>
  );
}
