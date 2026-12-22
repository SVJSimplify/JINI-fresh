import type { Goal, StepStatus } from './contracts.js';

export interface MindNode {
  id: string;
  label: string;
  kind: 'goal' | 'group' | 'requirement' | 'entity' | 'decision' | 'assumption' | 'question' | 'step' | 'worker';
  status?: StepStatus;
}

export interface MindEdge {
  from: string;
  to: string;
  label?: string;
}

export interface MindMap {
  nodes: MindNode[];
  edges: MindEdge[];
}

export function toMindMap(goal: Goal): MindMap {
  const nodes: MindNode[] = [{ id: goal.id, label: goal.objective, kind: 'goal' }];
  const edges: MindEdge[] = [];
  const group = (key: string, label: string, kind: MindNode['kind'], items: string[]) => {
    if (!items.length) return;
    const gid = `${goal.id}:${key}`;
    nodes.push({ id: gid, label, kind: 'group' });
    edges.push({ from: goal.id, to: gid });
    items.forEach((it, i) => {
      const id = `${gid}:${i}`;
      nodes.push({ id, label: it, kind });
      edges.push({ from: gid, to: id });
    });
  };
  group('requirements', 'Requirements', 'requirement', goal.requirements.filter((r) => r.trim() !== goal.objective.trim()));
  group('entities', 'Entities', 'entity', goal.entities);
  // Bookkeeping lines (mode:, tools:, intent:) are for the log, not the map.
  group('decisions', 'Decisions', 'decision', goal.decisions.filter((d) => !/^(mode|tools|intent|engine|command):/.test(d)));
  group('assumptions', 'Assumptions', 'assumption', goal.assumptions);
  group('questions', 'Open questions', 'question', goal.openQuestions);
  if (goal.plan.length) {
    const pid = `${goal.id}:plan`;
    nodes.push({ id: pid, label: 'Plan', kind: 'group' });
    edges.push({ from: goal.id, to: pid });
    for (const s of goal.plan) {
      nodes.push({ id: s.id, label: s.title, kind: 'step', status: s.status });
      if (s.dependsOn.length) for (const d of s.dependsOn) edges.push({ from: d, to: s.id, label: 'then' });
      else edges.push({ from: pid, to: s.id });
    }
  }
  goal.activeWorkers.forEach((w, i) => {
    const id = `${goal.id}:worker:${i}`;
    nodes.push({ id, label: w, kind: 'worker' });
    edges.push({ from: goal.id, to: id, label: 'working' });
  });
  return { nodes, edges };
}
