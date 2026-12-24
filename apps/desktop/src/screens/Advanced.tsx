import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ChevronRight } from "lucide-react";
import { client, statusLabel, type ProviderKind, type ProviderKindInfo } from "../api";
import { checkModel } from "../chat";
import { Blank, Dot, Gate, Page, Rows, RowText, Section, Sure } from "../components/Page";
import { DEEPER, go, type Place } from "../nav";
import { isTauri, loadCoreToken, plain, saveToken, storedToken, useAct, useOnline, useRpc, useStatus } from "../hooks";

export function Advanced() {
  const online = useOnline();
  return (
    <Page title="Advanced" about="Nothing here is needed for every day">
      {!online && <Connection />}
      <Section title="More screens" flush>
        <Links of={DEEPER} />
      </Section>
      {online && <Model />}
      <Rules />
      <Search />
      <Engine />
      {online && <Connection />}
    </Page>
  );
}

/** Doors to other screens, one line each. */
export function Links({ of }: { of: Place[] }) {
  return (
    <ul className="doors">
      {of.map(({ id, icon: Icon, label, about }) => (
        <li key={id}>
          <button onClick={() => go(id)}>
            <Icon size={17} strokeWidth={1.6} aria-hidden />
            <span>
              <strong>{label}</strong>
              <small>{about}</small>
            </span>
            <ChevronRight size={15} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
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
  /** Filled in once. After that it holds what the person types, also when the core restarts. */
  const filled = useRef(false);
  const load = async (first: boolean) => {
    const r = await client.providerKinds();
    setKinds(r.kinds);
    setActive(r.active);
    if (!first || filled.current) return;
    filled.current = true;
    use(r.active ?? "openai-compatible", r.kinds);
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
    <Section title="Your own model address" about="For any OpenAI-style or Anthropic service that is not on the list in Settings" actions={active ? <Dot tone="live">{kinds[active].model}</Dot> : online ? <Dot tone="warn">Not set up</Dot> : undefined}>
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

interface Rule {
  id: string;
  tool: string;
  match?: string;
  effect: "allow" | "ask" | "deny";
  label?: string;
}
const EFFECT: Record<Rule["effect"], [string, "live" | "warn" | "bad"]> = { allow: ["Allowed without asking", "live"], ask: ["Always asks", "warn"], deny: ["Never allowed", "bad"] };

function Rules() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Rule[]>("permissions.rules"));
  const tools = useRpc(() => client.call<{ name: string; summary: string }[]>("tools.list"));
  const [tool, setTool] = useState("");
  const [match, setMatch] = useState("");
  const [effect, setEffect] = useState<Rule["effect"]>("allow");
  if (!online) return null;
  return (
    <Section title="Rules" about="Exceptions for one kind of action. A rule for everything never covers the serious things, and paying is always asked">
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
      <Gate r={r} empty={<Blank title="No rules yet" hint="Most people never need one" />}>
        {(d) => (
          <Rows items={d} id={(x) => x.id}>
            {(x) => (
              <>
                <Dot tone={EFFECT[x.effect][1]} />
                <RowText title={x.label ?? x.tool.replace(/_/g, " ")} meta={`${EFFECT[x.effect][0]}${x.match ? `, if it mentions ${x.match.replace(/^\*|\*$/g, "")}` : ""}`} />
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
