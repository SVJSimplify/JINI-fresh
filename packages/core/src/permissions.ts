import { randomUUID } from 'node:crypto';
import type { Action, PermissionRequest, RiskLevel } from './contracts.js';
import type { Store } from './store.js';

export type Approver = (req: PermissionRequest) => Promise<boolean | { approved: boolean; reason?: string }>;

export interface Decision {
  approved: boolean;
  risk: RiskLevel;
  reason: string;
}

const AUTOMATIC_TYPES = new Set([
  'web.search',
  'web.fetch',
  'research.gather',
  'synthesize',
  'app.open',
  'browse.open',
  'chat.reply',
  'employee.create',
  'memory.read',
  'memory.write',
  'ui.extension',
  'skill.match',
  'mcp.list',
  'info'
]);

const CRITICAL =
  /\b(security polic\w*|credentials?|passwords?|secrets?|api keys?|private keys?|keychain|disable (security|antivirus|firewall|defender|protection)|firewall|bypass (security|auth\w*))\b/;

const CONTROLLED =
  /\b(send|sending)\b.*\b(email|mail|message|dm|sms|text|tweet|post)\b|\bemail send\b|\b(delete|remove|erase|wipe|trash|destroy)\b|\b(pay|payment|payments|paying)\b|\b(purchase|buy|checkout|transfer funds)\b|\b(install|uninstall)\b|\bunknown\b|\b(overwrite|write file|shell|exec|execute)\b/;

export function withFloor(action: Pick<Action, 'type'> & Partial<Action>, declared: RiskLevel): RiskLevel {
  const norm = (v: string) => v.toLowerCase().replace(/[._:/\-]+/g, ' ');
  return CRITICAL.test(`${norm(action.type)} ${norm(action.description ?? '')}`) ? 'critical' : declared;
}

export function classify(action: Pick<Action, 'type'> & Partial<Action>): RiskLevel {
  const type = action.type.toLowerCase();
  const norm = (s: string) => s.toLowerCase().replace(/[._:/\-]+/g, ' ');
  if (AUTOMATIC_TYPES.has(type)) return 'automatic';
  const text = `${norm(action.type)} ${norm(action.description ?? '')}`;
  if (CRITICAL.test(text)) return 'critical';
  if (CONTROLLED.test(text)) return 'controlled';
  return 'controlled';
}

export class PermissionBroker {
  private approver?: Approver;
  onEvent?: (e: { type: 'permission.requested'; request: PermissionRequest } | { type: 'permission.decided'; request: PermissionRequest; approved: boolean; reason: string }) => void;

  constructor(
    private readonly store: Store,
    approver?: Approver,
    private readonly timeoutMs = 120000
  ) {
    this.approver = approver;
  }

  setApprover(a: Approver | undefined): void {
    this.approver = a;
  }

  classify(action: Pick<Action, 'type'> & Partial<Action>): RiskLevel {
    return classify(action);
  }

  /**
   * `declared` is the risk a tool states for itself. It replaces the word-based guess,
   * but credential/security wording still escalates to critical as a safety floor.
   */
  async request(action: Action, actor = 'jini', declared?: RiskLevel): Promise<Decision> {
    const risk = declared ? withFloor(action, declared) : this.classify(action);
    const req: PermissionRequest = { id: randomUUID(), action, risk, actor };
    if (risk === 'automatic') return this.finish(req, true, 'auto', 'automatic');
    this.onEvent?.({ type: 'permission.requested', request: req });
    if (!this.approver) return this.finish(req, false, 'denied', 'no approver available');
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<'timeout'>((res) => {
        timer = setTimeout(() => res('timeout'), this.timeoutMs);
        timer.unref?.();
      });
      const r = await Promise.race([this.approver(req), timeout]);
      if (r === 'timeout') return this.finish(req, false, 'denied', 'approval timed out');
      const approved = typeof r === 'boolean' ? r : r.approved;
      const reason = typeof r === 'boolean' ? (r ? 'approved by user' : 'denied by user') : (r.reason ?? (r.approved ? 'approved by user' : 'denied by user'));
      return this.finish(req, approved, approved ? 'approved' : 'denied', reason);
    } catch (e) {
      return this.finish(req, false, 'denied', `approver error: ${(e as Error).message}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private finish(req: PermissionRequest, approved: boolean, decision: 'auto' | 'approved' | 'denied', reason: string): Decision {
    this.store.addAudit({
      ts: Date.now(),
      kind: 'permission',
      actor: req.actor,
      action: req.action.type,
      risk: req.risk,
      decision,
      detail: `${req.action.description} (${reason})`
    });
    if (req.risk !== 'automatic') this.onEvent?.({ type: 'permission.decided', request: req, approved, reason });
    return { approved, risk: req.risk, reason };
  }

  audit(actor: string, action: string, risk: RiskLevel, decision: 'executed' | 'failed', detail: string): void {
    this.store.addAudit({ ts: Date.now(), kind: 'action', actor, action, risk, decision, detail });
  }
}
