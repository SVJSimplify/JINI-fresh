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
      <Panel title="GOALS" right={<button className="btn" onClick={refresh} disabled={s !== "connected"}>REFRESH</button>}>
        <Gate r={g} empty="// NO GOALS">
          {(d) => (
            <table className="tbl">
              <thead>
                <tr><th>GOAL</th><th>STATUS</th><th>PROGRESS</th></tr>
              </thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td>{x.title}</td>
                    <td className="mono amber">{x.status ?? "—"}</td>
                    <td>
                      {typeof x.progress === "number" ? (
                        <div className="bar"><i style={{ width: `${Math.max(0, Math.min(100, x.progress))}%` }} /></div>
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
      <Panel title="AUTOMATIONS">
        <Gate r={a} empty="// NO AUTOMATIONS">
          {(d) => (
            <table className="tbl">
              <thead>
                <tr><th>NAME</th><th>TRIGGER</th><th>ENABLED</th><th>LAST RUN</th></tr>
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
