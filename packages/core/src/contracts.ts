import type { SpeechStatus } from './speech/index.js';
import type { Card } from './cards.js';
import type { ActiveItem } from './active.js';
import type { GlobeState } from './globe.js';
import type { Show } from './workshop.js';
import type { InstalledCapability } from './capabilities.js';
import type { Job } from './jobs.js';
import type { Run } from './runs.js';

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
  /** What "always allow" would cover, in words. Without it, every action of this type. */
  label?: string;
  /** "Always allow" covers only these, one rule each. `false`: this one is asked every time. */
  scopes?: Scope[] | false;
}

/** The part of an action a standing yes is for, such as the "Send" button in WhatsApp. */
export interface Scope {
  key: string;
  label: string;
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
  /** The id the model gave this call, and when it ran. */
  callId?: string;
  startedAt?: number;
  ms?: number;
}

/** What the model thought or said between two steps. */
export interface Aside {
  type: 'aside';
  id: string;
  kind: 'think' | 'say';
  text: string;
  at: number;
  ms?: number;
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

export type Schedule =
  | { kind: 'interval'; ms: number }
  | { kind: 'daily'; hour: number; minute: number }
  /** `days` are 0 (Sunday) to 6 (Saturday). */
  | { kind: 'weekly'; days: number[]; hour: number; minute: number }
  | { kind: 'once'; at: number };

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
  /** Intervals count from here until the first run. */
  createdAt?: number;
  lastRun?: number;
  history: AutomationRun[];
  /** The chat it was asked for in. What comes out is told there. */
  sessionId?: string;
  /** It only speaks up when something is different from the last time. */
  onlyNews?: boolean;
  /** Switched on again then. What was missed before that is nobody's loss. */
  since?: number;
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
  /** What the user had asked for when this happened. */
  why?: string;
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
  /** False when "always allow" is not offered: critical actions and installs. */
  canRemember?: boolean;
  /** What "always allow" would cover, in words. */
  remember?: string;
}

export type JiniEvent =
  | { type: 'goal.updated'; goal: Goal }
  | { type: 'step.started'; goalId: string; sessionId?: string; step: PlanStep }
  | { type: 'step.finished'; goalId: string; sessionId?: string; step: PlanStep }
  /** A thought or a remark on the way. Sent again with the same id while it grows. */
  | { type: 'aside'; sessionId?: string; aside: Aside }
  /** What a running command prints. */
  | { type: 'step.output'; sessionId?: string; callId: string; text: string }
  | { type: 'commands.changed' }
  /** A 3D model to show, and how. */
  | ({ type: 'workshop.show' } & Show)
  | { type: 'globe.changed'; state: GlobeState }
  /** What plays, and what Jini started that is still there. */
  | { type: 'active.changed'; items: ActiveItem[] }
  | { type: 'cards.changed'; cards: Card[]; /** The one that has just come up. */ fresh?: string }
  | { type: 'workshop.changed' }
  | { type: 'check.changed'; state: import('./checkup.js').CheckState }
  /** What a shared terminal printed. */
  | { type: 'shell.data'; id: string; data: string }
  | { type: 'shells.changed' }
  /** Jini opened one, so the user should see it. */
  | { type: 'shell.opened'; id: string }
  /** Jini's own ears and voice: whether they are set up. */
  | { type: 'voice.status'; status: SpeechStatus }
  | { type: 'message.delta'; goalId: string; sessionId?: string; text: string }
  | { type: 'turn.started'; goalId: string; sessionId: string; text: string }
  | { type: 'turn.finished'; goalId: string; sessionId: string }
  | { type: 'memory.changed' }
  | { type: 'run.updated'; run: Run }
  | { type: 'apps.changed'; added: number }
  /** Which chat the live bar is working in. */
  | { type: 'live.started'; sessionId: string }
  /** A plain command it carries out at once. */
  | { type: 'live.step'; tool: string; args: unknown }
  | { type: 'todos.updated'; sessionId: string; todos: { text: string; status: string }[] }
  | { type: 'plugins.changed' }
  | { type: 'reminder'; id: string; text: string }
  /** Jini opens one of its chats for the user. */
  | { type: 'chat.go'; sessionId: string }
  | { type: 'permission.requested'; request: PermissionRequest }
  | { type: 'permission.decided'; request: PermissionRequest; approved: boolean; reason: string }
  | { type: 'employee.created'; employee: Employee }
  | { type: 'employee.removed'; id: string }
  | { type: 'automation.created'; automation: Automation }
  | { type: 'automation.fired'; automation: Automation; run: AutomationRun }
  | { type: 'ui.extension'; goalId: string; spec: { title: string; description: string } }
  | { type: 'message'; goalId: string; sessionId?: string; text: string; spoken?: string; /** Told by itself, not as an answer. */ news?: boolean }
  | { type: 'job.updated'; job: Job }
  | { type: 'approvals.style'; more: boolean }
  /** A coding agent, a sign-in or a browser profile came, changed or went. */
  | { type: 'world.changed' }
  /** Something that is kept has changed. `topics` says what, so only the screens that show it look again. */
  | { type: 'changed'; topics: string[] }
  /** Jini opens one of its own screens for the user. */
  | ({ type: 'ui.ask'; id: string } & import('./pilot.js').Asked)
  | { type: 'ui.go'; place: string; /** Asked for by the user, who may be in another window. */ front?: boolean }
  | { type: 'undo.changed' }
  | { type: 'browser.status'; connected: boolean; tabs: { id: number; url: string; title: string; owned?: boolean }[] }
  | { type: 'capability.installed'; capability: InstalledCapability }
  | { type: 'device.paired'; device: { id: string; name: string; pairedAt: number; lastSeen: number } }
  | { type: 'device.revoked'; id: string }
  | { type: 'tunnel.status'; state: 'off' | 'starting' | 'up' | 'unavailable'; url?: string; changed: boolean; error?: string }
  | { type: 'session.updated'; sessionId: string }
  | { type: 'look.changed'; look: unknown }
  | { type: 'freefall.status'; status: { state: string; reason?: string; error?: string; port?: number } }
  | { type: 'extension.changed'; id: string; action: 'created' | 'updated' | 'rollback' | 'removed' };
