import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts";
import { client, type AuditEntry } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Gate, Panel } from "../components/ui";

function Hist({ d }: { d: AuditEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const data = useMemo(() => {
    const m = new Map<string, number>();
    d.forEach((x) => m.set(x.action, (m.get(x.action) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [d]);
  useEffect(() => {
    if (!ref.current) return;
    const c = echarts.init(ref.current);
    c.setOption({
      grid: { left: 36, right: 8, top: 10, bottom: 50 },
      xAxis: { type: "category", data: data.map((x) => x[0]), axisLabel: { color: "#8fc4d6", rotate: 30, fontFamily: "JetBrains Mono, monospace" }, axisLine: { lineStyle: { color: "#1c5468" } } },
      yAxis: { type: "value", minInterval: 1, axisLabel: { color: "#8fc4d6", fontFamily: "JetBrains Mono, monospace" }, splitLine: { lineStyle: { color: "#0f2f3f" } } },
      series: [{ type: "bar", data: data.map((x) => x[1]), itemStyle: { color: "#39d5ff" }, barMaxWidth: 18 }],
      animation: !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    });
    const r = () => c.resize();
    window.addEventListener("resize", r);
    return () => {
      window.removeEventListener("resize", r);
      c.dispose();
    };
  }, [data]);
  return <div ref={ref} className="chart" />;
}

export function Activity() {
  const r = useRpc(() => client.audit());
  const s = useStatus();
  return (
    <div className="stack">
      <Panel title="Actions by type">
        <Gate r={r} empty="// NO AUDIT ENTRIES">{(d) => <Hist d={d} />}</Gate>
      </Panel>
      <Panel title="Audit log" right={<button className="btn" onClick={r.reload} disabled={s !== "connected"}>Refresh</button>}>
        <Gate r={r} empty="// NO AUDIT ENTRIES">
          {(d) => (
            <table className="tbl">
              <thead>
                <tr><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th></tr>
              </thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td className="mono small">{typeof x.ts === "number" ? new Date(x.ts).toLocaleString() : x.ts}</td>
                    <td className="mono">{x.actor ?? "—"}</td>
                    <td className="mono accent">{x.action}</td>
                    <td className="small"><div className="clamp-2" title={x.detail ?? ""}>{x.detail ?? ""}</div></td>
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
