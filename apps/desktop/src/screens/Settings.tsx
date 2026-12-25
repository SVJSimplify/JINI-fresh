import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { Brain, modelName, type Service } from "../components/Brain";
import { Dot, Offline, Page, Rows, RowText, Section, when } from "../components/Page";
import { isTauri, useAct, useOnline, useRpc } from "../hooks";
import { setMotion, stillByWindows, useMoves } from "../motion";
import * as voice from "../voice";
import { CloudKey, VoiceSetup } from "../components/Voice";
import { ADVANCED, LOOK_BACK, YOURS } from "../nav";
import { shell } from "../shell";
import { lookForUpdate, restartToUpdate, useUpdates } from "../update";
import { toolWords } from "../words";
import { Links } from "./Advanced";

export function Settings() {
  const online = useOnline();
  return (
    <Page title="Settings">
      {online ? (
        <>
          <Thinks />
          <You />
          <Speaks />
          <Moving />
          <Asking />
          <Trusted />
          <Allowed />
          <ScreenControl />
        </>
      ) : (
        <Offline />
      )}
      <Updates />
      <Staying />
      <Section title="More" flush>
        <Links of={[YOURS, ...LOOK_BACK, ADVANCED]} />
      </Section>
    </Page>
  );
}

/** Which Jini this is, and whether there is a newer one. It looks by itself; this shows it, and looks at once. */
function Updates() {
  const { state: s, version, lookedAt } = useUpdates();
  const news = useRpc(() => client.call<{ items: string[] }>("news"));
  if (!isTauri()) return null;
  const says =
    s.kind === "looking" ? "Looking for a newer one"
    : s.kind === "fetching" ? `Fetching ${s.version}${s.part ? `, ${Math.round(s.part * 100)}%` : ""}`
    : s.kind === "ready" ? `${s.version} is here and goes in with a restart`
    : s.kind === "waiting" ? `${s.version} goes in as soon as the running work is done`
    : s.kind === "installing" ? "Updating. Jini opens again by itself"
    : s.kind === "error" ? s.message
    : lookedAt ? `This is the newest one. Checked ${when(lookedAt)}` : "Jini looks for a newer one by itself";
  const has = s.kind === "ready" || (s.kind === "error" && !!s.version);
  return (
    <Section guard title="Updates" about="Jini looks every hour, fetches a new version quietly, and puts it in when you restart it">
      <div className="update-row">
        <RowText title={version ? `Jini ${version}` : "Jini"} meta={says} />
        {has ? <Button label={s.kind === "error" ? "Try again" : "Restart to update"} size="sm" variant="primary" onClick={restartToUpdate} /> : <Button label="Check now" size="sm" onClick={() => void lookForUpdate()} isLoading={s.kind === "looking" || s.kind === "fetching"} isDisabled={s.kind === "waiting" || s.kind === "installing"} />}
      </div>
      {!!news.data?.items.length && (
        <div className="update-news">
          <p>New since the last update</p>
          <ul>
            {[...news.data.items].reverse().map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

/** Scheduled work needs Jini to be there, and a window is not always wanted for that. */
function Staying() {
  const act = useAct();
  const r = useRpc(() => client.call<{ mode: "auto" | "always" | "never"; on: boolean; why?: string }>("app.stay"), [], ["changed:schedule", "changed:settings", "automation.created"]);
  const [boot, setBoot] = useState<boolean>();
  useEffect(() => void shell("start_with_windows", { on: null }).then((on) => setBoot(on === true), () => undefined), []);
  if (!isTauri() || !r.data) return null;
  const set = (mode: string) => act(() => client.call("app.stay", { mode })).then(r.reload);
  return (
    <Section title="When you close the window" about="Tucked away beside the clock, Jini still runs what you scheduled, tells you what it watches for, and hears its name">
      <div className="staying" role="radiogroup" aria-label="When you close the window">
        {([["auto", "Stay while something is scheduled", r.data.why ? `Right now it stays: ${r.data.why}` : "Right now nothing is, so closing ends Jini"], ["always", "Always stay", "Quit it with a right click on the lamp beside the clock"], ["never", "End Jini", "What you scheduled is caught up on when you open it again"]] as const).map(([id, label, more]) => (
          <button key={id} role="radio" aria-checked={r.data!.mode === id} onClick={() => void set(id)}>
            <i aria-hidden />
            <span>
              {label}
              <small>{more}</small>
            </span>
          </button>
        ))}
      </div>
      {boot !== undefined && <Switch label="Start with Windows" description="Jini starts tucked away, so an 8 o'clock briefing comes even when you have not opened it" value={boot} onChange={(on: boolean) => void act(async () => setBoot((await shell("start_with_windows", { on })) === true))} />}
    </Section>
  );
}

function Thinks() {
  const services = useRpc(() => client.call<Service[]>("setup.services"));
  const kinds = useRpc(() => client.providerKinds());
  const [open, setOpen] = useState(false);
  if (!kinds.data) return null;
  const model = kinds.data.active && kinds.data.kinds[kinds.data.active].model;
  const now = services.data?.find((s) => s.now)?.name ?? "Your own service";
  const reload = () => {
    services.reload();
    kinds.reload();
    setOpen(false);
  };
  return (
    <Section guard title="Language model" about="What Jini thinks with" actions={model ? !open && <Button label="Change" size="sm" onClick={() => setOpen(true)} /> : undefined}>
      {model && (
        <p title={model}>
          <Dot tone="ok">
            {now}, {modelName(model)}
          </Dot>
        </p>
      )}
      {(open || !model) && <Brain onDone={reload} />}
    </Section>
  );
}

function Asking() {
  const act = useAct();
  const r = useRpc(() => client.call<{ more: boolean }>("approvals.style"), [], ["approvals.style", "changed:settings"]);
  if (!r.data) return null;
  return (
    <Section guard title="Asking first" about="Jini does everyday things by itself. It asks before it runs a command that changes something, sends, pays, deletes, installs, changes security or account settings, takes a photo or gives out your details">
      <Switch label="Ask me more often, also before Jini uses an app" value={r.data.more} changeAction={async (more) => void (await act(() => client.call("approvals.style", { more }), more ? "Jini asks more often" : "Jini only asks about the serious things").then(r.reload))} />
    </Section>
  );
}

/** Folders where Jini works without asking for each file. */
function Trusted() {
  const act = useAct();
  const r = useRpc(() => client.call<string[]>("trust.list"), [], ["changed:settings"]);
  const [folder, setFolder] = useState("");
  const add = () => void act(() => client.call("trust.add", { folder: folder.trim() }), "Jini works there by itself now").then((ok) => ok && (setFolder(""), r.reload()));
  return (
    <Section guard title="Folders Jini may work in by itself" about="In here it changes files and runs commands without asking, and Claude Code and Codex do too. Deleting a lot, sending, publishing and anything outside the folder is still asked about">
      {!!r.data?.length && (
        <Rows items={r.data} id={(x) => x}>
          {(x) => (
            <>
              <RowText title={x.split(/[\\/]/).filter(Boolean).at(-1) ?? x} meta={x} />
              <Button label="Ask again" size="sm" variant="ghost" onClick={() => void act(() => client.call("trust.remove", { folder: x }), "Jini asks there again").then(r.reload)} />
            </>
          )}
        </Rows>
      )}
      <form className="pair-field" onSubmit={(e) => (e.preventDefault(), folder.trim() && add())}>
        <TextInput label="Folder of one project" value={folder} onChange={setFolder} placeholder="D:\projects\shop" width="100%" autoComplete="off" />
        <Button label="Add" type="submit" isDisabled={!folder.trim()} />
      </form>
    </Section>
  );
}

export function Moving() {
  const on = useMoves();
  return (
    <Section title="Animations">
      <Switch label="Let things move" description={stillByWindows() ? "Windows has animations switched off on this PC, so Jini keeps still too. Switch this on to see them in Jini anyway" : "Soft movement, a light on what you press, and a blur behind an open card"} value={on} onChange={setMotion} />
    </Section>
  );
}

interface Rule {
  id: string;
  tool: string;
  match?: string;
  effect: "allow" | "ask" | "deny";
  label?: string;
}

/** Every "Always allow" the person gave, each with a way to take it back. */
function Allowed() {
  const act = useAct();
  const r = useRpc(() => client.call<Rule[]>("permissions.rules"), [], ["changed:settings"]);
  const rules = (r.data ?? []).filter((x) => x.effect === "allow");
  return (
    <Section guard title="Always allowed" about="What you answered with “Always allow”. Paying, passwords and security are asked about every time" flush>
      {rules.length ? (
        <Rows items={rules} id={(x) => x.id}>
          {(x) => (
            <>
              <RowText title={(x.label ?? `${toolWords(x.tool)}${x.match ? `, when it mentions ${x.match.replace(/^\*|\*$/g, "")}` : ""}`).replace(/^./, (c) => c.toUpperCase())} />
              <Button label="Ask again" size="sm" variant="ghost" onClick={() => void act(() => client.call("permissions.removeRule", { id: x.id }), "Jini asks about this again").then(r.reload)} />
            </>
          )}
        </Rows>
      ) : (
        <p className="hush pad">Nothing yet. When Jini asks something, you can answer with “Always allow”</p>
      )}
    </Section>
  );
}

function You() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<{ callMe: string }>("profile.get"));
  const [name, setName] = useState("");
  const saved = r.data?.callMe;
  useEffect(() => {
    if (saved !== undefined) setName(saved);
  }, [saved]);
  if (!online) return null;
  const changed = name.trim() !== (r.data?.callMe ?? "");
  return (
    <Section title="You">
      <form
        className="pair-field"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => client.call("profile.set", { callMe: name.trim() }), name.trim() ? `Jini will call you ${name.trim()}` : "Jini won't use a name").then(r.reload);
        }}
      >
        <TextInput label="What should Jini call you?" value={name} onChange={setName} placeholder="Leave empty for no name" width="100%" />
        <Button label="Save" type="submit" isDisabled={!changed} />
      </form>
    </Section>
  );
}

