import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { dirname, join } from 'node:path';
import type { ProviderConfig } from './llm.js';
import type { McpManager } from './mcp.js';

/**
 * Screen and app control through Freefall (MIT, github.com/ELEVENCROWN9350/freefall,
 * a Windows port of github.com/walidboulanouar/freefall). Jini ships Freefall's
 * Windows build and runs its MCP server on loopback with a random bearer token;
 * the agent then sees Freefall's tools (observe, run_task, act, point, stop, set_mode).
 * Freefall starts in dry-run mode, where it plans but posts no input.
 */

export const FREEFALL_ID = 'freefall';

export type FreefallStatus = { state: 'unavailable'; reason: string } | { state: 'starting' } | { state: 'ready'; port: number } | { state: 'stopped' } | { state: 'error'; error: string };

export function defaultFreefallExe(env: NodeJS.ProcessEnv = process.env): string {
  return env.JINI_FREEFALL_EXE ?? join(dirname(process.execPath), 'freefall', 'Freefall.exe');
}

/** Environment that points Freefall at the same model endpoint Jini uses. */
export function freefallEnv(provider: ProviderConfig, token: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!/_API_KEY$/i.test(k) && !k.startsWith('FREEFALL_')) env[k] = v;
  env.FREEFALL_MCP_TOKEN = token;
  if (provider.kind === 'anthropic') {
    env.FREEFALL_PROVIDER = `anthropic:${provider.model}`;
    env.ANTHROPIC_API_KEY = provider.apiKey;
    env.FREEFALL_ANTHROPIC_BASE_URL = provider.baseUrl;
  } else {
    env.FREEFALL_PROVIDER = `openai-compatible:${provider.model}`;
    env.OPENAI_COMPATIBLE_API_KEY = provider.apiKey;
    env.FREEFALL_OPENAI_COMPATIBLE_BASE_URL = provider.baseUrl;
    if (/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(provider.baseUrl)) env.FREEFALL_ALLOW_CLEARTEXT_BASE_URL = '1';
  }
  env.PYTHONUNBUFFERED = '1';
  return env;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new Socket();
    sock.setTimeout(400);
    sock.once('connect', () => (sock.destroy(), resolve(true)));
    sock.once('timeout', () => (sock.destroy(), resolve(false)));
    sock.once('error', () => resolve(false));
    sock.connect(port, '127.0.0.1');
  });
}

export class FreefallBridge {
  private child?: ChildProcess;
  private status: FreefallStatus = { state: 'stopped' };

  constructor(
    private readonly mcp: Pick<McpManager, 'add' | 'remove' | 'connect'>,
    private readonly opts: { exe?: string; platform?: NodeJS.Platform; onStatus?: (s: FreefallStatus) => void; startTimeoutMs?: number } = {}
  ) {}

  getStatus(): FreefallStatus {
    return this.status;
  }

  private set(s: FreefallStatus): FreefallStatus {
    this.status = s;
    this.opts.onStatus?.(s);
    return s;
  }

  async start(provider: ProviderConfig | undefined): Promise<FreefallStatus> {
    if (this.status.state === 'ready' || this.status.state === 'starting') return this.status;
    if ((this.opts.platform ?? process.platform) !== 'win32') return this.set({ state: 'unavailable', reason: 'Screen control needs Windows 10 or 11.' });
    const exe = this.opts.exe ?? defaultFreefallExe();
    if (!existsSync(exe)) return this.set({ state: 'unavailable', reason: 'The screen-control component is not installed with this build.' });
    if (!provider) return this.set({ state: 'unavailable', reason: 'Set a model provider in Settings first.' });
    this.set({ state: 'starting' });
    try {
      const port = await freePort();
      const token = randomBytes(32).toString('hex');
      const child = spawn(exe, ['--brain-subprocess', 'mcp', '--http', `127.0.0.1:${port}`], { env: freefallEnv(provider, token), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); // windowed build: it needs real stdout/stderr handles
      this.child = child;
      let stderr = '';
      child.stdout?.resume();
      child.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)));
      child.once('exit', (code) => {
        if (this.child !== child) return;
        this.child = undefined;
        void this.mcp.remove(FREEFALL_ID).catch(() => undefined);
        this.set(code === 0 ? { state: 'stopped' } : { state: 'error', error: `screen control stopped (exit ${code}). ${stderr.split('\n').filter(Boolean).slice(-2).join(' ')}`.trim() });
      });
      const deadline = Date.now() + (this.opts.startTimeoutMs ?? 30000);
      while (!(await listening(port))) {
        if (!this.child) throw new Error(this.status.state === 'error' ? this.status.error : 'screen control exited during start-up');
        if (Date.now() > deadline) throw new Error(`screen control did not start within 30 seconds. ${stderr.split('\n').filter(Boolean).slice(-2).join(' ')}`.trim());
        await new Promise((r) => setTimeout(r, 300));
      }
      this.mcp.add({ id: FREEFALL_ID, name: FREEFALL_ID, transport: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { authorization: `Bearer ${token}` }, authorized: ['jini'] });
      await this.mcp.connect(FREEFALL_ID);
      return this.set({ state: 'ready', port });
    } catch (e) {
      this.stop();
      return this.set({ state: 'error', error: (e as Error).message });
    }
  }

  stop(): void {
    const c = this.child;
    this.child = undefined;
    c?.kill();
    void this.mcp.remove(FREEFALL_ID).catch(() => undefined);
    if (this.status.state !== 'error') this.set({ state: 'stopped' });
  }
}

/** Read-only Freefall tools run without asking; anything that can act on the screen asks first. */
export const FREEFALL_AUTOMATIC = new Set(['freefall_observe', 'freefall_task_status', 'freefall_tasks', 'freefall_stop']);
