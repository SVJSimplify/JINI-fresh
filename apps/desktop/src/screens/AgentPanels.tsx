import { useState, type FormEvent } from "react";
import { client } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Gate, Panel } from "../components/ui";

interface PluginInfo {
  name: string;
  version?: string;
  description?: string;
  enabled: boolean;
  source: string;
  skills: string[];
  commands: string[];
  agents: string[];
  hooks: { event: string; matcher?: string; command: string }[];
  mcp: { id: string; summary: string }[];
}

interface McpRow {
  id: string;
  name: string;
  transport: string;
  connected: boolean;
  tools?: number;
  error?: string;
}

interface Rule {
  id: string;
  tool: string;
  match?: string;
  effect: "allow" | "ask" | "deny";
}

interface Routine {
  id: string;
  title: string;
  description?: string;
  instructions: string;
  parameters?: { key: string; description?: string; default?: string }[];
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      after?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function PluginsPanel() {
  const on = useStatus() === "connected";
  const r = useRpc(() => client.call<PluginInfo[]>("plugins.list"));
  const [src, setSrc] = useState("");
  const a = useAction();
  const install = (e: FormEvent) => {
    e.preventDefault();
    void a.run(() => client.call("plugins.install", { source: src.trim() }, 600000), () => {
      setSrc("");
      r.reload();
    });
  };
  return (
    <Panel title="Plugins">
      <p className="dim small lead">Claude Code plugins work here as they are: skills, slash commands, helper agents, hooks and MCP servers. Jini shows what a plugin runs and asks before installing it</p>
      <form className="row" onSubmit={install}>
        <input value={src} onChange={(e) => setSrc(e.target.value)} placeholder="owner/repo, plugin@owner/marketplace, or a folder path" aria-label="Plugin source" disabled={!on} />
        <button className="btn primary" disabled={!on || a.busy || !src.trim()}>{a.busy ? "Installing…" : "Install"}</button>
      </form>
      {a.err && <p className="err small">{a.err}</p>}
      <Gate r={r} empty="No plugins yet">
        {(d) => (
          <div className="rows">
            {d.map((p) => (
              <div className="row-item" key={p.name}>
                <div className="row-main">
                  <b>{p.name}</b>
                  {p.version && <span className="faint small mono"> {p.version}</span>}
                  {p.description && <div className="dim small clamp-2">{p.description}</div>}
                  <div className="faint small meta">
                    {[p.skills.length && count(p.skills.length, "skill"), p.commands.length && count(p.commands.length, "command"), p.agents.length && count(p.agents.length, "helper"), p.hooks.length && count(p.hooks.length, "hook"), p.mcp.length && count(p.mcp.length, "MCP server")].filter(Boolean).join(" · ") || "Nothing to load"}
                  </div>
                </div>
                <label className="tgl-row compact" title={p.enabled ? "Turn off" : "Turn on"}>
                  <input type="checkbox" checked={p.enabled} onChange={(e) => void a.run(() => client.call("plugins.setEnabled", { name: p.name, enabled: e.target.checked }), r.reload)} />
                </label>
                <button className="btn ghost small" onClick={() => void a.run(() => client.call("plugins.remove", { name: p.name }), r.reload)}>Remove</button>
              </div>
            ))}
          </div>
        )}
      </Gate>
    </Panel>
  );
}

export function McpPanel() {
  const on = useStatus() === "connected";
  const r = useRpc(() => client.call<McpRow[]>("mcp.list", {}, 60000));
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const a = useAction();
  const add = (e: FormEvent) => {
    e.preventDefault();
    const t = target.trim();
    const isUrl = /^https?:\/\//.test(t);
    const [command, ...args] = t.split(/\s+/);
    void a.run(() => client.call("mcp.add", isUrl ? { name, url: t } : { name, command, args }, 60000), () => {
      setName("");
      setTarget("");
      r.reload();
    });
  };
  return (
    <Panel title="MCP servers" right={<button className="btn ghost small" onClick={r.reload} disabled={!on}>Check again</button>}>
      <form className="row" onSubmit={add}>
        <input className="w-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Server name" disabled={!on} />
        <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="https://… or a command, like npx -y @modelcontextprotocol/server-memory" aria-label="Server URL or command" disabled={!on} />
        <button className="btn" disabled={!on || a.busy || !name.trim() || !target.trim()}>Add</button>
      </form>
      {a.err && <p className="err small">{a.err}</p>}
      <Gate r={r} empty="No MCP servers yet">
        {(d) => (
          <div className="rows">
            {d.map((m) => (
              <div className="row-item" key={m.id}>
                <span className={`state-dot ${m.connected ? "live" : m.error ? "bad" : ""}`} aria-hidden />
                <div className="row-main">
                  <b>{m.name}</b>
                  <div className="faint small meta">{m.connected ? `${count(m.tools ?? 0, "tool")} · ${m.transport}` : m.error ? `Not connected: ${m.error}` : "Not connected"}</div>
                </div>
                <button className="btn ghost small" onClick={() => void a.run(() => client.call("mcp.reconnect", { id: m.id }, 60000), r.reload)}>Reconnect</button>
                {!m.id.startsWith("plugin_") && (
                  <button className="btn ghost small" onClick={() => void a.run(() => client.call("mcp.remove", { id: m.id }), r.reload)}>Remove</button>
                )}
              </div>
            ))}
          </div>
        )}
      </Gate>
    </Panel>
  );
}

const EFFECT: Record<Rule["effect"], string> = { allow: "Allow without asking", ask: "Always ask", deny: "Never allow" };

export function RulesPanel() {
  const on = useStatus() === "connected";
  const r = useRpc(() => client.call<Rule[]>("permissions.rules"));
  const [tool, setTool] = useState("");
  const [match, setMatch] = useState("");
  const [effect, setEffect] = useState<Rule["effect"]>("allow");
  const a = useAction();
  const add = (e: FormEvent) => {
    e.preventDefault();
    void a.run(() => client.call("permissions.setRule", { tool: tool.trim(), match: match.trim() || undefined, effect }), () => {
      setTool("");
      setMatch("");
      r.reload();
    });
  };
  return (
    <Panel title="Permission rules">
      <p className="dim small lead">Decide ahead of time which actions Jini may take without asking. Use * as a wildcard, like mcp_github_*. The last matching rule wins, and critical actions are always asked</p>
      <form className="row" onSubmit={add}>
        <input className="w-name mono" value={tool} onChange={(e) => setTool(e.target.value)} placeholder="Tool, like open_url" aria-label="Tool" disabled={!on} />
        <input className="mono" value={match} onChange={(e) => setMatch(e.target.value)} placeholder="Only when the input contains, like *youtube.com*" aria-label="Input pattern" disabled={!on} />
        <select value={effect} onChange={(e) => setEffect(e.target.value as Rule["effect"])} aria-label="Effect" disabled={!on}>
          <option value="allow">Allow</option>
          <option value="ask">Ask</option>
          <option value="deny">Never</option>
        </select>
        <button className="btn" disabled={!on || a.busy || !tool.trim()}>Add</button>
      </form>
      {a.err && <p className="err small">{a.err}</p>}
      <Gate r={r} empty="No rules yet. Jini asks before anything risky">
        {(d) => (
          <div className="rows">
            {d.map((x) => (
              <div className="row-item" key={x.id}>
                <div className="row-main">
                  <span className="mono">{x.tool}</span>
                  {x.match && <span className="faint small mono"> {x.match}</span>}
                </div>
                <span className={`effect effect-${x.effect}`}>{EFFECT[x.effect]}</span>
                <button className="btn ghost small" onClick={() => void a.run(() => client.call("permissions.removeRule", { id: x.id }), r.reload)}>Remove</button>
              </div>
            ))}
          </div>
        )}
      </Gate>
    </Panel>
  );
}

export function EnginePanel() {
  const on = useStatus() === "connected";
  const r = useRpc(() => client.call<{ engine: string; mode: string }>("agent.engine.get"));
  const a = useAction();
  const set = (p: Record<string, string>) => void a.run(() => client.call("agent.engine.set", p), r.reload);
  const engine = r.data?.engine ?? "jini";
  return (
    <Panel title="Agent">
      <div className="form">
        <div>
          <span className="dim small blk">Engine</span>
          <div className="seg" role="radiogroup" aria-label="Engine">
            {[
              ["jini", "Jini"],
              ["cline", "Cline loop"]
            ].map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={engine === v} className={`seg-btn${engine === v ? " on" : ""}`} onClick={() => set({ engine: v! })} disabled={!on}>
                {l}
              </button>
            ))}
          </div>
          <span className="faint small blk">The Cline loop is Cline's open-source agent runtime (Apache-2.0). Your tools, rules and approvals stay the same either way</span>
        </div>
      </div>
      {a.err && <p className="err small">{a.err}</p>}
    </Panel>
  );
}