const VOICES = ["Ada", "Bela", "Cora", "Devi", "Esha", "Farhan", "Gabe", "Hari", "Ian", "Jon"];

const LANGS: Record<voice.Lang, string> = { auto: "Any language", en: "English", hi: "Hindi", te: "Telugu" };

/** Jini's ears and voice: with a service on the internet, or with the models on this PC. */
function Speaks() {
  const v = voice.useVoice();
  const act = useAct();
  const [changing, setChanging] = useState(false);
  useEffect(() => void voice.look().catch(() => undefined), []);
  const s = v.setup;
  const cloud = s?.cloud;
  const now = cloud?.now;
  const list = useRpc(() => (now ? client.call<{ id: string; name: string; about?: string }[]>("voice.voices", undefined, 30000) : Promise.resolve([])), [now]);
  if (!s) return null;
  const sid = s.style?.sid ?? 0;
  const speed = s.style?.speed ?? 1.05;
  const service = cloud?.services.find((x) => x.id === now);
  const sample = () => voice.aloud("Hi, this is how I sound.");
  const hear = (style: { sid?: number; speed?: number }) => void voice.setStyle(style).then(sample);
  const voices = list.data ?? [];
  // The one in use is shown even when it is not on the account's own list.
  const options = [...(cloud?.voice && !voices.some((x) => x.id === cloud.voice) ? [{ value: cloud.voice, label: "The usual voice" }] : []), ...voices.map((x) => ({ value: x.id, label: x.about ? `${x.name}, ${x.about}` : x.name }))];
  return (
    <Section
      guard
      title="Voice"
      about={now ? `Talk with Jini, or dictate. What you say goes to ${service?.name}, which turns it into text and speaks the answers` : "Talk with Jini, or dictate. It is recognised on this PC, and no sound is sent anywhere"}
      actions={s.state === "ready" ? !changing && <Button label="Change" size="sm" onClick={() => setChanging(true)} /> : s.state !== "getting" ? <Button label="Set up" size="sm" onClick={() => voice.askSetup("aloud")} /> : undefined}
    >
      {s.state === "ready" ? (
        <div className="stack">
          <p>
            <Dot tone="ok">{now ? `${service?.name}, online` : "On this PC"}</Dot>
          </p>
          {changing && (
            <div className="stack">
              <CloudKey onDone={() => (setChanging(false), sample())} />
              <div className="dialog-acts">
                <Button label="Close" variant="ghost" onClick={() => setChanging(false)} />
                {service && <Button label="Forget this key" variant="ghost" onClick={() => void act(() => voice.forgetKey(service.id), "The key is gone").then(() => setChanging(false))} />}
                {now && <Button label="Use this PC instead" onClick={() => void act(() => voice.useHere(), "Jini hears and speaks on this PC").then(() => setChanging(false))} />}
              </div>
            </div>
          )}
          {now ? (
            <>
              <Selector label="Voice" options={options} value={cloud?.voice ?? ""} onChange={(x) => x && void voice.choose({ voice: x }).then(sample)} width="100%" />
              <SegmentedControl label="You speak" value={cloud?.lang ?? "en"} onChange={(x) => void voice.choose({ lang: x as voice.Lang })}>
                {(service?.langs ?? []).map((l) => (
                  <SegmentedControlItem key={l} value={l} label={LANGS[l]} />
                ))}
              </SegmentedControl>
            </>
          ) : (
            <div className="chips" role="radiogroup" aria-label="Voice">
              {VOICES.map((n, i) => (
                <button key={n} role="radio" aria-checked={i === sid} onClick={() => hear({ sid: i })}>
                  {n}
                </button>
              ))}
            </div>
          )}
          <SegmentedControl label="Speed" value={speed < 0.98 ? "slow" : speed > 1.12 ? "fast" : "normal"} onChange={(x) => hear({ speed: x === "slow" ? 0.9 : x === "fast" ? 1.25 : 1.05 })}>
            <SegmentedControlItem value="slow" label="Slower" />
            <SegmentedControlItem value="normal" label="Normal" />
            <SegmentedControlItem value="fast" label="Faster" />
          </SegmentedControl>
          {!now && <p className="hush">Jini understands English best here. An online service also knows Hindi and Telugu</p>}
        </div>
      ) : (
        <p className="hush">{s.state === "getting" ? `${s.what}, ${Math.round((s.progress ?? 0) * 100)}%` : (s.error ?? "Connect an online service, or download a voice that works without internet")}</p>
      )}
      <VoiceSetup onReady={() => undefined} />
      {s.state === "ready" && <Switch label="Listen for “Hey Jini”" description={s.wake?.state === "getting" ? "Fetching the part that knows its name, 17 MB" : s.wake?.state === "failed" ? s.wake.error : "The microphone then stays open while Jini runs. Only its name is listened for, on this PC, and nothing is kept or sent until you say it"} value={!!s.wake?.on || s.wake?.state === "getting"} changeAction={async (on) => void (await act(() => voice.setWake(on)))} />}
    </Section>
  );
}

