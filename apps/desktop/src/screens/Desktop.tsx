import { useMemo, useState } from "react";
import { client, type DesktopApp } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Gate, Panel } from "../components/ui";

export function DesktopScreen() {
  const s = useStatus();
  const wins = useRpc(() => client.desktopWindows());
  const apps = useRpc(() => client.desktopApps());
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    const all = apps.data ?? [];
    return f ? all.filter((a) => a.name.toLowerCase().includes(f)) : all;
  }, [apps.data, q]);

  const launch = async (a: DesktopApp) => {
    setBusy(a.path);
    setMsg("");
    try {
      await client.desktopLaunch(a);
      setMsg(`LAUNCH REQUESTED: ${a.name}`);
      wins.reload();
    } catch (e) {
      setMsg(`LAUNCH FAILED: ${(e as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="stack">
      <Panel
        title="Open windows"
        right={
          <button className="btn" onClick={wins.reload} disabled={s !== "connected"}>
            Refresh
          </button>
        }
      >
        <Gate r={wins} empty="NO WINDOWS REPORTED">
          {(d) => (
            <div className="tblw">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Process</th>
                    <th>Handle</th>
                  </tr>
                </thead>
                <tbody>
                  {d.map((w) => (
                    <tr key={String(w.handle)}>
                      <td>{w.title || "(untitled)"}</td>
                      <td className="mono">{w.process}</td>
                      <td className="mono small dim">{String(w.handle)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Gate>
      </Panel>

      <Panel
        title="App launcher"
        right={
          <button className="btn" onClick={apps.reload} disabled={s !== "connected"}>
            Refresh
          </button>
        }
      >
        <div className="row bar-row">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter applications" aria-label="Filter applications" disabled={s !== "connected"} />
        </div>
        <Gate r={apps} empty="NO APPLICATIONS REPORTED">
          {() =>
            shown.length === 0 ? (
              <div className="empty-ln mono small">NO MATCH FOR "{q.trim()}"</div>
            ) : (
              <ul className="applist">
                {shown.map((a) => (
                  <li key={a.path} className="app">
                    <div className="app-n">
                      <span>{a.name}</span>
                      <span className="mono small dim brk">{a.path}</span>
                    </div>
                    <button className="btn" onClick={() => void launch(a)} disabled={busy !== ""} aria-label={`Launch ${a.name}`}>
                      {busy === a.path ? "..." : "LAUNCH"}
                    </button>
                  </li>
                ))}
              </ul>
            )
          }
        </Gate>
        {msg && (
          <div className="mono small amber" role="status">
            {msg}
          </div>
        )}
      </Panel>
    </div>
  );
}
