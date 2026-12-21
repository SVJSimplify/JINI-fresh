import { useState } from "react";
import { client } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Gate, Panel } from "../components/ui";

export function Agents() {
  const r = useRpc(() => client.employees());
  const s = useStatus();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [msg, setMsg] = useState("");

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    try {
      await client.createEmployee({ name: name.trim(), role: role.trim() });
      setName("");
      setRole("");
      r.reload();
    } catch (x) {
      setMsg((x as Error).message);
    }
  };

  return (
    <div className="stack">
      <Panel title="Agents" right={<button className="btn" onClick={r.reload} disabled={s !== "connected"}>Refresh</button>}>
        <Gate r={r} empty="// NO AGENTS REGISTERED">
          {(d) => (
            <div className="cards">
              {d.map((a) => (
                <div className="card" key={a.id}>
                  <div className="mono accent">{a.name}</div>
                  <div className="dim clamp-3" title={a.role ?? ""}>{a.role ?? "—"}</div>
                  <div><span className={`status status-${a.status ?? "idle"}`}>{a.status ?? ""}</span></div>
                </div>
              ))}
            </div>
          )}
        </Gate>
      </Panel>
      <Panel title="New agent">
        <form className="row" onSubmit={create}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" required />
          <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="Role" required />
          <button className="btn primary" disabled={s !== "connected"}>Create</button>
        </form>
        {msg && <div className="err mono">{msg}</div>}
      </Panel>
    </div>
  );
}
