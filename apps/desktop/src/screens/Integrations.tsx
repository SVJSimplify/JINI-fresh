import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client, type Candidate } from "../api";
import { Blank, count, Dot, Gate, Offline, Page, Rows, RowText, Section, Sure } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";

interface PluginInfo {
  name: string;
  version?: string;
  description?: string;
  enabled: boolean;
  skills: string[];
  commands: string[];
  agents: string[];
  hooks: unknown[];
  mcp: { id: string; summary: string; needs: string[] }[];
}

interface McpRow {
  id: string;
  name: string;
  transport: string;
  connected: boolean;
  tools?: number;
  error?: string;
  needsSignIn?: boolean;
}

export function Integrations() {
  return (
    <Page title="Plugins and servers" about="Every way to add something, also by address or command">
      <Finder />
      <Plugins />
      <Mcp />
    </Page>
  );
}

const RISK: Record<string, ["success" | "warning" | "error", string]> = { low: ["success", "Low risk"], automatic: ["success", "Low risk"], medium: ["warning", "Medium risk"], controlled: ["warning", "Medium risk"], high: ["error", "High risk"], critical: ["error", "High risk"] };
const KIND: Record<string, string> = { skill: "Skill", "mcp-npm": "MCP server", "mcp-remote": "Online MCP server" };

function Risk({ risk }: { risk: Candidate["risk"] }) {
  const [variant, label] = RISK[typeof risk === "string" ? risk : (risk?.level ?? "")] ?? ["warning", "Risk unknown"];
  return <Badge variant={variant} label={label} />;
}

function Finder() {
  const online = useOnline();
  const act = useAct();
  const have = useRpc(() => client.capList());
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState("");
  useCoreEvent((e) => {
    if (e.type === "capability.installed") have.reload();
  });
  const ids = new Set((have.data ?? []).map((c) => c.id));

  const search = async () => {
    if (!q.trim() || busy) return;
    setBusy("search");
    setAsked(q.trim());
    await act(async () => setFound(await client.capSearch(q.trim())));
    setBusy("");
  };
  const install = async (c: Candidate) => {
    setBusy(c.id);
    await act(async () => {
      const r = await client.capInstall(c.id);
      if (r.ok === false || r.error) throw new Error(String(r.error ?? r.message ?? "it was refused"));
    }, `${c.name} is installed`);
    setBusy("");
    have.reload();
  };

  return (
    <>
      <Section title="Find something new" about="Searches public skills and MCP servers. Jini asks you before it installs anything">
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <TextInput label="What should Jini be able to do?" isLabelHidden type="search" startIcon="search" value={q} onChange={setQ} placeholder="Read PDFs, check GitHub, control Spotify" isDisabled={!online} width="100%" containerClassName="grow" hasClear />
          <Button label="Search" type="submit" isDisabled={!online || !q.trim()} isLoading={busy === "search"} />
        </form>
        {found && !found.length && <Blank title={`Nothing found for "${asked}"`} hint="Try a plainer word for it" />}
        {!!found?.length && (
          <Rows items={found} id={(c) => c.id}>
            {(c) => (
              <>
                <RowText title={c.name} meta={`${KIND[c.kind ?? ""] ?? c.kind ?? ""}${c.source ? `, ${c.source}` : ""}`}>
                  {c.description}
                </RowText>
                <Risk risk={c.risk} />
                <Button label={`Install ${c.name}`} size="sm" onClick={() => void install(c)} isLoading={busy === c.id} isDisabled={!!busy || ids.has(c.id)}>
                  {ids.has(c.id) ? "Installed" : "Install"}
                </Button>
              </>
            )}
          </Rows>
        )}
      </Section>
      {!!have.data?.length && (
        <Section title="Installed from search" flush>
          <Rows items={have.data} id={(c) => c.id}>
            {(c) => (
              <>
                <RowText title={c.name} meta={`${KIND[c.kind ?? ""] ?? c.kind ?? ""}${Array.isArray(c.tools) && c.tools.length ? `, ${count(c.tools.length, "tool")}` : ""}`} />
                <Sure
                  label={`Remove ${c.name}`}
                  title={`Remove ${c.name}?`}
                  description="Jini loses what it could do with it. You can install it again later."
                  onYes={() =>
                    act(async () => {
                      const r = (await client.capRemove(c.id)) as { ok?: boolean; error?: string };
                      if (r.ok === false) throw new Error(r.error ?? "it could not be removed");
                    }, `${c.name} is removed`).then(have.reload)
                  }
                />
              </>
            )}
          </Rows>
        </Section>
      )}
    </>
  );
}

