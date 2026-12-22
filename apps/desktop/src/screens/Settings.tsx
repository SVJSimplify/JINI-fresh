import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client, statusLabel, type ProviderKind, type ProviderKindInfo } from "../api";
import { checkModel } from "../chat";
import { Blank, Dot, Gate, Page, Rows, RowText, Section, Sure } from "../components/Page";
import { isTauri, loadCoreToken, plain, saveToken, storedToken, useAct, useCoreEvent, useOnline, useRpc, useStatus } from "../hooks";

export function Settings() {
  const online = useOnline();
  return (
    <Page title="Settings">
      {!online && <Connection />}
      {online && <Model />}
      <You />
      <Search />
      <ScreenControl />
      <Rules />
      <Engine />
      {online && <Connection />}
    </Page>
  );
}

const EMPTY: ProviderKindInfo = { configured: false, baseUrl: "", model: "", apiKeyMasked: "" };
const HINT: Record<ProviderKind, string> = { "openai-compatible": "https://api.openai.com/v1", anthropic: "https://api.anthropic.com" };

function Model() {
  const online = useOnline();
  const act = useAct();
  const [kinds, setKinds] = useState<Record<ProviderKind, ProviderKindInfo>>({ "openai-compatible": EMPTY, anthropic: EMPTY });
  const [active, setActive] = useState<ProviderKind | null>(null);
  const [kind, setKind] = useState<ProviderKind>("openai-compatible");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [listing, setListing] = useState(false);
  const [listErr, setListErr] = useState("");
  const [saving, setSaving] = useState(false);

  const use = (k: ProviderKind, from: typeof kinds) => {
    setKind(k);
    setBaseUrl(from[k].baseUrl);
    setModel(from[k].model);
    setKey("");
    setModels([]);
    setListErr("");
  };
  const load = async (first: boolean) => {
    const r = await client.providerKinds();
    setKinds(r.kinds);
    setActive(r.active);
    if (first) use(r.active ?? "openai-compatible", r.kinds);
  };
  useEffect(() => {
    if (online) void act(() => load(true));
  }, [online]);

  const info = kinds[kind];
  const url = baseUrl.trim() || HINT[kind];
  const canList = online && (!!key.trim() || info.configured || /localhost|127\.0\.0\.1/.test(url));
  const list = async () => {
    setListing(true);
    setListErr("");
    try {
      const m = await client.providerModels({ kind, baseUrl: url, apiKey: key.trim() });
      setModels(m);
      if (!m.length) setListErr("It answered, but listed no models. Type the name instead");
      else if (!model) setModel(m[0]!);
    } catch (e) {
      setListErr(plain(e));
    }
    setListing(false);
  };
  const save = async () => {
    setSaving(true);
    setListErr("");
    await act(async () => {
      await client.providerSet({ kind, baseUrl: url, apiKey: key.trim(), model: model.trim() });
      setKey("");
      setBaseUrl(url);
      await load(false);
      await checkModel();
    }, `Jini now thinks with ${model.trim()}`);
    setSaving(false);
  };

  return (
    <Section title="Language model" about="Jini's brain. Any OpenAI-style or Anthropic address works, also one on this PC" actions={active ? <Dot tone="live">{kinds[active].model}</Dot> : online ? <Dot tone="warn">Not set up</Dot> : undefined}>
      {online && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (model.trim() && !saving) void save();
          }}
        >
          <SegmentedControl label="Kind of service" value={kind} onChange={(k) => use(k as ProviderKind, kinds)}>
            <SegmentedControlItem value="openai-compatible" label="OpenAI style" />
            <SegmentedControlItem value="anthropic" label="Anthropic" />
          </SegmentedControl>
          <TextInput label="Address" value={baseUrl} onChange={setBaseUrl} placeholder={HINT[kind]} width="100%" autoComplete="off" hasSpellCheck={false} />
          <TextInput label="API key" type="password" value={key} onChange={setKey} placeholder={info.configured ? `Saved: ${info.apiKeyMasked}. Type to replace it` : "Paste the key"} width="100%" autoComplete="off" />
          <div className="pair-field">
            {models.length ? (
              <Selector label="Model" options={model && !models.includes(model) ? [model, ...models] : models} value={model} onChange={setModel} hasSearch={models.length > 8} width="100%" />
            ) : (
              <TextInput label="Model" value={model} onChange={setModel} placeholder="Model name" width="100%" autoComplete="off" hasSpellCheck={false} status={listErr ? { type: "error", message: listErr } : undefined} />
            )}
            <Button label={models.length ? "Type a name" : "List models"} onClick={() => (models.length ? setModels([]) : void list())} isLoading={listing} isDisabled={!canList} />
          </div>
          <div>
            <Button label="Save" variant="primary" type="submit" isLoading={saving} isDisabled={!model.trim()} />
          </div>
        </form>
      )}
    </Section>
  );
}

