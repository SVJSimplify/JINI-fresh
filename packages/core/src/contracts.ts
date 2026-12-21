import type { InstalledCapability } from './capabilities.js';

export type RiskLevel = 'automatic' | 'controlled' | 'critical';

export interface Capability {
  id: string;
  kind: 'skill' | 'mcp' | 'builtin';
  name: string;
  description: string;
  risk: RiskLevel;
}

export interface Action {
  type: string;
  description: string;
  params: Record<string, unknown>;
}

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'denied' | 'skipped' | 'cancelled';

export interface PlanStep {
  id: string;
  title: string;
  action: Action;
  risk: RiskLevel;
  status: StepStatus;
  dependsOn: string[];
  employeeId?: string;
  result?: string;
  error?: string;
  /** Exact tool outcome when the step was a tool call: ok, failed, rejected_args, denied, not_possible, unknown_tool. */
  outcome?: string;
}

export type GoalStatus = 'planning' | 'active' | 'blocked' | 'completed' | 'failed' | 'cancelled';

export interface Goal {
  id: string;
  objective: string;
  requirements: string[];
  entities: string[];
  decisions: string[];
  assumptions: string[];
  plan: PlanStep[];
  activeWorkers: string[];
  completed: string[];
  openQuestions: string[];
  progress: number;
  status: GoalStatus;
  createdAt: number;
  updatedAt: number;
}

export type EmployeeStatus = 'idle' | 'busy' | 'disabled';

export interface Employee {
  id: string;
  name: string;
  role: string;
  instructions: string;
  skills: string[];
  mcpServers: string[];
  permissions: string[];
  status: EmployeeStatus;
  stats: { done: number; failed: number };
}

export type Schedule = { kind: 'interval'; ms: number } | { kind: 'daily'; hour: number; minute: number };

export type AutomationAction = { type: 'handle'; text: string } | { type: 'notify'; message: string };

export interface AutomationRun {
  at: number;
  ok: boolean;
  result: string;
}

export interface Automation {
  id: string;
  name: string;
  schedule: Schedule;
  action: AutomationAction;
  enabled: boolean;
  lastRun?: number;
  history: AutomationRun[];
}

export interface AuditEvent {
  id?: number;
  ts: number;
  kind: 'permission' | 'action' | 'system';
  actor: string;
  action: string;
  risk: RiskLevel;
  decision: 'auto' | 'approved' | 'denied' | 'executed' | 'failed';
  detail: string;
}

export type IntentName =
  | 'research'
  | 'automation'
  | 'create_employee'
  | 'delete_employee'
  | 'open_app'
  | 'browse'
  | 'install_capability'
  | 'ui_extension'
  | 'chat';

export interface PermissionRequest {
  id: string;
  action: Action;
  risk: RiskLevel;
  actor: string;
}

export type JiniEvent =
  | { type: 'goal.updated'; goal: Goal }
  | { type: 'step.started'; goalId: string; step: PlanStep }
  | { type: 'step.finished'; goalId: string; step: PlanStep }
  | { type: 'permission.requested'; request: PermissionRequest }
  | { type: 'permission.decided'; request: PermissionRequest; approved: boolean; reason: string }
  | { type: 'employee.created'; employee: Employee }
  | { type: 'employee.removed'; id: string }
  | { type: 'automation.created'; automation: Automation }
  | { type: 'automation.fired'; automation: Automation; run: AutomationRun }
  | { type: 'ui.extension'; goalId: string; spec: { title: string; description: string } }
  | { type: 'message'; goalId: string; text: string }
  | { type: 'browser.status'; connected: boolean; tabs: { id: number; url: string; title: string; owned?: boolean }[] }
  | { type: 'capability.installed'; capability: InstalledCapability }
  | { type: 'device.paired'; device: { id: string; name: string; pairedAt: number; lastSeen: number } }
  | { type: 'device.revoked'; id: string }
  | { type: 'tunnel.status'; state: 'off' | 'starting' | 'up' | 'unavailable'; url?: string; changed: boolean; error?: string }
  | { type: 'session.updated'; sessionId: string }
  | { type: 'voice.status'; status: { state: string; progress?: number; item?: string; error?: string; downloadBytes?: number } }
  | { type: 'voice.speechStart'; client: string }
  | { type: 'freefall.status'; status: { state: string; reason?: string; error?: string; port?: number } }
  | { type: 'voice.transcript'; client: string; text: string }
  | { type: 'voice.audio'; id: string; seq: number; sampleRate: number; pcm: string; last: boolean }
  | { type: 'extension.changed'; id: string; action: 'created' | 'updated' | 'rollback' | 'removed' };
