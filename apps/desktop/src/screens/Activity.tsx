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
      xAxis: { type: "category", data: data.map((x) => x[0]), axisLabel: { color: "#7fb7c4", rotate: 30, fontFamily: "monospace" }, axisLine: { lineStyle: { color: "#1f4a55" } } },
      yAxis: { type: "value", minInterval: 1, axisLabel: { color: "#7fb7c4" }, splitLine: { lineStyle: { color: "#12313a" } } },
      series: [{ type: "bar", data: data.map((x) => x[1]), itemStyle: { color: "#27e6ff" }, barMaxWidth: 18 }],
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
      <Panel title="ACTIONS BY TYPE">
        <Gate r={r} empty="// NO AUDIT ENTRIES">{(d) => <Hist d={d} />}</Gate>
      </Panel>
      <Panel title="AUDIT LOG" right={<button className="btn" onClick={r.reload} disabled={s !== "connected"}>REFRESH</button>}>
        <Gate r={r} empty="// NO AUDIT ENTRIES">
          {(d) => (
            <table className="tbl">
              <thead>
                <tr><th>TIME</th><th>ACTOR</th><th>ACTION</th><th>DETAIL</th></tr>
              </thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td className="mono small">{typeof x.ts === "number" ? new Date(x.ts).toLocaleString() : x.ts}</td>
                    <td className="mono">{x.actor ?? "—"}</td>
                    <td className="mono accent">{x.action}</td>
                    <td className="small">{x.detail ?? ""}</td>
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
