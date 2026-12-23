import { useState } from "react";
import { AppWindow, Bot, Brain as BrainIcon, Globe, Plug, Server, Smartphone, type LucideIcon } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { useToast } from "@astryxdesign/core/Toast";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { Blank, Dot, Offline, Page, Rows, RowText, Section, Waiting, type Tone } from "../components/Page";
import { useAct, useOnline, useRpc } from "../hooks";
import { go } from "../nav";
import { Keys } from "./Integrations";

export interface Item {
  id: string;
  kind: "model" | "browser" | "apps" | "coder" | "plugin" | "server" | "phone" | "camera";
  name: string;
  about: string;
  state: "ready" | "sign-in" | "key" | "off" | "missing" | "problem";
  detail?: string;
  link?: string;
  /** The connection a sign-in is for. */
  server?: string;
  can?: string;
}

const STATE: Record<Item["state"], [Tone, string]> = { ready: ["ok", "Ready"], "sign-in": ["warn", "Needs you to sign in"], key: ["warn", "Needs a key"], off: ["off", "Off"], missing: ["off", "Not set up"], problem: ["bad", "Has a problem"] };
const ICON: Record<Item["kind"], LucideIcon> = { model: BrainIcon, browser: Globe, apps: AppWindow, coder: Bot, plugin: Plug, server: Server, phone: Smartphone, camera: AppWindow };
const GROUPS: [string, string, Item["kind"][]][] = [
  ["On this PC", "", ["model", "browser", "apps", "phone", "camera"]],
  ["Coding agents", "They keep their own account and plan. Jini gives them work and passes on what they ask", ["coder"]],
  ["Services and plugins", "Extra things Jini can do or look into", ["plugin", "server"]]
];
/** Anything that can change what is on this list. */
const NEWS = ["changed:settings", "world.changed", "plugins.changed", "freefall.status", "capability.installed", "device.paired", "device.revoked", "undo.changed"];

export function Reach() {
  const online = useOnline();
  const r = useRpc(() => client.call<Item[]>("reach.list", {}, 90000), [], NEWS);
  return (
    <Page title="What Jini can use" about="Everything it can work with, and what it still needs from you">
      {!online ? (
        <Offline />
      ) : r.err ? (
        <Blank tone="bad" title="That didn't load" hint={r.err} action={<Button label="Try again" size="sm" onClick={r.reload} />} />
      ) : !r.data ? (
        <Waiting rows={6} />
      ) : (
        GROUPS.map(([title, about, kinds]) => {
          const items = r.data!.filter((x) => kinds.includes(x.kind));
          const services = kinds.includes("plugin");
          return (
            <Section key={title} title={title} about={about || undefined}>
              {services && <Add onDone={r.reload} />}
              {items.length > 0 ? <Rows items={items} id={(x) => x.id}>{(x) => <Line x={x} reload={r.reload} />}</Rows> : services && <p className="hush">None yet. Say "connect my Notion" in the chat, or type a name above</p>}
            </Section>
          );
        })
      )}
    </Page>
  );
}

function Add({ onDone }: { onDone: () => void }) {
  const act = useAct();
  const toast = useToast();
  const known = useRpc(() => client.call<{ id: string; name: string; about: string; there: boolean }[]>("connect.known"), [], ["changed:settings"]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        void act(() => client.call<{ say: string }>("connect.run", { what: name.trim() }, 600000).then((x) => void toast({ body: x.say, isAutoHide: true, autoHideDuration: 9000, uniqueID: x.say }))).then((ok) => {
          setBusy(false);
          if (ok) setName("");
          onDone();
        });
      }}
    >
      <datalist id="known-services">{(known.data ?? []).filter((k) => !k.there).map((k) => <option key={k.id} value={k.name}>{k.about}</option>)}</datalist>
      <TextInput label="Connect a service by name or address" value={name} onChange={setName} placeholder="Notion, Linear, Jira, GitHub, or an address" width="100%" containerClassName="grow" autoComplete="off" />
      <Button label="Connect" type="submit" isLoading={busy} isDisabled={!name.trim()} />
      <Button label="Other ways" variant="ghost" onClick={() => go("integrations")} />
    </form>
  );
}