export function RoutinesPanel() {
  const on = useStatus() === "connected";
  const r = useRpc(() => client.call<Routine[]>("routines.list"));
  const [recipe, setRecipe] = useState("");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const a = useAction();
  const run = (x: Routine) => {
    const values: Record<string, string> = {};
    for (const p of x.parameters ?? []) {
      const v = window.prompt(p.description ?? p.key, p.default ?? "");
      if (v === null) return;
      values[p.key] = v;
    }
    setNote(`Running ${x.title}…`);
    void a.run(async () => {
      const res = await client.call<{ reply: string }>("routines.run", { id: x.id, values }, 600000);
      setNote(res.reply);
    });
  };
  return (
    <Panel title="Routines" right={<button className="btn ghost small" onClick={() => setOpen((o) => !o)} disabled={!on}>{open ? "Close" : "Import recipe"}</button>}>
      <p className="dim small lead">Saved instructions you can run again. Ask Jini to save one, or paste a recipe in the Goose format</p>
      {open && (
        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(() => client.call("routines.save", { recipe }), () => {
              setRecipe("");
              setOpen(false);
              r.reload();
            });
          }}
        >
          <textarea className="mono" rows={7} value={recipe} onChange={(e) => setRecipe(e.target.value)} placeholder={"title: YouTube search\ninstructions: |\n  Open YouTube and search for {{topic}}.\nparameters:\n  - key: topic"} aria-label="Recipe" />
          <div>
            <button className="btn primary" disabled={a.busy || !recipe.trim()}>Save routine</button>
          </div>
        </form>
      )}
      {a.err && <p className="err small">{a.err}</p>}
      {note && <p className="small note">{note}</p>}
      <Gate r={r} empty="No routines yet">
        {(d) => (
          <div className="rows">
            {d.map((x) => (
              <div className="row-item" key={x.id}>
                <div className="row-main">
                  <b>{x.title}</b>
                  <div className="dim small clamp-2">{x.description ?? x.instructions}</div>
                </div>
                <button className="btn small" onClick={() => run(x)} disabled={!on || a.busy}>Run</button>
                <button className="btn ghost small" onClick={() => void a.run(() => client.call("routines.remove", { id: x.id }), r.reload)}>Remove</button>
              </div>
            ))}
          </div>
        )}
      </Gate>
    </Panel>
  );
}
