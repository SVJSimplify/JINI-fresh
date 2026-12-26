import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Check as Yes, X as No } from "lucide-react";
import { client } from "../api";
import { Dot, Gate, Page, Rows, RowText, Section, type Tone } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";
import { useUpdates } from "../update";

interface Item {
  id: string;
  group: string;
  name: string;
  full?: boolean;
  state: "waiting" | "running" | "ok" | "bad" | "skip" | "left";
  say?: string;
  ms?: number;
}
interface State {
  running: boolean;
  kind?: "quick" | "full";
  startedAt?: number;
  endedAt?: number;
  items: Item[];
}
interface Mine {
  ok?: boolean;
  note?: string;
}

const WORD: Record<Item["state"], [string, Tone]> = { ok: ["Works", "live"], bad: ["Broken", "bad"], skip: ["Not set up", "off"], left: ["Stopped", "off"], waiting: ["Not checked", "off"], running: ["Checking", "warn"] };
/** What nobody but the person in front of it can judge. */
const BY_HAND = [
  "Say “Hey Jini” from across the room",
  "Talk while Jini speaks: it stops and listens",
  "Pause in the middle of a sentence: it waits for the rest",
  "Give it something long to do, then ask a small question meanwhile",
  "Globe: click a plane and ask “where is this one going?”",
  "Globe: say “live video”, and the picture moves",
  "Workshop: turn a model with your hand",
  "Close the window: a reminder still comes"
];
const KEEP = "check.mine";
const saved = (): Record<string, Mine> => {
  try {
    return JSON.parse(localStorage.getItem(KEEP) ?? "{}") as Record<string, Mine>;
  } catch {
    return {};
  }
};

/** What only this window can find out: the microphone, the camera, the graphics and the video player. */
async function windowSays(): Promise<string[]> {
  const out: string[] = [];
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const a = ctx.createAnalyser();
    ctx.createMediaStreamSource(s).connect(a);
    const d = new Float32Array(a.fftSize);
    let top = 0;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 100));
      a.getFloatTimeDomainData(d);
      for (const v of d) top = Math.max(top, Math.abs(v));
    }
    out.push(`Microphone: ${s.getAudioTracks()[0]?.label || "on"}, loudest ${top.toFixed(3)}${top < 0.0005 ? ". That is silence: another program may hold it, or it is muted" : ""}`);
    s.getTracks().forEach((t) => t.stop());
    void ctx.close();
  } catch (e) {
    out.push(`Microphone: not available (${(e as Error).name})`);
  }
  const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
  out.push(`Webcams: ${all?.filter((x) => x.kind === "videoinput").length ?? 0}. Speakers: ${all?.filter((x) => x.kind === "audiooutput").length ?? 0}`);
  const gl = document.createElement("canvas").getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  out.push(gl ? `Graphics: ${String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))}` : "Graphics: no 3D here");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  let frames = 0;
  const from = performance.now();
  await new Promise<void>((done) => {
    const step = () => (++frames, performance.now() - from > 1000 ? done() : requestAnimationFrame(step));
    // Nothing is drawn while the window is hidden.
    setTimeout(done, 1500);
    requestAnimationFrame(step);
  });
  out.push(`Window: ${window.innerWidth} by ${window.innerHeight}, ${frames} pictures a second`);
  out.push(await fetch("https://www.youtube.com/iframe_api", { mode: "no-cors", signal: AbortSignal.timeout(8000) }).then(() => "Live video: YouTube can be reached", () => "Live video: YouTube cannot be reached from this window"));
  return out;
}