type Freefall = { state: string; reason?: string; error?: string; enabled?: boolean; mode?: string; pointer?: boolean };
const FF: Record<string, ["live" | "warn" | "off" | "bad", string]> = { ready: ["live", "Ready"], starting: ["warn", "Starting"], stopped: ["off", "Off"], unavailable: ["off", "Not available"], error: ["bad", "Not working"] };

function ScreenControl() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Freefall>("freefall.status"), [], ["freefall.status", "changed:settings"]);
  if (!online || !r.data) return null;
  const f = r.data;
  const [tone, word] = FF[f.state] ?? ["off", f.state];
  const on = f.enabled !== false;
  const set = (p: Record<string, unknown>) => act(() => client.call("freefall.set", { enabled: on, ...p }, 60000)).then(r.reload);
  return (
    <Section guard title="Your apps" about="Jini reads your apps as text, then clicks and types in them. While it uses the mouse or keyboard, press any key or click to take over" actions={<Dot tone={tone}>{word}</Dot>}>
      <div className="stack">
        <Switch label="Let Jini see and use your apps" value={on} changeAction={async (v) => void (await set({ enabled: v }))} />
        {on && (
          <SegmentedControl label="How far it may go" value={f.mode === "guide" ? "look" : (f.mode ?? "drive")} onChange={(m) => void set({ mode: m })}>
            <SegmentedControlItem value="look" label="Only look" />
            <SegmentedControlItem value="background" label="Without my mouse" />
            <SegmentedControlItem value="drive" label="With mouse and keys" />
          </SegmentedControl>
        )}
        {on && (f.mode ?? "drive") === "drive" && <Switch label="Show Jini's pointer, so I can follow what it does" value={f.pointer !== false} changeAction={async (v) => void (await act(() => client.call("freefall.pointer", { on: v })).then(r.reload))} />}
        {on && (f.reason || f.error) && <p className="hush">{f.reason ?? f.error}</p>}
        <p className="hush">Uses parts of Freefall, open source under the MIT licence. It never reads or fills in passwords</p>
      </div>
    </Section>
  );
}

