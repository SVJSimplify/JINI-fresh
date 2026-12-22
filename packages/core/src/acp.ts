import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * A small client for the Agent Client Protocol (agentclientprotocol.com, version 1): JSON-RPC, one
 * message per line, over the agent's standard input and output. Jini offers the agent no files and no
 * terminal of its own; the agent uses its own, in the folder it was given, and asks through Jini.
 */

export interface AcpOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface AcpToolCall {
  toolCallId: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  locations?: { path: string }[];
  content?: unknown[];
}

export type AcpUpdate = { sessionUpdate: string; content?: { type?: string; text?: string }; entries?: { content: string; status: string }[] } & Partial<AcpToolCall> & Record<string, unknown>;

export interface AcpHandlers {
  update(u: AcpUpdate): void;
  /** Return the chosen option's id, or undefined to refuse. */
  permission(call: AcpToolCall, options: AcpOption[]): Promise<string | undefined>;
}

export interface AcpSpec {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

/** The agent answered with an error. `code` -32000 means it wants a sign-in. */
export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: unknown
  ) {
    super(message);
  }
}

export interface AcpInit {
  protocolVersion: number;
  agentInfo?: { name?: string; title?: string; version?: string };
  authMethods?: { id: string; name: string; description?: string }[];
}

export interface AcpSession {
  sessionId: string;
  modes?: { currentModeId?: string; availableModes?: { id: string; name: string }[] };
}

type Waiting = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/** Ends a process Jini started, and what that process started. Nothing else. */
export function endTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    else process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill();
  }
}

export class AcpClient {
  private readonly child: ChildProcess;
  private readonly waiting = new Map<number, Waiting>();
  private nextId = 0;
  private stderr = '';
  private gone?: Error;

  constructor(
    spec: AcpSpec,
    cwd: string,
    private readonly on: AcpHandlers
  ) {
    // Only fixed words reach the shell that a .cmd file needs. The task itself goes through standard input.
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(spec.command);
    this.child = spawn(shell ? `"${spec.command}"` : spec.command, spec.args, { cwd, env: spec.env, shell, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdin!.on('error', () => undefined);
    this.child.stderr!.on('data', (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-4000)));
    createInterface({ input: this.child.stdout! }).on('line', (l) => this.line(l));
    this.child.once('error', (e) => this.lost(new Error(`it could not be started: ${e.message}`)));
    this.child.once('exit', (code) => this.lost(new Error(`it stopped by itself (exit ${String(code)})${this.tail()}`)));
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private tail(): string {
    const t = this.stderr.trim().split('\n').filter((l) => l.trim() && !/^\s+at /.test(l)).at(-1);
    return t ? `: ${t.slice(0, 300)}` : '';
  }

  private lost(e: Error): void {
    this.gone ??= e;
    for (const w of this.waiting.values()) w.reject(this.gone);
    this.waiting.clear();
  }

  private send(m: Record<string, unknown>): void {
    if (this.gone) return;
    this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  }

  private line(l: string): void {
    let m: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string; data?: unknown } };
    try {
      m = JSON.parse(l) as typeof m;
    } catch {
      return; // Something printed a plain line.
    }
    if (!m || typeof m !== 'object') return;
    if (m.method) return void this.asked(m.method, m.params ?? {}, m.id);
    const w = typeof m.id === 'number' ? this.waiting.get(m.id) : undefined;
    if (!w) return;
    this.waiting.delete(m.id as number);
    if (m.error) w.reject(new AcpError(m.error.message ?? 'unknown error', m.error.code ?? 0, m.error.data));
    else w.resolve(m.result);
  }

  private async asked(method: string, params: Record<string, unknown>, id?: number | string): Promise<void> {
    if (method === 'session/update') return this.on.update((params.update ?? {}) as AcpUpdate);
    if (id === undefined) return;
    if (method === 'session/request_permission') {
      const options = Array.isArray(params.options) ? (params.options as AcpOption[]) : [];
      const pick = await this.on.permission((params.toolCall ?? { toolCallId: '' }) as AcpToolCall, options).catch(() => undefined);
      const known = options.some((o) => o.optionId === pick);
      return this.send({ id, result: { outcome: known ? { outcome: 'selected', optionId: pick } : { outcome: 'cancelled' } } });
    }
    this.send({ id, error: { code: -32601, message: `Jini does not offer ${method}` } });
  }

  call<T>(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    if (this.gone) return Promise.reject(this.gone);
    return new Promise<T>((resolve, reject) => {
      const id = ++this.nextId;
      const timer = timeoutMs ? setTimeout(() => (this.waiting.delete(id), reject(new Error(`it did not answer in ${Math.round(timeoutMs / 1000)} seconds${this.tail()}`))), timeoutMs) : undefined;
      const end = () => clearTimeout(timer);
      this.waiting.set(id, { resolve: (v) => (end(), resolve(v as T)), reject: (e) => (end(), reject(e)) });
      this.send({ id, method, params });
    });
  }

  initialize(timeoutMs = 60000): Promise<AcpInit> {
    return this.call<AcpInit>('initialize', { protocolVersion: 1, clientInfo: { name: 'jini', title: 'Jini', version: '0.1.0' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } }, timeoutMs);
  }

  newSession(cwd: string, timeoutMs = 90000): Promise<AcpSession> {
    return this.call<AcpSession>('session/new', { cwd, mcpServers: [] }, timeoutMs);
  }

  setMode(sessionId: string, modeId: string): Promise<unknown> {
    return this.call('session/set_mode', { sessionId, modeId }, 20000);
  }

  prompt(sessionId: string, text: string): Promise<{ stopReason: string }> {
    return this.call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
  }

  cancel(sessionId: string): void {
    this.send({ method: 'session/cancel', params: { sessionId } });
  }

  close(): void {
    const c = this.child;
    this.lost(new Error('it was stopped'));
    c.stdin!.end();
    endTree(c);
  }
}
