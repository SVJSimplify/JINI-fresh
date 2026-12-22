import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Action, RiskLevel } from './contracts.js';
import type { PermissionBroker } from './permissions.js';

export interface BrowserSocket {
  send(data: string, cb?: (err?: Error) => void): void;
  close(code?: number, reason?: string): void;
}

export interface BrowserTab {
  id: number;
  url: string;
  title: string;
  owned: boolean;
}

export interface BrowserStatus {
  connected: boolean;
  tabs: BrowserTab[];
}

export type BrowserResult = Record<string, unknown>;

const tabId = z.number().int().nonnegative();

const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('tabs') }),
  z.object({ action: z.literal('navigate'), url: z.string().min(1).max(4096), tabId: tabId.optional(), show: z.boolean().optional() }),
  z.object({ action: z.literal('read'), tabId }),
  z.object({ action: z.literal('click'), tabId, selector: z.string().min(1).max(1024).optional(), text: z.string().min(1).max(512).optional() }),
  z.object({ action: z.literal('type'), tabId, selector: z.string().min(1).max(1024), text: z.string().max(10000), submit: z.boolean().optional() }),
  z.object({ action: z.literal('screenshot'), tabId }),
  z.object({ action: z.literal('close'), tabId })
]);

export type BrowserAction = z.infer<typeof ActionSchema>;

export interface BrowserBridgeOptions {
  bridgeToken: string;
  broker?: PermissionBroker;
  timeoutMs?: number;
  onStatus?: (s: BrowserStatus) => void;
}

export class BrowserError extends Error {
  constructor(
    readonly code: 'not_connected' | 'invalid' | 'denied' | 'timeout' | 'refused' | 'remote' | 'disconnected',
    message: string
  ) {
    super(message);
    this.name = 'BrowserError';
  }
}

interface Pending {
  socket: BrowserSocket;
  resolve: (r: BrowserResult) => void;
  reject: (e: BrowserError) => void;
  timer: NodeJS.Timeout;
}

const PASSWORD_FIELD = /pass(word|wd|code|phrase)?\b|\bpwd\b|\bpin\b|\botp\b|\bcvv\b|\bcvc\b|\bsecret\b/i;
const CARD_NUMBER = /(?:\d[ -]?){13,19}/;
const SECRET_TEXT =
  /\b(sk|pk|ghp|gho|xox[bp]|AKIA|AIza)[-_A-Za-z0-9]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b[A-Fa-f0-9]{32,}\b|\b(password|passwd|passcode|cvv|cvc|iban|routing number|account number|ssn|social security)\b/i;
const PAYMENT_CLICK = /\b(buy|pay|purchase|checkout|check out|place order|confirm order|subscribe|donate|transfer|send money|delete|remove|unsubscribe|confirm|authorize|allow|grant)\b/i;
const MAX_PENDING = 64;

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function looksSensitive(text: string): boolean {
  if (SECRET_TEXT.test(text)) return true;
  const m = CARD_NUMBER.exec(text);
  if (m) {
    const d = m[0].replace(/\D/g, '');
    if (d.length >= 13 && d.length <= 19 && luhn(d)) return true;
  }
  return false;
}