function Plugins() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<PluginInfo[]>("plugins.list"));
  const bad = useRpc(() => client.call<{ name: string; error: string }[]>("plugins.failures"));
  const [src, setSrc] = useState("");
  const [busy, setBusy] = useState(false);
  const install = async () => {
    if (!src.trim() || busy) return;
    setBusy(true);
    const ok = await act(() => client.call("plugins.install", { source: src.trim() }, 600000), "Plugin installed");
    setBusy(false);
    if (ok) setSrc("");
    r.reload();
  };
  return (
    <Section title="Claude Code plugins" about="Skills, slash commands, helpers and hooks, used as they are. You see what a plugin runs before it is installed">
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void install();
        }}
      >
        <TextInput label="Where the plugin is" isLabelHidden value={src} onChange={setSrc} placeholder="owner/repo, plugin@owner/marketplace, or a folder" isDisabled={!online} width="100%" containerClassName="grow" hasSpellCheck={false} />
        <Button label="Install" type="submit" isDisabled={!online || !src.trim()} isLoading={busy} />
      </form>
      {bad.data?.map((b) => (
        <p className="care" key={b.name}>
          {b.name} could not be read and is switched off. {b.error}
        </p>
      ))}
      <Gate r={r} empty={<Blank title="No plugins yet" hint="Any public Claude Code plugin on GitHub works" />}>
        {(d) => (
          <Rows items={d} id={(p) => p.name}>
            {(p) => {
              const has = [p.skills.length && count(p.skills.length, "skill"), p.commands.length && count(p.commands.length, "command"), p.agents.length && count(p.agents.length, "helper"), p.hooks.length && count(p.hooks.length, "hook"), p.mcp.length && count(p.mcp.length, "MCP server")].filter(Boolean);
              const needs = [...new Set(p.mcp.flatMap((m) => m.needs))];
              return (
                <>
                  <RowText title={<>{p.name} {p.version && <small>{p.version}</small>}</>} meta={has.join(", ")}>
                    {p.description}
                  </RowText>
                  <Switch label={`Use ${p.name}`} isLabelHidden value={p.enabled} changeAction={async (on) => void (await act(() => client.call("plugins.setEnabled", { name: p.name, enabled: on }), on ? `${p.name} is on` : `${p.name} is off`).then(r.reload))} />
                  <Sure label={`Remove ${p.name}`} title={`Remove ${p.name}?`} description="Its skills, commands and servers go with it." onYes={() => act(() => client.call("plugins.remove", { name: p.name }), `${p.name} is removed`).then(r.reload)} />
                  {needs.length > 0 && p.enabled && <Keys plugin={p.name} needs={needs} onDone={r.reload} />}
                </>
              );
            }}
          </Rows>
        )}
      </Gate>
    </Section>
  );
}

/** A plugin's server waits until it has the values it asks for. */
export function Keys({ plugin, needs, onDone }: { plugin: string; needs: string[]; onDone: () => void }) {
  const act = useAct();
  const [values, setValues] = useState<Record<string, string>>({});
  const ready = needs.every((n) => values[n]?.trim());
  return (
    <form
      className="inline-form row-extra"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void act(() => client.call("plugins.setValues", { name: plugin, values }), "Saved. It connects by itself").then(onDone);
      }}
    >
      {needs.map((n) => (
        <TextInput key={n} label={n.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())} type="password" value={values[n] ?? ""} onChange={(v) => setValues((x) => ({ ...x, [n]: v }))} placeholder="Needed before it can start" width="100%" containerClassName="grow" autoComplete="off" />
      ))}
      <Button label="Save" type="submit" isDisabled={!ready} />
    </form>
  );
}

/** Splits a command line the way a shell would, so a quoted path with spaces stays whole. */
export function splitCommand(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
}

function Mcp() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<McpRow[]>("mcp.list", {}, 90000));
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const t = target.trim();
    if (!name.trim() || !t || busy) return;
    const [command, ...args] = splitCommand(t);
    setBusy(true);
    const ok = await act(async () => {
      const h = await client.call<McpRow>("mcp.add", /^https?:\/\//.test(t) ? { name, url: t } : { name, command, args }, 90000);
      if (!h.connected) throw new Error(`Saved, but it isn't answering yet: ${h.error ?? "no reply"}`);
    }, `${name} is connected`);
    setBusy(false);
    if (ok) {
      setName("");
      setTarget("");
    }
    r.reload();
  };
  if (!online) return <Section title="MCP servers"><Offline /></Section>;
  return (
    <Section title="MCP servers" about="Other programs and services that give Jini tools" actions={<Button label="Check again" size="sm" variant="ghost" onClick={r.reload} isLoading={r.loading} />}>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextInput label="Name" value={name} onChange={setName} placeholder="memory" width={160} />
        <TextInput label="Address or command" value={target} onChange={setTarget} placeholder="https://... or npx -y @modelcontextprotocol/server-memory" width="100%" containerClassName="grow" hasSpellCheck={false} />
        <Button label="Add" type="submit" isDisabled={!name.trim() || !target.trim()} isLoading={busy} />
      </form>
      <Gate r={r} empty={<Blank title="No servers yet" />}>
        {(d) => (
          <Rows items={d} id={(m) => m.id}>
            {(m) => (
              <>
                <Dot tone={m.connected ? "live" : m.error ? "bad" : "off"} />
                <RowText title={m.name} meta={m.connected ? count(m.tools ?? 0, "tool") : m.error ? `Not connected. ${m.error}` : "Not connected"} />
                {!m.connected && <Button label={`Reconnect ${m.name}`} size="sm" variant="ghost" clickAction={async () => void (await act(() => client.call("mcp.reconnect", { id: m.id }, 90000)).then(r.reload))}>Reconnect</Button>}
                {!m.id.startsWith("plugin_") && <Sure label={`Remove ${m.name}`} title={`Remove ${m.name}?`} description="Jini loses the tools it brings." onYes={() => act(() => client.call("mcp.remove", { id: m.id }), `${m.name} is removed`).then(r.reload)} />}
              </>
            )}
          </Rows>
        )}
      </Gate>
    </Section>
  );
}
