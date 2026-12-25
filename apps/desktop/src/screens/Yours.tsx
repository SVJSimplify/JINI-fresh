import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ArrowUp, Check, Copy, Dices, ImagePlus, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Switch } from "@astryxdesign/core/Switch";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { Echo } from "../components/Echo";
import { ease, Page, Section, Sure } from "../components/Page";
import { asText, blend, change, fromText, paint, PLAIN, restyle, STYLES, t, useLight, useLook, type Look } from "../look";
import { useMoves } from "../motion";
import { ALL } from "../nav";
import { keepPicture, ownPicture } from "../scenes/own";
import { ROADS } from "../scenes/road";
import { Own, Road, Snow } from "../scenes/Scene";
import { Moving } from "./Settings";

const TABS = [["colours", "Colours"], ["shape", "Shape"], ["home", "First screen"], ["talk", "Talking"]] as const;

/** Everything here changes the whole window at once, so the window is its own preview. */
export function Yours() {
  const l = useLook();
  const [tab, setTab] = useState<string>("colours");
  return (
    <Page title="Make it yours" about="Try anything. It changes as you touch it, and the genie stays" actions={<Sure label="Put everything back" action="Start over" title="Put everything back?" description="Colours, shape, first screen, buttons and how Jini talks go back to how they came." onYes={() => change(PLAIN)} />}>
      <SegmentedControl label="What to change" value={tab} onChange={setTab}>
        {TABS.map(([id, label]) => (
          <SegmentedControlItem key={id} value={id} label={label} />
        ))}
      </SegmentedControl>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} className="yours" initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -14 }} transition={{ duration: t(0.3), ease }}>
          {tab === "colours" ? <Colours l={l} /> : tab === "shape" ? <Shape l={l} /> : tab === "home" ? <First l={l} /> : <Talking l={l} />}
        </motion.div>
      </AnimatePresence>
    </Page>
  );
}

// ------------------------------------------------------------------- colours

