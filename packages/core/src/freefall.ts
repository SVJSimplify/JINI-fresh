import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { dirname, join } from 'node:path';
import type { ProviderConfig } from './llm.js';
import type { McpManager } from './mcp.js';
import { z } from 'zod/v4';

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
export function freefallEnv(provider: ProviderConfig, token: string, base: NodeJS.ProcessEnv = process.env, mode: ScreenMode = 'drive'): NodeJS.ProcessEnv {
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
  if (mode === 'drive') env.FREEFALL_DRIVE_ALLOWED = '1';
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
    private readonly opts: { exe?: string; platform?: NodeJS.Platform; onStatus?: (s: FreefallStatus) => void; startTimeoutMs?: number; mode?: () => ScreenMode } = {}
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
    let mine: ChildProcess | undefined;
    try {
      const port = await freePort();
      const token = randomBytes(32).toString('hex');
      const child = spawn(exe, ['--brain-subprocess', 'mcp', '--http', `127.0.0.1:${port}`], { env: freefallEnv(provider, token, process.env, this.opts.mode?.() ?? 'drive'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); // windowed build: it needs real stdout/stderr handles
      this.child = child;
      mine = child;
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
        // Stopped or restarted while waiting: this attempt is over and must not touch the new one.
        if (this.child && this.child !== child) return this.status;
        if (!this.child) throw new Error(this.status.state === 'error' ? this.status.error : 'screen control exited during start-up');
        if (Date.now() > deadline) throw new Error(`screen control did not start within 30 seconds. ${stderr.split('\n').filter(Boolean).slice(-2).join(' ')}`.trim());
        await new Promise((r) => setTimeout(r, 300));
      }
      this.mcp.add({ id: FREEFALL_ID, name: FREEFALL_ID, transport: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { authorization: `Bearer ${token}` }, authorized: ['jini'] });
      await this.mcp.connect(FREEFALL_ID);
      return this.set({ state: 'ready', port });
    } catch (e) {
      if (mine && this.child && this.child !== mine) return this.status;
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

/** Raw Freefall tools the model never sees: `use_app` wraps them so results are always verified. */
export const FREEFALL_HIDDEN = new Set(['freefall_run_task', 'freefall_task_status', 'freefall_tasks', 'freefall_act', 'freefall_set_mode', 'freefall_decide']);

export type ScreenMode = 'guide' | 'background' | 'drive';

function textOf(r: unknown): string {
  const c = (r as { content?: { type: string; text?: string }[] } | undefined)?.content;
  return Array.isArray(c) ? c.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n') : JSON.stringify(r ?? '');
}

function jsonOf(r: unknown): Record<string, unknown> {
  const sc = (r as { structuredContent?: unknown } | undefined)?.structuredContent;
  if (sc && typeof sc === 'object') {
    const res = (sc as { result?: unknown }).result;
    return (res && typeof res === 'object' ? res : sc) as Record<string, unknown>;
  }
  try {
    return JSON.parse(textOf(r)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * One tool for doing things inside apps. It starts a Freefall task in the chosen mode,
 * waits for Freefall's own outcome and reports exactly that, so Jini never claims an
 * action that did not happen.
 */
export function useAppTool(mcp: Pick<McpManager, 'callTool'>, mode: () => ScreenMode, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): import('./tools/types.js').ToolDef {
  return {
    name: 'use_app',
    summary: 'Do something inside a desktop app or on screen: click, type, scroll, play or pause a video, fill a form, navigate menus.',
    doc: 'Describe the goal in plain words, e.g. "In Spotify, play the Discover Weekly playlist" or "Pause the YouTube video in Edge". Freefall looks at the screen and acts step by step. Open the app first with open_app if needed. The result says whether it was completed, stopped, needs the user, or only planned (guide mode). Report that result to the user exactly.',
    args: z.object({ task: z.string().min(3).max(1000) }).strict(),
    examples: [
      { say: 'pause the video', call: { task: 'Pause the video that is playing in the browser' } },
      { say: 'in notepad type hello and save', call: { task: 'In Notepad, type "hello" and save the file with Ctrl+S' } }
    ],
    risk: () => (mode() === 'guide' ? 'automatic' : 'controlled'),
    timeoutMs: 240000,
    async run({ task }: { task: string }, ctx) {
      const m = mode();
      const start = jsonOf(await mcp.callTool(FREEFALL_ID, 'freefall_run_task', { text: task, mode: m }, undefined, ctx.signal));
      const id = Number(start.task_id ?? start.id);
      if (!Number.isFinite(id)) {
        const why = String(start.error ?? start.reason ?? textOf(start)).slice(0, 300);
        return { status: 'not_possible', reason: `Freefall did not start the task: ${why}` };
      }
      const deadline = Date.now() + 230000;
      let last: Record<string, unknown> = {};
      let settled = false;
      let misses = 0;
      try {
      while (Date.now() < deadline) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        await sleep(1500);
        try {
          last = jsonOf(await mcp.callTool(FREEFALL_ID, 'freefall_task_status', { id }, undefined, ctx.signal));
          misses = 0;
        } catch (e) {
          // One dropped status check is not the end of the task.
          if (ctx.signal.aborted || ++misses >= 3) throw e;
          continue;
        }
        const outcome = last.outcome;
        if (outcome === null || outcome === undefined) continue;
        settled = true;
        const notes = String(last.notes ?? last.summary ?? '').slice(0, 600);
        if (outcome === 'completed') return { status: 'ok', say: m === 'guide' ? `Showed the steps on screen (guide mode, nothing was clicked). ${notes}`.trim() : `Done in ${m} mode. ${notes}`.trim(), data: last };
        if (outcome === 'needs_input') return { status: 'not_possible', reason: `Freefall needs your input: ${notes || 'it stopped on a question'}` };
        return { status: 'not_possible', reason: `Freefall stopped without finishing (${String(outcome)}). ${notes}`.trim() };
      }
      throw new Error('the task took longer than 4 minutes and was stopped');
      } finally {
        // Whatever went wrong here, nothing keeps clicking on the screen afterwards.
        if (!settled) await mcp.callTool(FREEFALL_ID, 'freefall_stop', {}).catch(() => undefined);
      }
    }
  } as import('./tools/types.js').ToolDef;
}
