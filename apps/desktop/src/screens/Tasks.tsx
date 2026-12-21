import { client } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Gate, Panel } from "../components/ui";
import { RoutinesPanel } from "./AgentPanels";
import type { Goal } from "../api";

type Step = { status?: string };
const steps = (g: Goal): Step[] => (Array.isArray(g.plan) ? (g.plan as Step[]) : []);
// Plain chat turns that ran no tool are conversation, not tasks.
const isTask = (g: Goal) => steps(g).length > 0;
function progressOf(g: Goal): number {
  const p = steps(g);
  if (!p.length) return 0;
  return p.filter((x) => x.status === "done").length / p.length;
}
const LABEL: Record<string, string> = { completed: "Done", failed: "Didn't work", blocked: "Needs you", active: "Running", planning: "Planning", cancelled: "Cancelled" };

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
        <Gate r={g} empty="No tasks yet">
          {(all) => {
            const d = all.filter(isTask);
            return d.length === 0 ? <p className="dim small">Nothing yet. When Jini uses a tool for you, it shows up here.</p> : (
            <table className="tbl">
              <thead>
                <tr><th>Goal</th><th>Status</th><th>Progress</th></tr>
              </thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td className="goal-title">{x.title ?? (x as { objective?: string }).objective ?? "Untitled"}</td>
                    <td><span className={`status status-${x.status ?? "unknown"}`}>{LABEL[x.status ?? ""] ?? x.status ?? "—"}</span></td>
                    <td>
                      <div className="bar"><i style={{ width: `${Math.round(progressOf(x) * 100)}%` }} /></div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            );
          }}
        </Gate>
      </Panel>
      <RoutinesPanel />
      <Panel title="Automations">
        <Gate r={a} empty="No automations yet">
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