function Colours({ l }: { l: Look }) {
  const moves = useMoves();
  const toast = useToast();
  const set = (i: number, c: string) => change({ ground: l.ground.map((g, k) => (k === i ? c : g)) });
  const at = (e: React.MouseEvent) => (e.detail ? { x: e.clientX, y: e.clientY } : undefined);
  return (
    <>
      <ul className="styles" aria-label="Ready-made styles">
        {STYLES.map((s) => {
          const on = s.look.accent === l.accent && s.look.accent2 === l.accent2 && s.look.ground.join() === l.ground.join();
          const p = paint({ ...PLAIN, ...s.look });
          return (
            <li key={s.id}>
              <button aria-pressed={on} style={p.vars as CSSProperties} onClick={(e) => restyle({ ...s.look, angle: s.look.angle ?? l.angle }, at(e), moves)}>
                <span>
                  <Echo size={44} />
                  <i />
                </span>
                <b>{s.name}</b>
                {on && <Check size={15} strokeWidth={2.4} aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <Section title="Main colour" about="Buttons, the ring, the genie, and everything that is alive">
        <div className="paint-row">
          <Swatch label="Colour" value={l.accent} onChange={(accent) => change({ accent })} />
          <AnimatePresence initial={false}>
            {l.accent2 && (
              <motion.div key="two" className="paint-two" initial={{ opacity: 0, width: 0 }} animate={{ opacity: 1, width: "auto" }} exit={{ opacity: 0, width: 0 }} transition={{ duration: t(0.4), ease }}>
                <i className="paint-bar" style={{ background: "var(--lamp)" }} aria-hidden />
                <Swatch label="Second colour" value={l.accent2} onChange={(accent2) => change({ accent2 })} />
              </motion.div>
            )}
          </AnimatePresence>
          <span className="grow" />
          <Switch label="Gradient" value={!!l.accent2} onChange={(on) => change({ accent2: on ? turn(l.accent, 55) : null })} />
        </div>
      </Section>
      <Section title="Background" about="One colour, or up to three that run into each other. Words always stay easy to read">
        <div className="paint-row">
          {l.ground.map((g, i) => (
            <div key={i} className="paint-stop">
              <Swatch label={`Background ${i + 1}`} value={g} onChange={(c) => set(i, c)} />
              {l.ground.length > 1 && (
                <button className="mini" aria-label={`Take out background ${i + 1}`} title="Take it out" onClick={() => change({ ground: l.ground.filter((_, k) => k !== i) })}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          {l.ground.length < 3 && <Button label="Add a colour" size="sm" variant="ghost" icon={<Plus size={15} />} onClick={() => change({ ground: [...l.ground, blend(turn(l.ground.at(-1)!, 40), l.accent, 0.12)] })} />}
        </div>
        {l.ground.length > 1 && <Slide label="Direction" value={l.angle} min={0} max={360} step={5} show={(v) => `${v}°`} onChange={(angle) => change({ angle })} />}
      </Section>
      <div className="yours-acts">
        <Button label="Surprise me" icon={<Dices size={16} />} onClick={(e) => restyle(surprise(), at(e as unknown as React.MouseEvent), moves)} />
        <Button label="Copy this style" variant="ghost" icon={<Copy size={16} />} onClick={() => void navigator.clipboard?.writeText(asText(l)).then(() => toast({ body: "Copied. Send it to somebody, or keep it", isAutoHide: true }), () => toast({ body: "It could not be copied", type: "error", isAutoHide: true }))} />
        <Paste />
      </div>
    </>
  );
}

function Paste() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  if (!open) return <Button label="Use a copied one" variant="ghost" onClick={() => setOpen(true)} />;
  return (
    <form
      className="inline-form grow"
      onSubmit={(e) => {
        e.preventDefault();
        const l = fromText(text);
        if (!l) return void toast({ body: "That is not a Jini style", type: "error", isAutoHide: true, uniqueID: "style" });
        change(l);
        setText("");
        setOpen(false);
      }}
    >
      <TextInput label="A copied style" isLabelHidden value={text} onChange={setText} placeholder="Paste it here" width="100%" containerClassName="grow" autoComplete="off" />
      <Button label="Use it" type="submit" isDisabled={!text.trim()} />
    </form>
  );
}

function Swatch({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const keep = (s: string) => {
    const h = s.trim().replace(/^#?/, "#").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(h)) onChange(h);
  };
  return (
    <span className="swatch">
      <label style={{ background: value }}>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      </label>
      <input value={text ?? value} aria-label={`${label}, as a code`} spellCheck={false} maxLength={7} onChange={(e) => (setText(e.target.value), keep(e.target.value))} onBlur={() => setText(null)} />
    </span>
  );
}

function Slide({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="slide">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ "--at": `${((value - min) / (max - min)) * 100}%` } as CSSProperties} />
      <output>{show(value)}</output>
    </label>
  );
}

const hsl = (h: string): [number, number, number] => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = hi - lo;
  const l = (hi + lo) / 2;
  const hue = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
};
const fromHsl = (h: number, s: number, l: number): string => {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
/** The same colour further round the wheel. */
const turn = (c: string, by: number) => {
  const [h, s, l] = hsl(c);
  return fromHsl((h + by + 360) % 360, Math.max(s, 0.35), l);
};
function surprise(): Partial<Look> {
  const h = Math.random() * 360;
  const by = [40, 60, 150, 210][Math.floor(Math.random() * 4)]!;
  return { accent: fromHsl(h, 0.85, 0.68), accent2: fromHsl((h + by) % 360, 0.85, 0.7), ground: [fromHsl((h + 200) % 360, 0.38, 0.09), fromHsl((h + 200 + by / 3) % 360, 0.42, 0.13)], angle: Math.round(Math.random() * 36) * 10 };
}

// --------------------------------------------------------------------- shape

const FONTS: [Look["font"], string, string][] = [["book", "Book", '"Source Serif 4 Variable", Georgia, serif'], ["plain", "Plain", '"Instrument Sans Variable", system-ui, sans-serif'], ["type", "Typewriter", '"JetBrains Mono", Consolas, monospace']];

function Shape({ l }: { l: Look }) {
  return (
    <>
      <Section title="Letters">
        <Pick label="Headings and answers" of={FONTS.map(([id, name, family]) => ({ id, name, body: <b style={{ font: `500 34px/1 ${family}` }}>Aa</b> }))} value={l.font} onChange={(font) => change({ font })} />
        <Slide label="Size" value={l.size} min={0.85} max={1.3} step={0.05} show={(v) => `${Math.round(v * 100)}%`} onChange={(size) => change({ size })} />
      </Section>
      <Section title="Corners and speed">
        <Slide label="Corners" value={l.round} min={0} max={2} step={0.1} show={(v) => (v === 0 ? "Square" : v < 0.8 ? "Crisp" : v <= 1.2 ? "Soft" : "Round")} onChange={(round) => change({ round: Math.round(round * 10) / 10 })} />
        <Slide label="Speed of movement" value={l.pace} min={0.5} max={2} step={0.1} show={(v) => (v < 0.8 ? "Slow" : v <= 1.2 ? "Calm" : v < 1.6 ? "Quick" : "Very quick")} onChange={(pace) => change({ pace: Math.round(pace * 10) / 10 })} />
        <Switch label="Blur what is behind an open card" description="Switch it off if this PC finds it hard" value={l.blur} onChange={(blur) => change({ blur })} />
      </Section>
      <Moving />
    </>
  );
}

function Pick<T extends string>({ label, of, value, onChange }: { label: string; of: { id: T; name: string; body: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="picks" role="radiogroup" aria-label={label}>
      {of.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}>
          {o.body}
          <span>{o.name}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- first screen

const ring = (kind: Look["ring"]) => (
  <svg viewBox="-32 -32 64 64" width={64} height={64} className="ring-pic" aria-hidden>
    {kind === "dial" && <><circle r="21" pathLength={48} strokeDasharray="0.4 0.6" strokeWidth="5" /><circle r="28" pathLength={100} strokeDasharray="14 36" strokeWidth="1.6" /></>}
    {kind === "halo" && <><circle r="21" strokeWidth="2.6" /><circle r="26" opacity=".5" /><circle r="16.5" opacity=".4" /></>}
    {kind === "swarm" && Array.from({ length: 26 }, (_, i) => <circle key={i} cx={Math.cos(i * 2.4) * (12 + (i % 9) * 2)} cy={Math.sin(i * 2.4) * (12 + (i % 9) * 2)} r={0.7 + (i % 3) * 0.5} className="dot-pic" />)}
    {kind === "none" && <circle r="5" className="dot-pic" />}
  </svg>
);
const PANELS: [Look["panels"][number], string][] = [["clock", "Time and date"], ["next", "What comes up"], ["work", "Work and agents"], ["pc", "How the PC is doing"]];

function First({ l }: { l: Look }) {
  const places = useMemo(() => ALL.filter((p) => p.id !== "home" && p.id !== "settings" && p.id !== "advanced"), []);
  const shown = l.side.flatMap((id) => places.find((p) => p.id === id) ?? []);
  const rest = places.filter((p) => !l.side.includes(p.id));
  const move = (i: number, by: number) => {
    const side = shown.map((p) => p.id);
    [side[i], side[i + by]] = [side[i + by]!, side[i]!];
    change({ side });
  };
  return (
    <>
      <Section title="What you see first">
        <Pick label="First screen" of={[{ id: "hud", name: "The genie and its ring", body: ring("dial") }, { id: "box", name: "A message box", body: <i className="box-pic" /> }]} value={l.home} onChange={(home) => change({ home })} />
        {l.home === "hud" && (
          <>
            <Pick label="The ring" of={[{ id: "dial", name: "Dial", body: ring("dial") }, { id: "halo", name: "Halo", body: ring("halo") }, { id: "swarm", name: "Swarm", body: ring("swarm") }, { id: "none", name: "Only the genie", body: ring("none") }]} value={l.ring} onChange={(r) => change({ ring: r })} />
            <div className="switches">
              {PANELS.map(([id, name]) => (
                <Switch key={id} label={name} value={l.panels.includes(id)} onChange={(on) => change({ panels: PANELS.map(([p]) => p).filter((p) => (p === id ? on : l.panels.includes(p))) })} />
              ))}
            </div>
          </>
        )}
        <TextInput label="The greeting" isOptional value={l.hello} onChange={(hello) => change({ hello: hello.slice(0, 60) })} placeholder="Good evening, {name}" width="100%" />
      </Section>
      <Behind l={l} />
      <Buttons l={l} />
      <Section title="The sidebar" about="In your order. What is not on it stays in Search and Settings" flush>
        <ul className="rows">
          <AnimatePresence initial={false}>
            {shown.map((p, i) => (
              <motion.li layout key={p.id} className="row" exit={{ opacity: 0, x: 20 }} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: t(0.36), ease }}>
                <p.icon size={17} strokeWidth={1.7} aria-hidden />
                <div className="row-text"><strong>{p.label}</strong></div>
                <button className="mini" disabled={!i} onClick={() => move(i, -1)} aria-label={`Move ${p.label} up`} title="Up"><ArrowUp size={15} /></button>
                <button className="mini" disabled={i === shown.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${p.label} down`} title="Down"><ArrowDown size={15} /></button>
                <button className="mini" onClick={() => change({ side: l.side.filter((x) => x !== p.id) })} aria-label={`Take ${p.label} off the sidebar`} title="Take it off"><X size={15} /></button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        {rest.length > 0 && (
          <div className="chips chips-add">
            {rest.map((p) => (
              <button key={p.id} onClick={() => change({ side: [...l.side, p.id] })}>
                <Plus size={13} aria-hidden /> {p.label}
              </button>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

/** Dark roads, or a picture of one's own, behind the first screen. */
function Behind({ l }: { l: Look }) {
  const light = useLight();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const tile = (id: string, name: string, body: ReactNode, onClick: () => void) => (
    <li key={id}>
      <button aria-pressed={l.scene === id} onClick={onClick}>
        <span>{body}{l.snow && id !== "none" && <Snow few />}</span>
        <b>{name}</b>
        {l.scene === id && <Check size={15} strokeWidth={2.4} aria-hidden />}
      </button>
    </li>
  );
  return (
    <Section title="Behind it" about={light ? "Shown with dark colours only, so words stay easy to read" : "Lies behind the first screen, and stays faint behind a chat"}>
      <ul className="scenes" aria-label="What lies behind the first screen">
        {tile("none", "Nothing", <i />, () => change({ scene: "none" }))}
        {ROADS.map((r) => tile(r.id, r.name, <Road id={r.id} small />, () => change({ scene: r.id })))}
        {tile("own", "Your picture", <><ImagePlus size={22} strokeWidth={1.5} aria-hidden /><Own /></>, () => void ownPicture().catch(() => undefined).then((p) => (p && l.scene !== "own" ? change({ scene: "own" }) : file.current?.click())))}
      </ul>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void keepPicture(f).then(() => change({ scene: "own" }), (x: Error) => toast({ body: x.message, type: "error", isAutoHide: true, uniqueID: "own-picture" }));
        }}
      />
      <Switch label="Snow" description="Falls quietly over whatever is behind the first screen" value={l.snow} onChange={(snow) => change({ snow })} />
    </Section>
  );
}

/** What somebody asks for every day, as a button of its own. */
function Buttons({ l }: { l: Look }) {
  const [label, setLabel] = useState("");
  const [say, setSay] = useState("");
  const ready = !!label.trim() && !!say.trim() && l.buttons.length < 8;
  return (
    <Section title="Your buttons" about="What you ask often, one press away on the first screen and in Search">
      {l.buttons.length > 0 && (
        <ul className="rows">
          {l.buttons.map((b) => (
            <li key={b.id} className="row">
              <div className="row-text">
                <strong>{b.label}</strong>
                <p>{b.say}</p>
              </div>
              <button className="mini" aria-label={`Remove ${b.label}`} title="Remove" onClick={() => change({ buttons: l.buttons.filter((x) => x.id !== b.id) })}>
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {l.buttons.length < 8 && (
        <form
          className="give"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            change({ buttons: [...l.buttons, { id: `b${Date.now().toString(36)}`, label: label.trim().slice(0, 28), say: say.trim().slice(0, 2000) }] });
            setLabel("");
            setSay("");
          }}
        >
          <TextInput label="On the button" value={label} onChange={setLabel} placeholder="Morning start" width="100%" />
          <TextArea label="What Jini should do" value={say} onChange={setSay} placeholder="Open my mail and calendar, tell me what is on today, and play quiet music" rows={2} width="100%" />
          <div className="dialog-acts">
            <Button label="Add the button" type="submit" isDisabled={!ready} />
          </div>
        </form>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------- talking

function Talking({ l }: { l: Look }) {
  return (
    <Section title="How Jini answers" about="In the chat and out loud">
      <Pick label="How long" of={[{ id: "short", name: "In a sentence", body: <i className="lines-pic" data-n={1} /> }, { id: "normal", name: "As it needs", body: <i className="lines-pic" data-n={2} /> }, { id: "full", name: "With the reasons", body: <i className="lines-pic" data-n={3} /> }]} value={l.talk} onChange={(talk) => change({ talk })} />
      <Pick label="Manner" of={[{ id: "dry", name: "Dry wit", body: <q className="say-pic">Done. The build passed, to everyone’s surprise.</q> }, { id: "warm", name: "Warm", body: <q className="say-pic">All done! The build passed, nice work.</q> }, { id: "plain", name: "Only the facts", body: <q className="say-pic">Done. The build passed.</q> }]} value={l.persona} onChange={(persona) => change({ persona })} />
      <TextArea label="In your own words" isOptional value={l.manner} onChange={(manner) => change({ manner: manner.slice(0, 400) })} placeholder="Relaxed, a little dry humour, no exclamation marks. Explain technical things simply first" rows={3} width="100%" />
    </Section>
  );
}