function Line({ x, reload }: { x: Item; reload: () => void }) {
  const Icon = ICON[x.kind];
  // On the PC, but nobody has seen it work yet.
  const [tone, word]: [Tone, string] = x.can === "check" ? ["off", "Not tried yet"] : x.kind === "coder" && x.state === "missing" ? ["off", "Not on this PC"] : STATE[x.state];
  const detail = x.detail && x.detail !== word && x.can !== "check" ? x.detail : undefined;
  return (
    <>
      <Icon size={17} strokeWidth={1.6} className="row-icon" aria-hidden />
      <RowText title={x.name} meta={detail}>
        {x.kind === "coder" ? undefined : x.about}
      </RowText>
      <Dot tone={tone}>{word}</Dot>
      <span className="row-act">
        <Do x={x} reload={reload} />
      </span>
      {x.can === "key" && x.server && <OneKey x={x} onDone={reload} />}
      {x.can === "keys" && <NeedKeys plugin={x.id.slice(7)} onDone={reload} />}
    </>
  );
}

/** A service that takes a key made on its site. */
function OneKey({ x, onDone }: { x: Item; onDone: () => void }) {
  const act = useAct();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="inline-form row-extra"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void act(() => client.call("connect.key", { id: x.server, key }, 90000), `${x.name} is ready`).then((ok) => (setBusy(false), ok && setKey(""), onDone()));
      }}
    >
      <TextInput label={`Key for ${x.name}`} isLabelHidden type="password" value={key} onChange={setKey} placeholder="Paste the key here" width="100%" containerClassName="grow" autoComplete="off" />
      <Button label="Save" type="submit" isLoading={busy} isDisabled={!key.trim()} />
      {x.link && <Button label="Make a key" variant="ghost" onClick={() => void act(() => client.call("link.open", { url: x.link }))} />}
    </form>
  );
}

function NeedKeys({ plugin, onDone }: { plugin: string; onDone: () => void }) {
  const r = useRpc(() => client.call<{ name: string; mcp: { needs: string[] }[] }[]>("plugins.list"), [plugin]);
  const needs = [...new Set(r.data?.find((p) => p.name === plugin)?.mcp.flatMap((m) => m.needs) ?? [])];
  return needs.length ? <Keys plugin={plugin} needs={needs} onDone={onDone} /> : null;
}

/** One button for each, for the one thing that comes next. */
export function Do({ x, reload }: { x: Item; reload: () => void }) {
  const act = useAct();
  const [busy, setBusy] = useState(false);
  /** The sign-in window is open, so the next step is looking whether it worked. */
  const [opened, setOpened] = useState(false);
  const id = x.id.replace(/^\w+:/, "");
  const run = async (f: () => Promise<unknown>, done?: string | (() => void)) => {
    setBusy(true);
    const ok = await act(f, done);
    setBusy(false);
    reload();
    return ok;
  };
  const check = async () => {
    const r = await client.call<{ ok: boolean; say: string }>("coders.check", { id }, 400000);
    if (!r.ok) throw new Error(r.say);
  };
  const button = (label: string, f: () => void, primary = false) => <Button label={`${label}: ${x.name}`} size="sm" variant={primary ? "primary" : "secondary"} isLoading={busy} onClick={f}>{label}</Button>;

  if (x.can === "turn-on" || x.can === "turn-off")
    return (
      <Switch
        label={`Use ${x.name}`}
        isLabelHidden
        value={x.can === "turn-off"}
        changeAction={async (on) => void (await run(() => (x.kind === "apps" ? client.call("freefall.set", { enabled: on }, 60000) : client.call("plugins.setEnabled", { name: id, enabled: on }))))}
      />
    );
  if (x.can === "choose") return button(x.state === "ready" ? "Change" : "Choose", () => go(x.state === "ready" ? "settings" : "home"), x.state !== "ready");
  if (x.can === "pair") return button(x.state === "ready" ? "Phones" : "Link", () => go("devices"));
  if (x.kind === "browser" && x.can === "sign-in") return button("Sign in to a site", () => void run(() => client.call("reach.signIn", {}, 60000), "A window is open. Sign in there, then close it"));
  if (x.kind === "coder") {
    if (x.can === "get") return button("Get it", () => void run(() => client.call("reach.get", { coder: id }, 660000), `${x.name} is on this PC now`));
    if (x.can === "check" || opened) return button(opened ? "I signed in" : "Check", () => void run(check, `${x.name} is ready`).then((ok) => ok && setOpened(false)), opened);
    if (x.can === "sign-in") return button("Sign in", () => void run(() => client.call("reach.signIn", { coder: id }, 60000), () => setOpened(true)));
    if (x.state === "missing" && x.link) return button("Its website", () => void act(() => client.call("link.open", { url: x.link })));
  }
  if ((x.kind === "server" || x.kind === "plugin") && x.can === "sign-in" && x.server) return button("Sign in", () => void run(() => client.call("connect.signIn", { id: x.server }, 330000), `${x.name} is ready`), true);
  if (x.kind === "server" && x.state === "problem") return button("Try again", () => void run(() => client.call("mcp.reconnect", { id }, 90000)));
  return null;
}