export function targetsPasswordField(selector: string): boolean {
  if (/type\s*=\s*["']?password/i.test(selector)) return true;
  return PASSWORD_FIELD.test(selector.replace(/[#.[\]="'_-]+/g, ' '));
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'unknown';
  }
}

function safeHttpUrl(raw: string): string | undefined {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(raw) ? raw : `https://${raw}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function redact(a: BrowserAction): Record<string, unknown> {
  if (a.action !== 'type') return { ...a };
  return { ...a, text: `[${a.text.length} chars]` };
}

export class BrowserBridge {
  private socket?: BrowserSocket;
  private tabs = new Map<number, BrowserTab>();
  private pending = new Map<string, Pending>();
  private locks = new Map<string, Promise<void>>();
  private readonly timeoutMs: number;

  constructor(private readonly opts: BrowserBridgeOptions) {
    this.timeoutMs = opts.timeoutMs ?? 30000;
  }

  status(): BrowserStatus {
    return { connected: this.socket !== undefined, tabs: [...this.tabs.values()] };
  }

  handleMessage(socket: BrowserSocket, raw: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      this.reply(socket, { error: 'invalid json' });
      return;
    }
    if (typeof msg !== 'object' || msg === null) {
      this.reply(socket, { error: 'invalid message' });
      return;
    }
    const m = msg as Record<string, unknown>;
    if (m.method === 'browser.hello') {
      this.hello(socket, m.params);
      return;
    }
    if (socket !== this.socket) {
      this.reply(socket, { error: 'handshake required' });
      return;
    }
    if (m.method === 'browser.ping') {
      this.reply(socket, { method: 'browser.pong' });
      return;
    }
    if (m.method === 'browser.tabs') {
      this.setTabs((m.params as { tabs?: unknown } | undefined)?.tabs);
      return;
    }
    if (typeof m.id === 'string') this.settle(socket, m.id, m);
  }

  handleClose(socket: BrowserSocket): void {
    if (socket !== this.socket) return;
    this.socket = undefined;
    this.tabs.clear();
    this.failPending(socket, 'extension disconnected');
    this.emit();
  }

  classify(a: BrowserAction): RiskLevel {
    switch (a.action) {
      case 'tabs':
      case 'navigate':
      case 'read':
      case 'screenshot':
        return 'automatic';
      case 'close':
        return this.tabs.get(a.tabId)?.owned ? 'automatic' : 'controlled';
      case 'click':
        if (!this.tabs.get(a.tabId)?.owned) return 'controlled';
        return PAYMENT_CLICK.test(`${a.text ?? ''} ${a.selector ?? ''}`) ? 'controlled' : 'automatic';
      case 'type':
        if (!this.tabs.get(a.tabId)?.owned) return 'controlled';
        return looksSensitive(a.text) ? 'controlled' : 'automatic';
    }
  }

  async run(input: unknown): Promise<BrowserResult> {
    const parsed = ActionSchema.safeParse(input);
    if (!parsed.success) {
      throw new BrowserError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    }
    const a = parsed.data;
    if (a.action === 'navigate') {
      const u = safeHttpUrl(a.url);
      if (!u) throw new BrowserError('invalid', 'only http(s) urls are allowed');
      a.url = u;
    }
    if (a.action === 'click' && a.selector === undefined && a.text === undefined) {
      throw new BrowserError('invalid', 'click needs selector or text');
    }
    if (a.action === 'type' && targetsPasswordField(a.selector)) {
      // SECURITY: never type into password or secret fields
      throw new BrowserError('refused', 'typing into password fields is not allowed');
    }
    if (!this.socket) throw new BrowserError('not_connected', 'browser extension not connected');
    await this.authorize(a);
    const key = 'tabId' in a && a.tabId !== undefined ? `tab:${a.tabId}` : a.action === 'tabs' ? 'tabs' : 'new';
    try {
      const res = await this.withLock(key, () => this.send(a));
      this.audit(a, 'executed', 'ok');
      this.learn(a, res);
      return res;
    } catch (e) {
      this.audit(a, 'failed', (e as Error).message);
      throw e;
    }
  }

  private async authorize(a: BrowserAction): Promise<void> {
    const risk = this.classify(a);
    if (risk === 'automatic') return;
    const broker = this.opts.broker;
    if (!broker) throw new BrowserError('denied', `${a.action} requires approval and no broker is configured`);
    const t = 'tabId' in a && a.tabId !== undefined ? this.tabs.get(a.tabId) : undefined;
    const where = t ? hostOf(t.url) : 'unknown page';
    const why = t?.owned ? 'sensitive content' : 'page not created by Jini';
    const action: Action = {
      type: `browser.${a.action}`,
      description: `browser ${a.action} on ${where} (${why})`,
      params: { ...redact(a), host: where }
    };
    const d = await broker.request(action, 'browser');
    if (!d.approved) throw new BrowserError('denied', d.reason);
  }

  private audit(a: BrowserAction, decision: 'executed' | 'failed', detail: string): void {
    this.opts.broker?.audit('browser', `browser.${a.action}`, this.classify(a), decision, detail.slice(0, 300));
  }

  private learn(a: BrowserAction, res: BrowserResult): void {
    if (a.action === 'tabs') {
      this.setTabs(res.tabs);
      return;
    }
    if (a.action === 'close') {
      this.tabs.delete(a.tabId);
      this.emit();
      return;
    }
    if (a.action === 'navigate' && typeof res.tabId === 'number') {
      this.tabs.set(res.tabId, {
        id: res.tabId,
        url: typeof res.url === 'string' ? res.url : a.url,
        title: typeof res.title === 'string' ? res.title : '',
        owned: true
      });
      this.emit();
    }
  }

  private setTabs(v: unknown): void {
    if (!Array.isArray(v)) return;
    this.tabs.clear();
    for (const t of v) {
      if (typeof t !== 'object' || t === null) continue;
      const r = t as Record<string, unknown>;
      if (typeof r.id !== 'number') continue;
      this.tabs.set(r.id, {
        id: r.id,
        url: typeof r.url === 'string' ? r.url : '',
        title: typeof r.title === 'string' ? r.title : '',
        owned: r.owned === true
      });
    }
    this.emit();
  }

  private hello(socket: BrowserSocket, params: unknown): void {
    const token = (params as { bridgeToken?: unknown } | undefined)?.bridgeToken;
    if (typeof token !== 'string' || !this.tokenOk(token)) {
      this.reply(socket, { method: 'browser.denied', error: 'bad bridge token' });
      try {
        socket.close(4401, 'bad bridge token');
      } catch {
        return;
      }
      return;
    }
    const prev = this.socket;
    this.socket = socket;
    if (prev && prev !== socket) {
      this.failPending(prev, 'extension replaced by new connection');
      try {
        prev.close(4000, 'replaced');
      } catch {
        this.tabs.clear();
      }
    }
    this.reply(socket, { method: 'browser.welcome' });
    this.emit();
  }

  private tokenOk(token: string): boolean {
    const a = Buffer.from(token);
    const b = Buffer.from(this.opts.bridgeToken);
    return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
  }

  private failPending(socket: BrowserSocket, reason: string): void {
    for (const [id, p] of this.pending) {
      if (p.socket !== socket) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new BrowserError('disconnected', reason));
    }
  }

  private settle(socket: BrowserSocket, id: string, m: Record<string, unknown>): void {
    const p = this.pending.get(id);
    if (!p || p.socket !== socket) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    if (typeof m.error === 'string') p.reject(new BrowserError('remote', m.error));
    else if (typeof m.result === 'object' && m.result !== null) p.resolve(m.result as BrowserResult);
    else p.resolve({});
  }

  private send(a: BrowserAction): Promise<BrowserResult> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new BrowserError('not_connected', 'browser extension not connected'));
    if (this.pending.size >= MAX_PENDING) return Promise.reject(new BrowserError('invalid', 'too many pending browser requests'));
    const id = randomUUID();
    const limit = a.action === 'navigate' ? Math.max(this.timeoutMs, 45000) : this.timeoutMs;
    return new Promise<BrowserResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BrowserError('timeout', `browser ${a.action} timed out`));
      }, limit);
      timer.unref?.();
      this.pending.set(id, { socket, resolve, reject, timer });
      try {
        socket.send(JSON.stringify({ id, method: 'browser.action', params: a }), (err) => {
          if (!err) return;
          const p = this.pending.get(id);
          if (!p) return;
          clearTimeout(p.timer);
          this.pending.delete(id);
          reject(new BrowserError('disconnected', `send failed: ${err.message}`));
        });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new BrowserError('disconnected', `send failed: ${(e as Error).message}`));
      }
    });
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const cur = new Promise<void>((r) => {
      release = r;
    });
    const tail = prev.then(() => cur);
    this.locks.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  private reply(socket: BrowserSocket, body: Record<string, unknown>): void {
    try {
      socket.send(JSON.stringify(body));
    } catch {
      return;
    }
  }

  private emit(): void {
    this.opts.onStatus?.(this.status());
  }
}
