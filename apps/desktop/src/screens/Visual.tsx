import { useEffect, useMemo, useState } from "react";
import { Background, Controls, ReactFlow, type Edge, type Node } from "@xyflow/react";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { client, type MindMap, type MindNode } from "../api";
import { Blank, Dot, Offline, Page, Waiting, type Tone } from "../components/Page";
import { useCoreEvent, useOnline, useRpc } from "../hooks";
import { toolWords } from "../words";

const TONE: Record<string, Tone> = { done: "ok", running: "live", failed: "bad", denied: "warn", pending: "off", skipped: "off", cancelled: "off" };
const statusOf = (n: MindNode) => (n as MindNode & { status?: string }).status ?? "";

const labelOf = (n: MindNode) => (n.kind === "step" ? toolWords(n.label, statusOf(n) !== "done") : n.label);

interface Branch {
  node: MindNode;
  kids: Branch[];
}

/** The map as a tree. Each node hangs under the first one that points at it, so loops cannot trap it. */
function tree(m: MindMap): Branch[] {
  const by = new Map(m.nodes.map((n) => [n.id, { node: n, kids: [] as Branch[] }]));
  const placed = new Set<string>();
  for (const e of m.edges) {
    const a = by.get(e.source);
    const b = by.get(e.target);
    if (!a || !b || placed.has(e.target) || e.source === e.target) continue;
    a.kids.push(b);
    placed.add(e.target);
  }
  return m.nodes.filter((n) => !placed.has(n.id)).map((n) => by.get(n.id)!);
}

const COL = 270;
const ROW = 64;

function layout(m: MindMap): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [];
  let y = 0;
  const walk = (b: Branch, depth: number): number => {
    const at = b.kids.map((k) => walk(k, depth + 1));
    const mid = at.length ? (at[0]! + at.at(-1)!) / 2 : y++ * ROW;
    nodes.push({ id: b.node.id, position: { x: depth * COL, y: mid }, data: { label: labelOf(b.node) }, className: `mm mm-${b.node.kind ?? "step"} mm-is-${statusOf(b.node)}`, sourcePosition: "right" as never, targetPosition: "left" as never });
    return mid;
  };
  tree(m).forEach((b) => walk(b, 0));
  const ids = new Set(nodes.map((n) => n.id));
  const live = new Set(m.nodes.filter((n) => statusOf(n) === "running").map((n) => n.id));
  return { nodes, edges: m.edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e, i) => ({ id: `e${i}`, source: e.source, target: e.target, animated: live.has(e.target) })) };
}

function Outline({ items }: { items: Branch[] }) {
  return (
    <ul className="outline">
      {items.map((b) => (
        <li key={b.node.id}>
          <span>
            {statusOf(b.node) && <Dot tone={TONE[statusOf(b.node)] ?? "off"} />}
            {labelOf(b.node)}
          </span>
          {b.kids.length > 0 && <Outline items={b.kids} />}
        </li>
      ))}
    </ul>
  );
}

export function Visual() {
  const online = useOnline();
  const goals = useRpc(() => client.goals());
  const [gid, setGid] = useState("");
  const [view, setView] = useState("map");
  const pick = goals.data?.some((g) => g.id === gid) ? gid : (goals.data?.[0]?.id ?? "");
  const map = useRpc(() => (pick ? client.mindmap(pick) : Promise.resolve(null)), [pick]);
  const flow = useMemo(() => (map.data ? layout(map.data) : null), [map.data]);
  useCoreEvent((e) => {
    if (e.type !== "goal.updated") return;
    goals.reload();
    if ((e.goal as { id?: string })?.id === pick) map.reload();
  });
  useEffect(() => {
    if (pick && pick !== gid) setGid(pick);
  }, [pick]);
  const titled = (goals.data ?? []).map((g) => ({ value: g.id, label: (g.title ?? String(g.objective ?? "Untitled")).slice(0, 70) }));

  return (
    <Page
      title="Plan map"
      about="How Jini broke a task down, and how each part went"
      wide
      actions={
        titled.length > 0 && (
          <>
            <Selector label="Task" isLabelHidden options={titled} value={pick} onChange={setGid} size="sm" hasSearch={titled.length > 8} width={280} />
            <SegmentedControl label="View" size="sm" value={view} onChange={setView}>
              <SegmentedControlItem value="map" label="Map" />
              <SegmentedControlItem value="list" label="List" />
            </SegmentedControl>
          </>
        )
      }
    >
      {!online ? (
        <Offline />
      ) : goals.err || map.err ? (
        <Blank tone="bad" title="That didn't load" hint={goals.err ?? map.err ?? ""} />
      ) : !goals.data || (pick && !map.data) ? (
        <Waiting />
      ) : !pick || !flow || !map.data ? (
        <Blank title="No tasks to map yet" hint="Ask Jini for something with a few steps" />
      ) : view === "list" ? (
        <div className="section section-body">
          <Outline items={tree(map.data)} />
        </div>
      ) : (
        <div className="flow">
          <ReactFlow key={pick} defaultNodes={flow.nodes} defaultEdges={flow.edges} nodes={flow.nodes} edges={flow.edges} fitView fitViewOptions={{ maxZoom: 1.1, padding: 0.15 }} minZoom={0.2} colorMode="dark" nodesConnectable={false} nodesDraggable={false} edgesFocusable={false}>
            <Background color="#262b29" gap={24} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      )}
    </Page>
  );
}
