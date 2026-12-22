import { useEffect, useMemo, useState } from "react";
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { Button } from "@astryxdesign/core/Button";
import { Markdown } from "@astryxdesign/core/Markdown";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { targetOf } from "../chat";
import { Blank, Dot, Offline, Page, Sure, Waiting, type Tone } from "../components/Page";
import { useAct, useOnline } from "../hooks";
import { count, isOpen, jobWord, stepWord, stopJob, tellJob, useJobs, wantedJob, wantJob, type Job, type JobStep } from "../jobs";
import { toolWords } from "../words";

const TONE: Record<JobStep["state"], Tone> = { done: "ok", doing: "live", failed: "bad", todo: "off", skipped: "off" };
const JOB_TONE: Record<Job["state"], Tone> = { working: "live", waiting: "warn", done: "ok", partly: "warn", failed: "bad", stopped: "off" };
const COL = 252;
const ROW = 112;

type StepNode = Node<{ step?: JobStep; job: Job; on: boolean }, "plan">;

function PlanNode({ data: { step: s, job, on } }: NodeProps<StepNode>) {
  if (!s)
    return (
      <div className="pn pn-goal">
        <strong>{job.goal}</strong>
        <small>{jobWord(job)}</small>
        <Handle type="source" position={Position.Bottom} />
      </div>
    );
  return (
    <div className={`pn pn-${s.replaced ? "skipped" : s.state}${on ? " pn-on" : ""}`}>
      <Handle type="target" position={Position.Top} />
      <strong>{s.text}</strong>
      <small>
        <Dot tone={s.replaced ? "off" : TONE[s.state]} />
        {stepWord(s)}
        {s.who !== "Jini" && <b>{s.who}</b>}
      </small>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
const TYPES = { plan: PlanNode };

/** From the goal down: every step stands under the ones whose results it needs. */
function layout(j: Job, picked: string): { nodes: StepNode[]; edges: Edge[] } {
  const by = new Map(j.steps.map((s) => [s.id, s]));
  const depth = new Map<string, number>();
  const deep = (s: JobStep, seen = new Set<string>()): number => {
    if (depth.has(s.id)) return depth.get(s.id)!;
    if (seen.has(s.id)) return 1;
    seen.add(s.id);
    const d = 1 + Math.max(0, ...s.needs.flatMap((n) => (by.has(n) ? [deep(by.get(n)!, seen)] : [])));
    depth.set(s.id, d);
    return d;
  };
  j.steps.forEach((s) => deep(s));
  const rows = new Map<number, JobStep[]>();
  for (const s of j.steps) rows.set(depth.get(s.id)!, [...(rows.get(depth.get(s.id)!) ?? []), s]);
  const node = (id: string, x: number, y: number, data: StepNode["data"]): StepNode => ({ id, type: "plan", position: { x: x - 116, y: y * ROW }, data });
  const nodes = [node("goal", 0, 0, { job: j, on: false })];
  for (const [y, list] of rows) list.forEach((s, i) => nodes.push(node(s.id, (i - (list.length - 1) / 2) * COL, y, { job: j, step: s, on: s.id === picked })));
  const edge = (a: string, b: JobStep): Edge => ({ id: `${a}-${b.id}`, source: a, target: b.id, animated: b.state === "doing" });
  const edges = j.steps.flatMap((s) => {
    // The last look needs everything. Only the ends of the chain are drawn into it.
    const from = s.check ? s.needs.filter((n) => !j.steps.some((x) => !x.check && x.needs.includes(n))) : s.needs;
    const real = from.filter((n) => by.has(n));
    return real.length ? real.map((n) => edge(n, s)) : [edge("goal", s)];
  });
  return { nodes, edges };
}

function Detail({ s }: { s: JobStep }) {
  return (
    <aside className="pd" aria-label="This step">
      <h2>{s.text}</h2>
      <p className="hush">
        {stepWord(s)}. {s.who === "Jini" ? "Jini does this one itself" : `Given to ${s.who}${s.why ? `, because ${s.why.replace(/^because\s+/i, "").replace(/\.$/, "")}` : ""}`}
      </p>
      {s.result && (
        <div className="pd-text">
          <Markdown className="md" contentWidth="100%" headingLevelStart={3}>
            {s.result}
          </Markdown>
        </div>
      )}
      {s.tools.length > 0 && (
        <>
          <h3>What was done for it</h3>
          <ul className="pd-tools">
            {s.tools.map((t, i) => (
              <li key={t.key ?? i}>
                <Dot tone={t.status === "ok" ? "ok" : t.status === "running" ? "live" : t.status === "cancelled" ? "off" : "bad"} />
                <span>
                  {toolWords(t.tool, t.status !== "ok")} {targetOf(t.args)}
                  {t.status !== "ok" && t.note && <small>{t.note}</small>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

const plainSteps = (j: Job, pick: (id: string) => void, on: string) => (
  <ol className="pl">
    {j.steps.map((s) => (
      <li key={s.id}>
        <button className={s.id === on ? "pl-on" : ""} onClick={() => pick(s.id)}>
          <Dot tone={s.replaced ? "off" : TONE[s.state]} />
          <span>{s.text}</span>
          <small>{s.who !== "Jini" ? `${s.who}. ` : ""}{stepWord(s)}</small>
        </button>
      </li>
    ))}
  </ol>
);

export function Visual() {
  const online = useOnline();
  const act = useAct();
  const all = useJobs();
  const plans = useMemo(() => all?.filter((j) => j.steps.length > 1) ?? null, [all]);
  const [id, setId] = useState(wantedJob());
  const [view, setView] = useState("map");
  const [step, setStep] = useState("");
  const job = plans?.find((j) => j.id === id) ?? plans?.[0];
  const s = job?.steps.find((x) => x.id === step) ?? job?.steps.find((x) => x.state === "doing") ?? job?.steps.filter((x) => x.state === "done" || x.state === "failed").at(-1) ?? job?.steps[0];
  const flow = useMemo(() => (job ? layout(job, s?.id ?? "") : null), [job, s?.id]);
  useEffect(() => () => wantJob(""), []);
  useEffect(() => setStep(""), [job?.id]);
  const n = job && count(job);

  return (
    <Page
      title="Plan map"
      about="How Jini plans a bigger task, who does each part, and how it is going"
      wide
      actions={
        !!plans?.length && (
          <>
            <Selector label="Task" isLabelHidden options={plans.map((j) => ({ value: j.id, label: j.goal.slice(0, 70) }))} value={job?.id} onChange={setId} size="sm" hasSearch={plans.length > 8} width={280} />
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
      ) : !plans ? (
        <Waiting />
      ) : !job || !flow || !s ? (
        <Blank title="No plans yet" hint='Ask for something with a few steps, like "find three good laptops under 60,000 and compare them"' />
      ) : (
        <>
          <div className="plan-head">
            <Dot tone={JOB_TONE[job.state]}>{jobWord(job)}</Dot>
            <span className="hush">
              {n!.done} of {n!.all} steps done
            </span>
            {job.draft && <Button label="Start" size="sm" variant="primary" onClick={() => void act(() => tellJob(job.id, "yes"))} />}
            {isOpen(job) && !job.draft && <Sure label="Stop this task" action="Stop" title="Stop this task?" description="What is done stays done. The rest is left out." onYes={() => act(() => stopJob(job.id))} />}
          </div>
          <div className="plan-both">
            {view === "map" ? (
              <div className="flow">
                <ReactFlow key={`${job.id}${job.steps.length}`} nodes={flow.nodes} edges={flow.edges} nodeTypes={TYPES} onNodeClick={(_, x) => x.id !== "goal" && setStep(x.id)} fitView fitViewOptions={{ maxZoom: 1, padding: 0.12 }} minZoom={0.3} colorMode="dark" nodesConnectable={false} nodesDraggable={false} edgesFocusable={false}>
                  <Background color="#262b29" gap={24} size={1} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>
            ) : (
              <div className="section section-body">{plainSteps(job, setStep, s.id)}</div>
            )}
            <Detail s={s} />
          </div>
        </>
      )}
    </Page>
  );
}