function You() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<{ callMe: string }>("profile.get"));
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

function Search() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<{ exa: string; parallel: string }>("search.get"));
  const [key, setKey] = useState("");
  if (!online || !r.data) return null;
  const save = (k: string) => act(() => client.call("search.set", { service: "exa", key: k }), k ? "Search key saved" : "Search key removed").then((ok) => ok && (setKey(""), r.reload()));
  return (
    <Section title="Web search" about="What you ask Jini to look up is sent to Exa, or to Parallel or DuckDuckGo when Exa does not answer. It works without a key, up to a daily limit">
      <form
        className="pair-field"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void save(key.trim());
        }}
      >
        <TextInput label="Exa key" isOptional type="password" value={key} onChange={setKey} placeholder={r.data.exa ? `Saved: ${r.data.exa}. Type to replace it` : "Raises the limit"} width="100%" autoComplete="off" />
        {r.data.exa && !key ? <Button label="Remove" variant="ghost" onClick={() => void save("")} /> : <Button label="Save" type="submit" isDisabled={!key.trim()} />}
      </form>
    </Section>
  );
}

type Freefall = { state: string; reason?: string; error?: string; enabled?: boolean; mode?: string };
const FF: Record<string, ["live" | "warn" | "off" | "bad", string]> = { ready: ["live", "Ready"], starting: ["warn", "Starting"], stopped: ["off", "Off"], unavailable: ["off", "Not available"], error: ["bad", "Not working"] };

function ScreenControl() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Freefall>("freefall.status"));
  useCoreEvent((e) => {
    if (e.type === "freefall.status") r.reload();
  });
  if (!online || !r.data) return null;
  const f = r.data;
  const [tone, word] = FF[f.state] ?? ["off", f.state];
  const on = f.enabled !== false;
  const set = (p: Record<string, unknown>) => act(() => client.call("freefall.set", { enabled: on, ...p }, 60000)).then(r.reload);
  return (
    <Section title="Screen control" about="Jini reads your apps as text, then clicks and types in them. It asks before it uses an app, and again before anything like Send, Delete or Pay. While it types or moves the mouse, press any key or click to take over" actions={<Dot tone={tone}>{word}</Dot>}>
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

interface Rule {
  id: string;
  tool: string;
  match?: string;
  effect: "allow" | "ask" | "deny";
}
const EFFECT: Record<Rule["effect"], [string, "live" | "warn" | "bad"]> = { allow: ["Allowed without asking", "live"], ask: ["Always asks", "warn"], deny: ["Never allowed", "bad"] };

function Rules() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Rule[]>("permissions.rules"));
  const tools = useRpc(() => client.call<{ name: string; summary: string }[]>("tools.list"));
  const style = useRpc(() => client.call<{ more: boolean }>("approvals.style"));
  const [tool, setTool] = useState("");
  const [match, setMatch] = useState("");
  const [effect, setEffect] = useState<Rule["effect"]>("allow");
  if (!online) return null;
  return (
    <Section title="Permissions" about="Jini does everyday things by itself. It always asks before it sends, pays, deletes, installs, changes security or account settings, takes a photo or gives out your details">
      {style.data && (
        <div className="stack">
          <Switch label="Ask me more often, also before Jini uses an app" value={style.data.more} changeAction={async (more) => void (await act(() => client.call("approvals.style", { more }), more ? "Jini asks more often" : "Jini only asks about the serious things").then(style.reload))} />
        </div>
      )}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tool) return;
          void act(() => client.call("permissions.setRule", { tool, match: match.trim() ? `*${match.trim().replace(/^\*|\*$/g, "")}*` : undefined, effect }), "Rule added").then((ok) => ok && (setTool(""), setMatch(""), r.reload()));
        }}
      >
        <Selector label="Action" options={(tools.data ?? []).map((t) => ({ value: t.name, label: t.name.replace(/^mcp_/, "").replace(/_/g, " ") }))} value={tool || undefined} onChange={setTool} hasSearch placeholder="Choose" width={190} />
        <TextInput label="Only if it mentions" value={match} onChange={setMatch} placeholder="youtube.com" isOptional width="100%" containerClassName="grow" />
        <Selector label="Then" options={[{ value: "allow", label: "Allow" }, { value: "ask", label: "Ask me" }, { value: "deny", label: "Never" }]} value={effect} onChange={(v) => setEffect(v as Rule["effect"])} width={120} />
        <Button label="Add" type="submit" isDisabled={!tool} />
      </form>
      <Gate r={r} empty={<Blank title="No rules yet" hint="Jini asks before anything risky" />}>
        {(d) => (
          <Rows items={d} id={(x) => x.id}>
            {(x) => (
              <>
                <Dot tone={EFFECT[x.effect][1]} />
                <RowText title={x.tool.replace(/_/g, " ")} meta={`${EFFECT[x.effect][0]}${x.match ? `, if it mentions ${x.match.replace(/^\*|\*$/g, "")}` : ""}`} />
                <Sure label={`Remove the rule for ${x.tool}`} title="Remove this rule?" description="Jini goes back to asking when it is unsure." onYes={() => act(() => client.call("permissions.removeRule", { id: x.id }), "Rule removed").then(r.reload)} />
              </>
            )}
          </Rows>
        )}
      </Gate>
    </Section>
  );
}

