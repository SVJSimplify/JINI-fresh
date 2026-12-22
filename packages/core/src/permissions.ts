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

/** Sending, paying, deleting and the like, in a tool somebody else wrote. The name is all there is to go by. */
const LASTING = /(^|[_ .-])(send|post|publish|share|upload|invite|reply|forward|pay|buy|purchase|order|checkout|transfer|refund|delete|remove|erase|drop|purge|destroy|trash|revoke|install|uninstall|deploy|merge|grant|cancel|book)([_ .-]|$)/i;
/** Jini's own ways to delete something. */
const DELETES = /(^|[._])(remove|delete|forget|uninstall)([._]|$)/i;
export const lasting = (type: string): boolean => DELETES.test(type) || (/^mcp_/.test(type) && LASTING.test(type.replace(/([a-z])([A-Z])/g, '$1_$2')));

/** Money, deletions, installs, passwords and settings are answered on the screen, never by a spoken or typed yes. */
const SCREEN_ONLY = /\b(pay|paying|payment|buy|purchase|order|checkout|check out|donate|subscribe|transfer|refund|bank|card|delete|deleting|remove|erase|discard|trash|empty|format|reset|overwrite|replace|install|uninstall|password|passcode|pin|security|permission|sign out|log out|deactivate|close account)\b/i;
const SCREEN_ONLY_TYPES = /install|pairing|remove|delete/i;
export function wordsMayAnswer(req: PermissionRequest): boolean {
  return req.risk !== 'critical' && !SCREEN_ONLY_TYPES.test(req.action.type) && !SCREEN_ONLY.test(req.action.description);
}

const YES = /^(yes|yeah|yep|yup|sure|ok|okay|allow( it)?|approve|go ahead|do it|haan)([\s,.!]+(please|do it|go ahead|jini|genie))*[\s.!]*$/i;
const NO = /^(no|nope|nah|don'?t( do it)?|do not|stop|deny|refuse|cancel|nahi)([\s,.!]+(please|thanks|don'?t|stop|jini|genie))*[\s.!]*$/i;
export const yesOrNo = (text: string): boolean | undefined => (YES.test(text.trim()) ? true : NO.test(text.trim()) ? false : undefined);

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

const JOB_WAITS_MS = 12 * 3600000;

export class PermissionBroker {
  private approver?: Approver;
  /** What the user asked for that led to this, for the log. */
  whyFor?: (actor: string) => string | undefined;
  private readonly open = new Map<string, { req: PermissionRequest; answer: (r: { approved: boolean; reason?: string }) => void }>();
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

  refuseAll(reason: string): void {
    for (const w of [...this.open.values()]) w.answer({ approved: false, reason });
  }

  /** Questions somebody still has to answer. */
  waiting(actor?: string): PermissionRequest[] {
    return [...this.open.values()].map((w) => w.req).filter((r) => !actor || r.actor === actor || r.actor.startsWith(`${actor} `));
  }

  /**
   * An answer in words, typed or spoken by the user. It counts only when there is exactly one open
   * question it can belong to, and only for things that are not money, deletions, installs or passwords.
   */
  answerInWords(text: string): 'yes' | 'no' | 'on screen' | 'which' | undefined {
    const said = yesOrNo(text);
    if (said === undefined || !this.open.size) return undefined;
    if (this.open.size > 1) return 'which';
    const one = [...this.open.values()][0]!;
    if (said && !wordsMayAnswer(one.req)) return 'on screen';
    one.answer({ approved: said, reason: said ? 'approved by the user in words' : 'denied by the user in words' });
    return said ? 'yes' : 'no';
  }

  rulesUnreadable(): boolean {
    this.store.getSetting('permissions.rules');
    return this.store.damaged.has('permissions.rules');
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
    const once = risk === 'critical' || NEVER_REMEMBER.has(action.type) || lasting(action.type);
    const req: PermissionRequest = { id: randomUUID(), action, risk, actor, canRemember: !once };
    const rule = ruleFor(this.rules(), action.type, action.params);
    if (rule?.effect === 'deny') return this.finish(req, false, 'denied', `blocked by your rule for ${rule.tool}`);
    // A standing "allow" never skips the question for critical actions or installs.
    if (rule?.effect === 'allow' && !once) return this.finish(req, true, 'auto', `allowed by your rule for ${rule.tool}`);
    if (risk === 'automatic' && rule?.effect !== 'ask') return this.finish(req, true, 'auto', 'automatic');
    // Open before anybody hears of it, and closed before anybody hears the answer.
    const words = new Promise<{ approved: boolean; reason?: string; always?: boolean }>((answer) => this.open.set(req.id, { req, answer }));
    this.onEvent?.({ type: 'permission.requested', request: req });
    if (!this.approver) this.open.delete(req.id);
    if (!this.approver) return this.finish(req, false, 'denied', 'no approver available');
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<'timeout'>((res) => {
        // Work in the background asks when nobody may be at the PC, so its questions stay open for longer.
        timer = setTimeout(() => res('timeout'), /^job:/.test(actor) ? Math.max(this.timeoutMs, JOB_WAITS_MS) : this.timeoutMs);
        timer.unref?.();
      });
      const r = await Promise.race([this.approver(req), words, timeout]);
      this.open.delete(req.id);
      if (r === 'timeout') return this.finish(req, false, 'denied', 'approval timed out');
      const approved = typeof r === 'boolean' ? r : r.approved;
      if (typeof r === 'object' && r.always && approved && !once) this.addRule({ tool: action.type, effect: 'allow' });
      const reason = typeof r === 'boolean' ? (r ? 'approved by user' : 'denied by user') : (r.reason ?? (r.approved ? 'approved by user' : 'denied by user'));
      return this.finish(req, approved, approved ? 'approved' : 'denied', reason);
    } catch (e) {
      this.open.delete(req.id);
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
      detail: `${req.action.description} (${reason})`,
      why: this.whyFor?.(req.actor)?.slice(0, 200)
    });
    if (req.risk !== 'automatic') this.onEvent?.({ type: 'permission.decided', request: req, approved, reason });
    return { approved, risk: req.risk, reason };
  }

  audit(actor: string, action: string, risk: RiskLevel, decision: 'executed' | 'failed', detail: string): void {
    this.store.addAudit({ ts: Date.now(), kind: 'action', actor, action, risk, decision, detail, why: this.whyFor?.(actor)?.slice(0, 200) });
  }
}
