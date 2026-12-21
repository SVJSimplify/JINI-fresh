import { client } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Gate, Panel } from "../components/ui";

export function Tasks() {
  const g = useRpc(() => client.goals());
  const a = useRpc(() => client.automations());
  const s = useStatus();
  const refresh = () => {
    g.reload();
    a.reload();
  };
  return (
    <div className="stack">
      <Panel title="Goals" right={<button className="btn" onClick={refresh} disabled={s !== "connected"}>Refresh</button>}>
        <Gate r={g} empty="// NO GOALS">
          {(d) => (
            <table className="tbl">
              <thead>
                <tr><th>Goal</th><th>Status</th><th>Progress</th></tr>
              </thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td className="goal-title">{x.title ?? (x as { objective?: string }).objective ?? "Untitled"}</td>
                    <td><span className={`status status-${x.status ?? "unknown"}`}>{x.status ?? "—"}</span></td>
                    <td>
                      {typeof x.progress === "number" ? (
                        <div className="bar"><i style={{ width: `${Math.max(0, Math.min(100, x.progress <= 1 ? x.progress * 100 : x.progress))}%` }} /></div>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Gate>
      </Panel>
      <Panel title="Automations">
        <Gate r={a} empty="// NO AUTOMATIONS">
          {(d) => (
            <table className="tbl">
              <thead>
                <tr><th>Name</th><th>Trigger</th><th>Enabled</th><th>Last run</th></tr>
              </thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td>{x.name}</td>
                    <td className="mono">{x.trigger ?? "—"}</td>
                    <td className={x.enabled ? "accent mono" : "dim mono"}>{x.enabled ? "ON" : "OFF"}</td>
                    <td className="mono small">{x.lastRun ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Gate>
      </Panel>
    </div>
  );
}
