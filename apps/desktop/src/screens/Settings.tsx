import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { Brain, modelName, type Service } from "../components/Brain";
import { Dot, Offline, Page, Section } from "../components/Page";
import { useAct, useOnline, useRpc } from "../hooks";
import { ADVANCED, LOOK_BACK } from "../nav";
import { Links } from "./Advanced";

export function Settings() {
  const online = useOnline();
  return (
    <Page title="Settings">
      {online ? (
        <>
          <Thinks />
          <You />
          <Asking />
          <ScreenControl />
        </>
      ) : (
        <Offline />
      )}
      <Section title="More" flush>
        <Links of={[...LOOK_BACK, ADVANCED]} />
      </Section>
    </Page>
  );
}

function Thinks() {
  const services = useRpc(() => client.call<Service[]>("setup.services"), [], ["world.changed"]);
  const kinds = useRpc(() => client.providerKinds(), [], ["world.changed"]);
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
    <Section title="Language model" about="What Jini thinks with" actions={model ? !open && <Button label="Change" size="sm" onClick={() => setOpen(true)} /> : undefined}>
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
  const r = useRpc(() => client.call<{ more: boolean }>("approvals.style"), [], ["approvals.style"]);
  if (!r.data) return null;
  return (
    <Section title="Asking first" about="Jini does everyday things by itself. It always asks before it sends, pays, deletes, installs, changes security or account settings, takes a photo or gives out your details">
      <Switch label="Ask me more often, also before Jini uses an app" value={r.data.more} changeAction={async (more) => void (await act(() => client.call("approvals.style", { more }), more ? "Jini asks more often" : "Jini only asks about the serious things").then(r.reload))} />
    </Section>
  );
}

function You() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<{ callMe: string }>("profile.get"), [], ["world.changed", "undo.changed"]);
  const [name, setName] = useState("");
  useEffect(() => {
    if (r.data) setName(r.data.callMe);
  }, [r.data]);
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

type Freefall = { state: string; reason?: string; error?: string; enabled?: boolean; mode?: string };
const FF: Record<string, ["live" | "warn" | "off" | "bad", string]> = { ready: ["live", "Ready"], starting: ["warn", "Starting"], stopped: ["off", "Off"], unavailable: ["off", "Not available"], error: ["bad", "Not working"] };

function ScreenControl() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Freefall>("freefall.status"), [], ["freefall.status"]);
  if (!online || !r.data) return null;
  const f = r.data;
  const [tone, word] = FF[f.state] ?? ["off", f.state];
  const on = f.enabled !== false;
  const set = (p: Record<string, unknown>) => act(() => client.call("freefall.set", { enabled: on, ...p }, 60000)).then(r.reload);
  return (
    <Section title="Your apps" about="Jini reads your apps as text, then clicks and types in them. While it uses the mouse or keyboard, press any key or click to take over" actions={<Dot tone={tone}>{word}</Dot>}>
      <div className="stack">
        <Switch label="Let Jini see and use your apps" value={on} changeAction={async (v) => void (await set({ enabled: v }))} />
        {on && (
          <SegmentedControl label="How far it may go" value={f.mode === "guide" ? "look" : (f.mode ?? "drive")} onChange={(m) => void set({ mode: m })}>
            <SegmentedControlItem value="look" label="Only look" />
            <SegmentedControlItem value="background" label="Without my mouse" />
            <SegmentedControlItem value="drive" label="With mouse and keys" />
          </SegmentedControl>
        )}
        {on && (f.reason || f.error) && <p className="hush">{f.reason ?? f.error}</p>}
        <p className="hush">Uses parts of Freefall, open source under the MIT licence. It never reads or fills in passwords</p>
      </div>
    </Section>
  );
}