function Engine() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<{ engine: string }>("agent.engine.get"));
  if (!online || !r.data) return null;
  return (
    <Section title="Engine" about="What runs each turn. Tools, rules and approvals are the same in both">
      <div className="stack">
        <SegmentedControl label="Engine" value={r.data.engine} onChange={(engine) => void act(() => client.call("agent.engine.set", { engine }), "Engine changed").then(r.reload)}>
          <SegmentedControlItem value="jini" label="Jini" />
          <SegmentedControlItem value="cline" label="Cline" />
        </SegmentedControl>
        <p className="hush">Cline's agent loop is open source under Apache-2.0</p>
      </div>
    </Section>
  );
}

function Connection() {
  const s = useStatus();
  const [token, setToken] = useState("");
  const [note, setNote] = useState("");
  const link = (t: string) => {
    saveToken(t);
    client.start(t);
    setNote("");
    setToken("");
  };
  const connect = async () => {
    const t = (await loadCoreToken()) ?? storedToken();
    if (t) link(t);
    else setNote(isTauri() ? "The core has not started yet. Give it a few seconds, then try again" : "No saved token. Paste the one the core printed when it started");
  };
  const on = s === "connected";
  const field = (
    <form
      className="pair-field"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim()) link(token.trim());
      }}
    >
      <TextInput label="Core token" type="password" value={token} onChange={setToken} width="100%" autoComplete="off" status={s === "unauthorized" ? { type: "error", message: "The core turned this token down" } : undefined} />
      <Button label="Connect" type="submit" isDisabled={!token.trim()} />
    </form>
  );
  return (
    <Section title="Connection" actions={<Dot tone={on ? "live" : s === "connecting" ? "warn" : "bad"}>{statusLabel[s]}</Dot>}>
      <div className="stack">
        <div className="between">
          <p>{on ? "Linked to the core on this PC" : isTauri() ? "Jini links to its core by itself. If this stays, restart Jini" : "The core runs on this PC and prints a token when it starts"}</p>
          {on ? <Button label="Disconnect" size="sm" variant="ghost" onClick={() => client.stop()} /> : <Button label="Try again" size="sm" onClick={() => void connect()} />}
        </div>
        {note && <p className="care">{note}</p>}
        {on || isTauri() ? (
          <Collapsible trigger="Use a different token" defaultIsOpen={s === "unauthorized"}>
            {field}
          </Collapsible>
        ) : (
          field
        )}
      </div>
    </Section>
  );
}
