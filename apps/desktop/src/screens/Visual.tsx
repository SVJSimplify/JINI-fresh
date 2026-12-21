import { useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, ReactFlow, type Edge, type Node } from "@xyflow/react";
import { client, type MindMap } from "../api";
import { useRpc, useStatus } from "../hooks";
import { Empty, Offline, Panel } from "../components/ui";

function layout(m: MindMap): { nodes: Node[]; edges: Edge[] } {
  const ids = new Set(m.nodes.map((n) => n.id));
  const adj = new Map<string, string[]>();
  const hasParent = new Set<string>();
  m.edges.forEach((e) => {
    if (!ids.has(e.source) || !ids.has(e.target)) return;
    adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    hasParent.add(e.target);
  });
  const roots = m.nodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id);
  const depth = new Map<string, number>();
  const q: string[] = [];
  (roots.length ? roots : m.nodes.slice(0, 1).map((n) => n.id)).forEach((r) => {
    depth.set(r, 0);
    q.push(r);
  });
  while (q.length) {
    const c = q.shift()!;
    (adj.get(c) ?? []).forEach((t) => {
      if (!depth.has(t)) {
        depth.set(t, depth.get(c)! + 1);
        q.push(t);
      }
    });
  }
  m.nodes.forEach((n) => {
    if (!depth.has(n.id)) depth.set(n.id, 0);
  });
  const cols = new Map<number, number>();
  const nodes: Node[] = m.nodes.map((n) => {
    const d = depth.get(n.id)!;
    const i = cols.get(d) ?? 0;
    cols.set(d, i + 1);
    return {
      id: n.id,
      position: { x: d * 240, y: i * 90 },
      data: { label: n.label },
      className: `mm-node holo-node${n.kind ? ` k-${n.kind.replace(/[^a-z0-9]/gi, "")}` : ""}`,
      draggable: true
    };
  });
  const edges: Edge[] = m.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e, i) => ({ id: `e${i}`, source: e.source, target: e.target, label: e.label, animated: true, className: "mm-edge" }));
  return { nodes, edges };
}

function toMermaid(m: MindMap): string {
  const esc = (s: string) => s.replace(/["\n]/g, " ");
  const l = ["graph LR"];
  m.nodes.forEach((n) => l.push(`  ${JSON.stringify(n.id).replace(/\W/g, "_")}["${esc(n.label)}"]`));
  m.edges.forEach((e) => l.push(`  ${e.source.replace(/\W/g, "_")} --> ${e.target.replace(/\W/g, "_")}`));
  return l.join("\n");
}

function MermaidView({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    void import("mermaid").then(async ({ default: mm }) => {
      mm.initialize({
        startOnLoad: false,
        theme: "base",
        securityLevel: "strict",
        themeVariables: { primaryColor: "#0a1e2d", primaryBorderColor: "#39d5ff", primaryTextColor: "#cfefff", lineColor: "#39d5ff", background: "#04070d", fontFamily: "JetBrains Mono, monospace" }
      });
      try {
        const { svg } = await mm.render(`mm${Date.now()}`, src);
        if (live && ref.current) ref.current.innerHTML = svg;
      } catch (e) {
        if (live) setErr((e as Error).message);
      }
    });
    return () => {
      live = false;
    };
  }, [src]);
  return err ? <Empty tone="red" text="Diagram failed" hint={err} /> : <div ref={ref} className="mermaid-box" />;
}

export function Visual() {
  const s = useStatus();
  const goals = useRpc(() => client.goals());
  const [gid, setGid] = useState("");
  const [mode, setMode] = useState<"flow" | "mermaid">("flow");
  const map = useRpc(() => (gid ? client.mindmap(gid) : Promise.resolve(null)), [gid]);
  const lay = useMemo(() => (map.data ? layout(map.data) : null), [map.data]);

  useEffect(() => {
    if (!gid && goals.data && goals.data.length) setGid(goals.data[0].id);
  }, [goals.data, gid]);

  return (
    <Panel
      title="Visual intelligence"
      right={
        <span className="row">
          <select value={gid} onChange={(e) => setGid(e.target.value)} disabled={!goals.data?.length} aria-label="Goal">
            {(goals.data ?? []).map((g) => (
              <option key={g.id} value={g.id}>{(g.title ?? (g as { objective?: string }).objective ?? "Untitled").slice(0, 60)}</option>
            ))}
          </select>
          <button className="btn" onClick={() => setMode(mode === "flow" ? "mermaid" : "flow")}>{mode === "flow" ? "Text view" : "Graph view"}</button>
        </span>
      }
    >
      {s !== "connected" ? (
        <Offline />
      ) : !gid ? (
        <Empty text="No tasks to map yet" hint="Give Jini a goal on Home and its plan appears here." />
      ) : map.err ? (
        <Empty tone="red" text="Request failed" hint={map.err} />
      ) : !map.data || map.data.nodes.length === 0 ? (
        <Empty text={map.loading ? "Loading…" : "Empty mind map"} />
      ) : mode === "mermaid" ? (
        <MermaidView src={toMermaid(map.data)} />
      ) : (
        <div className="flow">
          <ReactFlow nodes={lay!.nodes} edges={lay!.edges} fitView colorMode="dark" proOptions={{ hideAttribution: true }}>
            <Background color="#0f2f3f" gap={28} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      )}
    </Panel>
  );
}
