import { useState } from "react";
import { client, type Candidate } from "../api";
import { McpPanel, PluginsPanel } from "./AgentPanels";
import { useCoreEvent, useRpc, useStatus } from "../hooks";
import { Empty, Gate, Offline, Panel, RiskBadge } from "../components/ui";

function CapCard({ c, action, label, busy, disabled }: { c: Candidate; action: () => void; label: string; busy: boolean; disabled: boolean }) {
  return (
    <li className="cap">
      <div className="cap-h">
        <span className="mono cy">{c.name}</span>
        <RiskBadge risk={c.risk} />
        {c.kind && <span className="badge mono">{c.kind.toUpperCase()}</span>}
      </div>
      {c.description && <div className="cap-d">{c.description}</div>}
      {c.source && <div className="mono small dim brk">{c.source}</div>}
      <div className="cap-a">
        <button className={`btn ${label === "Remove" ? "danger" : "primary"}`} onClick={action} disabled={disabled} aria-label={`${label.toLowerCase()} ${c.name}`}>
          {busy ? "..." : label}
        </button>
      </div>
    </li>
  );
}

export function Integrations() {
  const s = useStatus();
  const on = s === "connected";
  const installed = useRpc(() => client.capList());
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useCoreEvent((e) => {
    if (e.type === "capability.installed") installed.reload();
  });

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    setSearching(true);
    setErr("");
    setMsg("");
    try {
      setFound(await client.capSearch(v));
    } catch (x) {
      setFound(null);
      setErr(`SEARCH FAILED: ${(x as Error).message}`);
    } finally {
      setSearching(false);
    }
  };

  const install = async (c: Candidate) => {
    setBusy(c.id);
    setErr("");
    setMsg("");
    try {
      const r = await client.capInstall(c.id);
      if (r.ok === false || r.error) setErr(`INSTALL REFUSED: ${r.error ?? r.message ?? c.name}`);
      else {
        setMsg(`INSTALLED: ${c.name}`);
        installed.reload();
      }
    } catch (x) {
      setErr(`INSTALL FAILED: ${(x as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const remove = async (c: Candidate) => {
    setBusy(c.id);
    setErr("");
    setMsg("");
    try {
      await client.capRemove(c.id);
      setMsg(`REMOVED: ${c.name}`);
      installed.reload();
    } catch (x) {
      setErr(`REMOVE FAILED: ${(x as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const have = new Set((installed.data ?? []).map((c) => c.id));

  return (
    <div className="stack">
      <PluginsPanel />
      <McpPanel />
      <Panel title="Find skills and MCP servers">
        {!on ? (
          <Offline />
        ) : (
          <>
            <form className="row" onSubmit={(e) => void search(e)}>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search skills and MCP servers" aria-label="Search capabilities" />
              <button className="btn primary" disabled={searching || !q.trim()}>
                {searching ? "Searching…" : "Search"}
              </button>
            </form>
            <p className="dim small">Installing is a controlled action. Jini asks for your approval before anything is added.</p>
            {err && (
              <div className="err mono small" role="alert">
                {err}
              </div>
            )}
            {msg && (
              <div className="mono small cy" role="status">
                {msg}
              </div>
            )}
            {found === null ? (
              <Empty text="NO SEARCH YET" hint="Describe what you want Jini to be able to do." />
            ) : found.length === 0 ? (
              <Empty text="NO RESULTS" hint={`Nothing matched "${q.trim()}".`} />
            ) : (
              <ul className="caps">
                {found.map((c) => (
                  <CapCard key={c.id} c={c} label={have.has(c.id) ? "Installed" : "Install"} action={() => void install(c)} busy={busy === c.id} disabled={busy !== "" || have.has(c.id)} />
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>

      <Panel
        title="Installed capabilities"
        right={
          <button className="btn" onClick={installed.reload} disabled={!on}>
            Refresh
          </button>
        }
      >
        <Gate r={installed} empty="Nothing installed">
          {(d) => (
            <ul className="caps">
              {d.map((c) => (
                <CapCard key={c.id} c={c} label="Remove" action={() => void remove(c)} busy={busy === c.id} disabled={busy !== ""} />
              ))}
            </ul>
          )}
        </Gate>
      </Panel>
    </div>
  );
}
