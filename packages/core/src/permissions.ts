import { randomUUID } from 'node:crypto';
import type { Action, PermissionRequest, RiskLevel } from './contracts.js';
import type { Store } from './store.js';

export type Approver = (req: PermissionRequest) => Promise<boolean | { approved: boolean; reason?: string; always?: boolean }>;

/**
 * A standing rule for tool calls: allow without asking, always ask, or never allow.
 * `tool` and `match` are wildcards (* matches anything); `match` is tested against the
 * call's arguments as JSON. The last matching rule wins. Pattern adapted from the
 * permission policy in sst/opencode (MIT).
 */
export interface PermissionRule {
  id: string;
  tool: string;
  match?: string;
  effect: 'allow' | 'ask' | 'deny';
}

export function wildcard(pattern: string, value: string): boolean {
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
  return re.test(value);
}

export function ruleFor(rules: PermissionRule[], tool: string, params: unknown): PermissionRule | undefined {
  const args = JSON.stringify(params ?? {});
  let hit: PermissionRule | undefined;
  for (const r of rules) if (wildcard(r.tool, tool) && (!r.match || wildcard(r.match, args))) hit = r;
  return hit;
}

/**
 * Actions that bring new code onto the machine, steps in an app that may not be undone, and the camera.
 * Each one is a separate decision, so a standing "always allow" is never kept or honoured for them.
 */
export const NEVER_REMEMBER = new Set(['plugin.install', 'capability.install', 'install_capability', 'mcp.install', 'pairing.start', 'app.careful', 'camera.photo', 'coder.start', 'coder.permission']);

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

/** `scan` is the text checked for security wording. Tools pass their own summary, not what the user typed. */
export function withFloor(action: Pick<Action, 'type'> & Partial<Action>, declared: RiskLevel, scan?: string): RiskLevel {
  const norm = (v: string) => v.toLowerCase().replace(/[._:/\-]+/g, ' ');
  return CRITICAL.test(`${norm(action.type)} ${norm(scan ?? action.description ?? '')}`) ? 'critical' : declared;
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

  rules(): PermissionRule[] {
    return this.store.getSetting<PermissionRule[]>('permissions.rules') ?? [];
  }

  addRule(r: Omit<PermissionRule, 'id'> & { id?: string }): PermissionRule {
    const rule: PermissionRule = { id: r.id ?? randomUUID(), tool: r.tool, match: r.match || undefined, effect: r.effect };
    const list = this.rules().filter((x) => x.id !== rule.id && !(x.tool === rule.tool && x.match === rule.match));
    list.push(rule);
    this.store.setSetting('permissions.rules', list);
    return rule;
  }

  removeRule(id: string): boolean {
    const list = this.rules();
    const next = list.filter((r) => r.id !== id);
    this.store.setSetting('permissions.rules', next);
    return next.length !== list.length;
  }

  classify(action: Pick<Action, 'type'> & Partial<Action>): RiskLevel {
    return classify(action);
  }

  /**
   * `declared` is the risk a tool states for itself. It replaces the word-based guess,
   * but credential/security wording still escalates to critical as a safety floor.
   */
  async request(action: Action, actor = 'jini', declared?: RiskLevel, scan?: string): Promise<Decision> {
    const risk = declared ? withFloor(action, declared, scan) : this.classify(action);
    const once = risk === 'critical' || NEVER_REMEMBER.has(action.type);
    const req: PermissionRequest = { id: randomUUID(), action, risk, actor, canRemember: !once };
    const rule = ruleFor(this.rules(), action.type, action.params);
    if (rule?.effect === 'deny') return this.finish(req, false, 'denied', `blocked by your rule for ${rule.tool}`);
    // A standing "allow" never skips the question for critical actions or installs.
    if (rule?.effect === 'allow' && !once) return this.finish(req, true, 'auto', `allowed by your rule for ${rule.tool}`);
    if (risk === 'automatic' && rule?.effect !== 'ask') return this.finish(req, true, 'auto', 'automatic');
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
      if (typeof r === 'object' && r.always && approved && !once) this.addRule({ tool: action.type, effect: 'allow' });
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