export function Check() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<State>("check.state").then((s) => [s]), [], []);
  const [now, setNow] = useState<State>();
  const [mine, setMine] = useState(saved);
  const [copying, setCopying] = useState(false);
  const [text, setText] = useState("");
  const { version } = useUpdates();
  useCoreEvent((e) => e.type === "check.changed" && setNow(e.state as State));
  const s = now ?? r.data?.[0];
  const start = (kind: "quick" | "full", only?: string[]) => act(async () => setNow(await client.call<State>("check.start", { kind, only })));
  const change = (name: string, p: Mine) =>
    setMine((m) => {
      const next = { ...m, [name]: { ...m[name], ...p } };
      try {
        localStorage.setItem(KEEP, JSON.stringify(next));
      } catch {
        /* Only kept until the window closes. */
      }
      return next;
    });
  const copy = async () => {
    setCopying(true);
    await act(async () => {
      const window = await windowSays();
      const { text } = await client.call<{ text: string }>("check.report", { version, window, mine: Object.entries(mine).map(([name, x]) => ({ name, ...x })) });
      setText(text);
      await navigator.clipboard.writeText(text);
    }, "Report copied. Paste it to whoever looks after Jini");
    setCopying(false);
  };
  const n = (x: Item["state"]) => s?.items.filter((i) => i.state === x).length ?? 0;
  const ran = !!s?.startedAt;
  return (
    <Page
      title="Check Jini"
      about={ran ? `${n("ok")} work, ${n("bad")} broken, ${n("skip")} not set up${s!.running ? `, ${n("waiting") + n("running")} to go` : ""}` : "Jini tries out its own parts on this PC and says what works"}
      actions={
        s?.running ? (
          <Button label="Stop" onClick={() => void act(() => client.call("check.stop"))} />
        ) : (
          <>
            <Button label="Copy the report" isDisabled={!online || !ran} isLoading={copying} onClick={() => void copy()} />
            <Button label="Check everything" isDisabled={!online} onClick={() => void start("full")} />
            <Button label="Quick check" variant="primary" isDisabled={!online} onClick={() => void start("quick")} />
          </>
        )
      }
    >
      <p className="check-note">The quick check takes about a minute. “Check everything” also gives Jini whole tasks, takes about ten minutes, and uses some of your language model's and one coding agent's allowance. What it makes, it takes away again.</p>
      <Gate r={r} empty={null}>
        {() =>
          [...new Set(s!.items.map((i) => i.group))].map((g) => (
            <Section key={g} title={g} flush>
              <Rows items={s!.items.filter((i) => i.group === g)} id={(i) => i.id}>
                {(i) => (
                  <div className="check-row" data-state={i.state}>
                    <Dot tone={WORD[i.state][1]}>{WORD[i.state][0]}</Dot>
                    <RowText title={i.name}>{i.say}</RowText>
                    <Button label={`Check again: ${i.name}`} size="sm" variant="ghost" isDisabled={!online || s!.running} onClick={() => void start(i.full ? "full" : "quick", [i.id])}>
                      {i.state === "waiting" ? "Check" : "Again"}
                    </Button>
                  </div>
                )}
              </Rows>
            </Section>
          ))
        }
      </Gate>
      {s && <Section title="Try these yourself" about="Only you can tell whether these feel right. What you mark goes into the report" flush>
        <Rows items={BY_HAND} id={(x) => x}>
          {(x) => (
            <div className="check-row">
              <RowText title={x} />
              {mine[x]?.ok === false && <TextInput label={`What went wrong: ${x}`} isLabelHidden size="sm" value={mine[x]?.note ?? ""} onChange={(note) => change(x, { note })} placeholder="What went wrong?" width={240} />}
              <span className="check-mine" role="group" aria-label={x}>
                <button aria-pressed={mine[x]?.ok === true} aria-label="Works" title="Works" onClick={() => change(x, { ok: mine[x]?.ok === true ? undefined : true, note: "" })}>
                  <Yes size={16} aria-hidden />
                </button>
                <button aria-pressed={mine[x]?.ok === false} aria-label="Does not work" title="Does not work" onClick={() => change(x, { ok: mine[x]?.ok === false ? undefined : false })}>
                  <No size={16} aria-hidden />
                </button>
              </span>
            </div>
          )}
        </Rows>
      </Section>}
      {text && (
        <Section title="The report" about="This is what was copied. Names, addresses and keys are taken out, but read it before you send it">
          <pre className="check-report" tabIndex={0}>{text}</pre>
        </Section>
      )}
    </Page>
  );
}
