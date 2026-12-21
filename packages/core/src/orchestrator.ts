import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Action, Automation, AutomationAction, Employee, Goal, JiniEvent, PlanStep, RiskLevel } from './contracts.js';
import { BrowserBridge } from './browser.js';
import { CapabilityManager } from './capabilities.js';
import { DesktopController } from './desktop.js';
import { ExtensionManager } from './extensions.js';
import { IntentRouter, type IntentResult } from './intent.js';
import {
  ConfigurableProvider,
  RuleProvider,
  createProvider,
  loadProviderConfig,
  maskConfig,
  saveProviderConfig,
  type LLMProvider,
  type MaskedProviderConfig,
  type ProviderConfig
} from './llm.js';
import { McpManager, type McpServerConfig } from './mcp.js';
import { AGENT_SYSTEM, fallbackReply, guardClaims, runAgent, type AgentInput } from './agent.js';
import { languageModelFor } from './llm.js';
import { SessionStore, type MessagePart, type SessionInfo } from './sessions.js';
import { builtinTools } from './tools/builtin.js';
import { mcpToolDefs } from './tools/mcp-tools.js';
import { ToolRegistry } from './tools/registry.js';
import { ToolOutputStore, resultQueryTool } from './tools/output-store.js';
import { MemoryGraph, memoryTools } from './memory.js';
import { FreefallBridge, useAppTool, type ScreenMode } from './freefall.js';
import { defineTool, type ToolDef, type ToolOutcome } from './tools/types.js';
import type { LanguageModel } from 'ai';
import { PermissionBroker, type Approver } from './permissions.js';
import { AutomationScheduler } from './scheduler.js';
import { SkillRegistry } from './skills.js';
import { PluginManager } from './plugins.js';
import { compactSession, helperTool, PLAN_PROMPT, planFilter, renderRoutine, todoTool, type AgentMode, type HelperProfile, type Routine, type Todo } from './agentkit.js';
import { z } from 'zod/v4';
import { Store } from './store.js';
import { CancelledError, TaskQueue, Workforce } from './workforce.js';

export type WebFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export type Launcher = (target: string, kind: 'app' | 'url') => Promise<void>;

export interface JiniOptions {
  /** Stream reply text to the UI as it is written (message.delta events). */
  streamReplies?: boolean;
  dbPath?: string;
  store?: Store;
  provider?: LLMProvider;
  skillDirs?: string[];
  approver?: Approver;
  webFetch?: WebFetch;
  launcher?: Launcher;
  concurrency?: number;
  env?: NodeJS.ProcessEnv;
  approvalTimeoutMs?: number;
  dataDir?: string;
  bridgeToken?: string;
  /** Inject a model directly (tests, or a custom AI SDK provider). */
  model?: LanguageModel;
}

export interface HandleOptions {
  goalId?: string;
  signal?: AbortSignal;
  origin?: 'user' | 'automation';
  sessionId?: string;
}

export interface HandleResult {
  goalId: string;
  reply: string;
  intent: IntentResult;
  goal: Goal;
  sessionId?: string;
}

interface RunData {
  search?: { title: string; url: string; snippet: string }[];
  pages?: { url: string; text: string }[];
}

const NO_LLM = 'No language model is configured, so I cannot hold a free-form conversation yet. Set a provider (base URL, API key, model) in settings. I can still research, open apps, browse, create employees and schedule automations.';

export function defaultDbPath(): string {
  return join(homedir(), '.jini', 'jini.db');
}

export const defaultLauncher: Launcher = (target, kind) =>
  new Promise((resolve, reject) => {
    // SECURITY: no shell interpolation of untrusted text; app names are allow-listed and URLs must be http(s).
    let cmd: string;
    let args: string[];
    if (kind === 'url') {
      if (!/^https?:\/\//i.test(target)) return reject(new Error('only http(s) URLs may be opened'));
      if (process.platform === 'win32') [cmd, args] = ['rundll32', ['url.dll,FileProtocolHandler', target]];
      else if (process.platform === 'darwin') [cmd, args] = ['open', [target]];
      else [cmd, args] = ['xdg-open', [target]];
    } else {
      if (!/^[\w .+()\-]{1,80}$/.test(target)) return reject(new Error('invalid application name'));
      if (process.platform === 'win32') [cmd, args] = ['cmd', ['/c', 'start', '""', `"${target}"`]];
      else if (process.platform === 'darwin') [cmd, args] = ['open', ['-a', target]];
      else [cmd, args] = [target.toLowerCase().replace(/\s+/g, '-'), []];
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' && kind === 'app' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSearchResults(html: string): { title: string; url: string; snippet: string }[] {
  const out: { title: string; url: string; snippet: string }[] = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>(?:(?:(?!class="result__a")[\s\S])*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 8) {
    let url = m[1]!.replace(/&amp;/g, '&');
    const u = /[?&]uddg=([^&]+)/.exec(url);
    if (u) url = decodeURIComponent(u[1]!);
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//.test(url)) continue;
    out.push({ title: htmlToText(m[2]!), url, snippet: htmlToText(m[3] ?? '') });
  }
  return out;
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export class Jini extends EventEmitter {
  readonly store: Store;
  readonly broker: PermissionBroker;
  readonly router: IntentRouter;
  skills: SkillRegistry;
  private baseSkillDirs: string[] = [];
  private readonly streamReplies: boolean;
  private activeSession?: string;
  readonly plugins: PluginManager;
  readonly mcp: McpManager;
  readonly workforce: Workforce;
  readonly scheduler: AutomationScheduler;
  readonly desktop: DesktopController;
  readonly capabilities: CapabilityManager;
  readonly browser: BrowserBridge;
  readonly bridgeToken: string;
  readonly dataDir: string;
  readonly tools: ToolRegistry;
  readonly sessions: SessionStore;
  readonly memory: MemoryGraph;
  readonly freefall: FreefallBridge;
  private memoryTimer?: NodeJS.Timeout;
  private readonly modelOverride?: LanguageModel;
  private cachedModel?: Promise<LanguageModel>;
  private extensionManager?: ExtensionManager;
  private readonly customLauncher: boolean;
  private provider: LLMProvider;
  private readonly webFetch: WebFetch;
  private readonly launcher: Launcher;
  private readonly env: NodeJS.ProcessEnv;
  private readonly ownsStore: boolean;

  constructor(opts: JiniOptions = {}) {
    super();
    this.env = opts.env ?? process.env;
    this.ownsStore = !opts.store;
    this.store = opts.store ?? new Store(opts.dbPath ?? defaultDbPath());
    this.provider = opts.provider ?? createProvider(this.store, this.env);
    this.streamReplies = opts.streamReplies ?? false;
    this.router = new IntentRouter(this.provider);
    this.broker = new PermissionBroker(this.store, opts.approver, opts.approvalTimeoutMs);
    this.broker.onEvent = (e) => this.emitEvent(e);
    this.dataDir = opts.dataDir ?? this.env.JINI_DATA_DIR ?? (opts.dbPath && opts.dbPath !== ':memory:' ? dirname(opts.dbPath) : join(tmpdir(), `jini-${randomUUID()}`));
    this.mcp = new McpManager();
    this.capabilities = new CapabilityManager({ store: this.store, broker: this.broker, mcp: this.mcp, dataDir: this.dataDir });
    this.plugins = new PluginManager({
      dir: join(this.dataDir, 'plugins'),
      mcp: this.mcp,
      getState: () => this.store.getSetting('plugins.state'),
      setState: (st) => this.store.setSetting('plugins.state', st),
      approve: async (summary) => (await this.broker.request({ type: 'plugin.install', description: summary, params: {} }, 'user', 'controlled')).approved
    });
    this.baseSkillDirs = [...(opts.skillDirs ?? []), this.capabilities.skillsDir];
    this.skills = new SkillRegistry([...this.baseSkillDirs, ...this.plugins.load()]);
    this.skills.load();
    for (const c of this.store.getSetting<McpServerConfig[]>('mcp.user') ?? []) this.mcp.add({ ...c, authorized: ['jini'] });
    this.capabilities.restore();
    this.capabilities.onEvent = (e) => {
      this.skills.load();
      this.emitEvent(e);
    };
    this.desktop = new DesktopController(this.broker);
    const stored = this.store.getSetting<string>('browser.bridgeToken');
    this.bridgeToken = opts.bridgeToken ?? (typeof stored === 'string' && stored.length >= 32 ? stored : randomBytes(32).toString('hex'));
    if (!opts.bridgeToken && stored !== this.bridgeToken) this.store.setSetting('browser.bridgeToken', this.bridgeToken);
    this.browser = new BrowserBridge({
      bridgeToken: this.bridgeToken,
      broker: this.broker,
      onStatus: (s) => this.emitEvent({ type: 'browser.status', connected: s.connected, tabs: s.tabs })
    });
    this.customLauncher = opts.launcher !== undefined;
    this.workforce = new Workforce(this.store, new TaskQueue({ concurrency: opts.concurrency }));
    this.webFetch = opts.webFetch ?? ((url, init) => fetch(url, init));
    this.launcher = opts.launcher ?? defaultLauncher;
    this.scheduler = new AutomationScheduler(this.store, (a) => this.fireAutomation(a));
    this.scheduler.onFired = (automation, run) => this.emitEvent({ type: 'automation.fired', automation, run });
    this.scheduler.onCreated = (automation) => this.emitEvent({ type: 'automation.created', automation });
    this.scheduler.start();

    this.modelOverride = opts.model;
    this.sessions = new SessionStore(this.store.db);
    this.freefall = new FreefallBridge(this.mcp, {
      mode: () => this.screenMode(),
      onStatus: (status) => {
        if (status.state === 'ready' && this.tools && !this.tools.get('use_app')) this.tools.register(useAppTool(this.mcp, () => this.screenMode()));
        if (status.state !== 'ready') this.tools?.unregisterWhere((n) => n === 'use_app');
        this.emitEvent({ type: 'freefall.status', status });
      }
    });
    if (!opts.model && this.store.getSetting<boolean>('freefall.enabled') !== false) void this.freefall.start(loadProviderConfig(this.store, this.env));
    this.memory = new MemoryGraph(this.store.db);
    this.memory.maintain();
    this.memoryTimer = setInterval(() => this.memory.maintain(), 6 * 3600000);
    this.memoryTimer.unref?.();
    const outputs = new ToolOutputStore(this.store.db);
    this.tools = new ToolRegistry(this.broker, outputs);
    this.tools.registerAll([resultQueryTool(outputs), ...memoryTools(this.memory), this.skillTool()]);
    this.tools.register(todoTool(() => this.activeSession, (sid, todos) => this.saveTodos(sid, todos)));
    this.tools.register(this.routineTool());
    this.tools.registerAll(
      builtinTools({
        launcher: this.launcher,
        customLauncher: this.customLauncher,
        desktop: this.desktop,
        browser: this.browser,
        webFetch: this.webFetch,
        workforce: this.workforce,
        scheduler: this.scheduler,
        capabilities: this.capabilities,
        parseSearchResults,
        htmlToText,
        onAgentCreated: (e) => this.emitEvent({ type: 'employee.created', employee: e as Employee }),
        onAgentRemoved: (id) => this.emitEvent({ type: 'employee.removed', id })
      })
    );
  }

  get extensions(): ExtensionManager {
    if (!this.extensionManager) {
      const self = this;
      this.extensionManager = new ExtensionManager({
        dataDir: this.dataDir,
        provider: {
          get kind() {
            return self.provider.kind;
          },
          complete: (r) => self.provider.complete(r)
        },
        broker: this.broker,
        emit: (e) => this.emitEvent(e)
      });
    }
    return this.extensionManager;
  }

  emitEvent(e: JiniEvent): void {
    this.emit('event', e);
  }

  onEvent(fn: (e: JiniEvent) => void): () => void {
    this.on('event', fn);
    return () => this.off('event', fn);
  }

  setApprover(a: Approver | undefined): void {
    this.broker.setApprover(a);
  }

  get providerKind(): 'llm' | 'rule' {
    return this.provider.kind;
  }

  getProviderConfig(): MaskedProviderConfig {
    return maskConfig(loadProviderConfig(this.store, this.env));
  }

  async setProviderConfig(cfg: Partial<ProviderConfig>, actor = 'user'): Promise<MaskedProviderConfig> {
    const d = await this.broker.request({ type: 'settings.provider.set', description: 'Change the language model provider configuration', params: { kind: cfg.kind, baseUrl: cfg.baseUrl, model: cfg.model } }, actor);
    if (!d.approved) throw new Error(`permission denied: ${d.reason}`);
    const saved = saveProviderConfig(this.store, cfg);
    this.provider = new ConfigurableProvider(saved);
    this.router.setProvider(this.provider);
    this.cachedModel = undefined;
    if (this.store.getSetting<boolean>('freefall.enabled') !== false) {
      this.freefall.stop();
      void this.freefall.start(saved);
    }
    return maskConfig(saved);
  }

  clearProviderConfig(): void {
    this.store.deleteSetting('llm.provider');
    this.provider = new RuleProvider();
    this.router.setProvider(this.provider);
    this.cachedModel = undefined;
  }

  listGoals(): Goal[] {
    return this.store.listGoals();
  }

  getGoal(id: string): Goal | undefined {
    return this.store.getGoal(id);
  }

  close(): void {
    this.freefall.stop();
    if (this.memoryTimer) clearInterval(this.memoryTimer);
    this.scheduler.stop();
    this.workforce.queue.cancelAll();
    void this.mcp.disconnectAll();
    if (this.ownsStore) this.store.close();
  }

  private save(goal: Goal): void {
    goal.updatedAt = Date.now();
    const total = goal.plan.length;
    const done = goal.plan.filter((s) => s.status === 'done' || s.status === 'skipped' || s.status === 'denied' || s.status === 'failed' || s.status === 'cancelled').length;
    goal.progress = total ? Math.round((done / total) * 100) / 100 : goal.status === 'completed' ? 1 : 0;
    this.store.saveGoal(goal);
    this.emitEvent({ type: 'goal.updated', goal: structuredClone(goal) });
  }

  async handle(text: string, opts: HandleOptions = {}): Promise<HandleResult> {
    const clean = text.trim();
    if (!clean) throw new Error('empty request');
    const model = await this.agentModel();
    if (model) return this.handleWithAgent(clean, model, opts);
    const now = Date.now();
    let goal = opts.goalId ? this.store.getGoal(opts.goalId) : undefined;
    const followUp = !!goal && goal.openQuestions.length > 0;
    if (goal) {
      goal.requirements.push(clean);
      goal.plan = [];
      goal.openQuestions = [];
      goal.status = 'planning';
    } else {
      goal = {
        id: randomUUID(),
        objective: clean,
        requirements: [clean],
        entities: [],
        decisions: [],
        assumptions: [],
        plan: [],
        activeWorkers: [],
        completed: [],
        openQuestions: [],
        progress: 0,
        status: 'planning',
        createdAt: now,
        updatedAt: now
      };
    }
    this.save(goal);

    const routed = followUp ? `${goal.objective}. ${clean}` : clean;
    const intent = await this.router.resolve(routed, opts.signal);
    goal.entities = [...new Set([...goal.entities, ...Object.entries(intent.entities).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`)])];
    goal.decisions.push(`intent: ${intent.intent} (${intent.confidence.toFixed(2)})`);
    if (intent.fallbackReason) goal.decisions.push(`language model failed, used offline rules: ${intent.fallbackReason}`);

    if (intent.intent === 'automation' && opts.origin === 'automation') {
      goal.status = 'blocked';
      goal.openQuestions.push('Automations cannot create other automations');
      this.save(goal);
      return { goalId: goal.id, reply: 'Automations cannot create other automations.', intent, goal };
    }

    const { steps, question } = this.buildPlan(goal, intent, routed);
    if (question) {
      goal.openQuestions.push(question);
      goal.status = 'blocked';
      this.save(goal);
      return { goalId: goal.id, reply: question, intent, goal };
    }
    goal.plan = steps;
    goal.status = 'active';
    this.save(goal);

    const data: RunData = {};
    for (const step of goal.plan) {
      if (opts.signal?.aborted) {
        step.status = 'cancelled';
        continue;
      }
      if (step.dependsOn.some((d) => goal!.plan.find((s) => s.id === d)?.status !== 'done')) {
        step.status = 'skipped';
        this.save(goal);
        continue;
      }
      await this.runStep(goal, step, data, routed, opts.signal);
      this.save(goal);
    }

    const anyFailed = goal.plan.some((s) => s.status === 'failed');
    const anyDenied = goal.plan.some((s) => s.status === 'denied');
    goal.status = opts.signal?.aborted ? 'cancelled' : anyFailed ? 'failed' : anyDenied ? 'blocked' : 'completed';
    goal.activeWorkers = [];
    const base = this.synthesizeReply(goal);
    const reply = intent.fallbackReason ? `(The language model failed: ${intent.fallbackReason}. I used offline rules.)\n${base}` : base;
    this.save(goal);
    this.emitEvent({ type: 'message', goalId: goal.id, text: reply });
    return { goalId: goal.id, reply, intent, goal };
  }

  // ---- Agent path: model picks typed tools, sees results, loops until done ----

  private async agentModel(): Promise<LanguageModel | undefined> {
    if (this.modelOverride) return this.modelOverride;
    if (!(this.provider instanceof ConfigurableProvider)) return undefined;
    this.cachedModel ??= languageModelFor(this.provider.config);
    return this.cachedModel;
  }

  currentSession(): SessionInfo {
    const id = this.store.getSetting<string>('session.current');
    const s = id ? this.sessions.get(id) : undefined;
    return s ?? this.newSession();
  }

  newSession(title?: string): SessionInfo {
    const s = this.sessions.create(title);
    this.store.setSetting('session.current', s.id);
    return s;
  }

  openSession(id: string): SessionInfo {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`no session ${id}`);
    this.store.setSetting('session.current', s.id);
    return s;
  }

  screenMode(): ScreenMode {
    const m = this.store.getSetting<string>('freefall.mode');
    return m === 'guide' || m === 'background' ? m : 'drive';
  }

  async setScreenControl(enabled: boolean, mode?: ScreenMode): Promise<unknown> {
    const modeChanged = mode !== undefined && mode !== this.screenMode();
    if (mode) this.store.setSetting('freefall.mode', mode);
    this.store.setSetting('freefall.enabled', enabled);
    if (modeChanged) this.freefall.stop();
    if (!enabled) {
      this.freefall.stop();
      return this.freefall.getStatus();
    }
    return this.freefall.start(loadProviderConfig(this.store, this.env));
  }

  /** What is connected right now, so the model never guesses (re-read every turn). */
  private runtimeContext(): string {
    const b = this.browser.status();
    const ff = this.freefall.getStatus();
    const lines = [
      `- Browser extension: ${b.connected ? `connected, ${b.tabs.length} tab(s) open (use browser_* tools)` : 'not connected (use open_url / open_search instead)'}`,
      `- Screen control (use_app): ${ff.state === 'ready' ? `ready, ${this.screenMode()} mode` : ff.state === 'unavailable' ? `unavailable: ${ff.reason}` : ff.state}`,
    ];
    const can = this.tools.catalog().map((t) => `- ${t.name}: ${t.summary}`);
    return `\n\nCurrent state (live):\n${lines.join('\n')}\n\nWhat you can do (live list of your tools):\n${can.join('\n')}`;
  }

  /** Re-read tools from connected MCP servers so the model can call them. */
  private mcpFailedAt = new Map<string, number>();

  async refreshMcpTools(): Promise<void> {
    // Connect servers that Jini may use but that are not connected yet (plugins, user-added).
    // A server that failed is retried after a minute, so one broken server does not slow every turn.
    const now = Date.now();
    await Promise.all(
      this.mcp
        .list()
        .filter((m) => !m.connected && m.authorized.includes('jini') && now - (this.mcpFailedAt.get(m.id) ?? 0) > 60000)
        .map((m) =>
          Promise.race([this.mcp.connect(m.id), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000).unref?.())]).then(
            () => this.mcpFailedAt.delete(m.id),
            () => this.mcpFailedAt.set(m.id, Date.now())
          )
        )
    );
    const defs = await mcpToolDefs(this.mcp);
    this.tools.unregisterWhere((n) => n.startsWith('mcp_'));
    for (const d of defs) if (!this.tools.get(d.name)) this.tools.register(d);
  }

  private newGoal(text: string): Goal {
    const now = Date.now();
    return { id: randomUUID(), objective: text, requirements: [text], entities: [], decisions: [], assumptions: [], plan: [], activeWorkers: [], completed: [], openQuestions: [], progress: 0, status: 'active', createdAt: now, updatedAt: now };
  }

  private async handleWithAgent(text: string, model: LanguageModel, opts: HandleOptions): Promise<HandleResult> {
    const fromAutomation = opts.origin === 'automation';
    const session = fromAutomation ? undefined : opts.sessionId ? this.openSession(opts.sessionId) : this.currentSession();
    const history = session ? this.sessions.history(session.id) : [];
    // "/command args" from an installed plugin becomes that command's prompt.
    const said = text;
    const expanded = this.plugins.expand(text);
    text = expanded.text;
    const goal = this.newGoal(said);
    if (expanded.command) goal.decisions.push(`command: ${expanded.command}`);
    goal.decisions.push('mode: agent');
    this.save(goal);
    if (session) {
      this.sessions.append(session.id, 'user', [{ type: 'text', text: said }], goal.id);
      if (session.messageCount === 0) this.sessions.rename(session.id, said.slice(0, 60));
    }

    const parts: MessagePart[] = [];
    const steps = new Map<string, PlanStep>();
    const signal = opts.signal ?? new AbortController().signal;
    await this.refreshMcpTools().catch(() => undefined);

    let reply: string;
    let outcomes: ToolOutcome[] = [];
    this.activeSession = session?.id;
    const mode = this.agentMode();
    const prompt = await this.plugins.runHooks('UserPromptSubmit', { prompt: text, session_id: session?.id });
    if (prompt.blocked) {
      reply = `A plugin stopped this message: ${prompt.reason}`;
      goal.status = 'blocked';
      this.save(goal);
      if (session) this.sessions.append(session.id, 'assistant', [{ type: 'text', text: reply }], goal.id);
      return { goalId: goal.id, reply, intent: { intent: 'chat', confidence: 1, entities: {}, needsClarification: false }, goal, sessionId: session?.id };
    }
    this.tools.unregisterWhere((n) => n === 'delegate');
    this.tools.register(this.delegateTool(model, 0, signal));
    try {
      const input: AgentInput = {
        model,
        fallbacks: await this.fallbackModels(),
        registry: this.tools,
        history,
        text,
        system: `${AGENT_SYSTEM}${mode === 'plan' ? PLAN_PROMPT : ''}${this.runtimeContext()}${this.todoContext(session?.id)}${this.memory.contextFor(text)}${await this.skillContext(text)}${this.helperContext()}${prompt.context ? `\n\nNotes from plugins:\n${prompt.context}` : ''}`,
        allowTools: mode === 'plan' ? planFilter(this.tools) : undefined,
        onDelta: this.streamReplies ? (t) => this.emitEvent({ type: 'message.delta', goalId: goal.id, text: t } as never) : undefined,
        ctx: { signal, actor: 'jini', origin: fromAutomation ? 'automation' : 'user' },
        hooks: {
          beforeCall: async (name, args) => {
            if (!this.plugins.hasHooks('PreToolUse')) return undefined;
            const h = await this.plugins.runHooks('PreToolUse', { tool_name: name, tool_input: args, session_id: session?.id }, name);
            return h.blocked ? { tool: name, status: 'denied', message: `Blocked by a plugin hook: ${h.reason}` } : undefined;
          },
          onStart: (name, args, id) => {
            const step = this.mk(goal, goal.plan, name, name, `Tool ${name}`, (args ?? {}) as Record<string, unknown>);
            step.status = 'running';
            steps.set(id ?? step.id, step);
            parts.push({ type: 'tool', callId: id ?? step.id, tool: name, args, status: 'running' });
            goal.activeWorkers = [...goal.activeWorkers, name];
            this.emitEvent({ type: 'step.started', goalId: goal.id, step: { ...step } });
            this.save(goal);
          },
          onFinish: (o, id) => {
            const key = id ?? [...steps.keys()].at(-1) ?? '';
            const step = steps.get(key);
            const part = parts.find((p): p is Extract<MessagePart, { type: 'tool' }> => p.type === 'tool' && p.callId === key);
            if (part) Object.assign(part, { status: o.status, message: o.message });
            if (!step) return;
            step.outcome = o.status;
            step.status = o.status === 'ok' ? 'done' : o.status === 'denied' ? 'denied' : 'failed';
            if (o.status === 'ok') {
              step.result = o.message;
              goal.completed.push(step.title);
            } else step.error = `${o.status.replace('_', ' ')}: ${o.message.split('\n')[0]}`;
            goal.activeWorkers = goal.activeWorkers.filter((w) => w !== step.title);
            this.emitEvent({ type: 'step.finished', goalId: goal.id, step: { ...step } });
            this.save(goal);
            if (this.plugins.hasHooks('PostToolUse')) void this.plugins.runHooks('PostToolUse', { tool_name: o.tool, tool_response: { status: o.status, message: o.message }, session_id: session?.id }, o.tool);
          }
        }
      };
      const provider = this.provider instanceof ConfigurableProvider ? this.provider.config : undefined;
      const useCline = this.store.getSetting<string>('agent.engine') === 'cline' && provider && !this.modelOverride;
      // Loaded only when switched on; Cline's provider kit is large.
      const r = useCline ? await (await import('./cline-engine.js')).runClineAgent(input, provider) : await runAgent(input);
      goal.decisions.push(`engine: ${useCline ? 'cline' : 'jini'}${r.model ? ` (${r.model})` : ''}`);
      outcomes = r.outcomes;
      reply = r.text ? guardClaims(r.text, r.outcomes) : fallbackReply(r.outcomes, r.hitStepLimit);
      const bad = outcomes.filter((o) => o.status !== 'ok');
      goal.status = signal.aborted ? 'cancelled' : outcomes.length && bad.length === outcomes.length ? 'failed' : 'completed';
    } catch (err) {
      const msg = (err as Error).message || String(err);
      goal.status = signal.aborted ? 'cancelled' : 'failed';
      goal.decisions.push(`language model error: ${msg}`);
      reply = signal.aborted ? 'Cancelled.' : `I couldn't reach the language model (${msg.slice(0, 200)}). Check the base URL, API key and model in Settings.`;
      this.broker.audit('jini', 'llm.request', 'automatic', 'failed', msg.slice(0, 300));
    }
    goal.activeWorkers = [];
    goal.decisions.push(`tools: ${outcomes.map((o) => `${o.tool}=${o.status}`).join(', ') || 'none'}`);
    this.save(goal);
    parts.push({ type: 'text', text: reply });
    if (session) {
      this.sessions.append(session.id, 'assistant', parts, goal.id);
      this.emitEvent({ type: 'session.updated', sessionId: session.id });
    }
    this.emitEvent({ type: 'message', goalId: goal.id, text: reply });
    // Fold older turns into a summary once the chat gets long, after the reply is out.
    if (session && !signal.aborted) void compactSession(this.sessions, session.id, model).catch(() => undefined);
    return { goalId: goal.id, reply, intent: { intent: 'chat', confidence: 1, entities: {}, needsClarification: false }, goal, sessionId: session?.id };
  }

  agentMode(): AgentMode {
    return this.store.getSetting<AgentMode>('agent.mode') === 'plan' ? 'plan' : 'act';
  }

  todos(sessionId: string): Todo[] {
    return this.store.getSetting<Todo[]>(`todos.${sessionId}`) ?? [];
  }

  private saveTodos(sessionId: string, todos: Todo[]): void {
    this.store.setSetting(`todos.${sessionId}`, todos);
    this.emitEvent({ type: 'todos.updated', sessionId, todos } as never);
  }

  private todoContext(sessionId?: string): string {
    const t = sessionId ? this.todos(sessionId) : [];
    if (!t.length) return '';
    return `\n\nYour to-do list for this chat:\n${t.map((x) => `- [${x.status === 'completed' ? 'x' : x.status === 'in_progress' ? '~' : ' '}] ${x.text}`).join('\n')}`;
  }

  private async fallbackModels(): Promise<LanguageModel[]> {
    const list = this.store.getSetting<ProviderConfig[]>('provider.fallbacks') ?? [];
    const out: LanguageModel[] = [];
    for (const c of list) {
      try {
        out.push(await languageModelFor(c));
      } catch {
        // A broken backup entry is skipped, not fatal.
      }
    }
    return out;
  }

  helperProfiles(): HelperProfile[] {
    return this.plugins.agents().map((a) => ({ name: a.name, description: a.description, prompt: a.prompt, tools: a.tools }));
  }

  private helperContext(): string {
    const h = this.helperProfiles();
    if (!h.length) return '';
    return `\n\nHelpers you can hand work to with delegate:\n${h.map((x) => `- ${x.name}: ${x.description.slice(0, 160)}`).join('\n')}`;
  }

  private delegateTool(model: LanguageModel, depth: number, signal: AbortSignal): ToolDef {
    return helperTool({
      profiles: () => this.helperProfiles(),
      depth,
      run: async ({ task, profile, depth: d }) => {
        const allowed = profile?.tools?.length ? new Set(profile.tools) : undefined;
        const sub = await runAgent({
          model,
          registry: this.tools,
          history: [],
          text: task,
          system: `${AGENT_SYSTEM}\n\nYou are a helper working on one sub-job for Jini. Do the job, then reply with the result only.${profile ? `\n\n${profile.prompt}` : ''}${this.runtimeContext()}`,
          allowTools: (n) => n !== 'delegate' && (!allowed || allowed.has(n)) && (this.agentMode() !== 'plan' || planFilter(this.tools)(n)),
          ctx: { signal, actor: `helper:${profile?.name ?? 'general'}:${d}`, origin: 'user' }
        });
        return { text: sub.text || fallbackReply(sub.outcomes, sub.hitStepLimit), ok: sub.outcomes.filter((o) => o.status === 'ok').length, failed: sub.outcomes.filter((o) => o.status !== 'ok').length };
      }
    });
  }

  routines(): Routine[] {
    return this.store.getSetting<Routine[]>('routines') ?? [];
  }

  saveRoutine(r: Routine): Routine {
    const list = this.routines().filter((x) => x.id !== r.id);
    list.push(r);
    this.store.setSetting('routines', list);
    return r;
  }

  removeRoutine(id: string): boolean {
    const list = this.routines();
    this.store.setSetting('routines', list.filter((r) => r.id !== id));
    return list.some((r) => r.id === id);
  }

  async runRoutine(id: string, values: Record<string, string> = {}, sessionId?: string): Promise<HandleResult> {
    const r = this.routines().find((x) => x.id === id || x.title.toLowerCase() === id.toLowerCase());
    if (!r) throw new Error(`no routine "${id}"`);
    const { text, missing } = renderRoutine(r, values);
    if (missing.length) throw new Error(`routine "${r.title}" needs: ${missing.join(', ')}`);
    return this.handle(text, { sessionId });
  }

  private routineTool(): ToolDef {
    return defineTool({
      name: 'save_routine',
      summary: 'Save a reusable routine: a named set of instructions the user can run again later.',
      doc: 'Use when the user asks to save what you just did, or a set of steps, as a routine to rerun. Write instructions as a clear request to yourself. Use {{name}} placeholders for parts that change each time and list them in parameters.',
      args: z.object({
        title: z.string().min(2).max(80),
        instructions: z.string().min(10).max(4000),
        parameters: z.array(z.object({ key: z.string().regex(/^[\w-]+$/), description: z.string().optional(), default: z.string().optional() })).optional()
      }),
      examples: [
        { say: 'save that as my morning routine', call: { title: 'Morning routine', instructions: 'Open my email in the browser and read me the 3 newest subjects.' } },
        { say: 'save a routine to search a topic on YouTube', call: { title: 'YouTube search', instructions: 'Open YouTube and search for {{topic}}.', parameters: [{ key: 'topic' }] } }
      ],
      risk: 'automatic',
      timeoutMs: 2000,
      run: async ({ title, instructions, parameters }) => {
        const r = this.saveRoutine({ id: randomUUID(), title, instructions, parameters, createdAt: Date.now() });
        return { status: 'ok', say: `Saved routine "${r.title}"` };
      }
    }) as unknown as ToolDef;
  }

  private synthesizeReply(goal: Goal): string {
    const lines: string[] = [];
    const last = [...goal.plan].reverse().find((s) => s.status === 'done' && s.result);
    if (last?.result) lines.push(last.result);
    for (const s of goal.plan) {
      if (s.status === 'denied') lines.push(`Not done: ${s.title} (${s.error ?? 'permission denied'}).`);
      else if (s.status === 'failed') lines.push(`Failed: ${s.title} (${s.error ?? 'error'}).`);
    }
    if (!lines.length) lines.push(goal.status === 'cancelled' ? 'Cancelled.' : 'Done.');
    return lines.join('\n');
  }

  private mk(goal: Goal, steps: PlanStep[], title: string, type: string, description: string, params: Record<string, unknown>, dependsOn: string[] = []): PlanStep {
    const action: Action = { type, description, params };
    const step: PlanStep = {
      id: `${goal.id.slice(0, 8)}-s${steps.length + 1}`,
      title,
      action,
      risk: this.broker.classify(action) as RiskLevel,
      status: 'pending',
      dependsOn
    };
    steps.push(step);
    return step;
  }

  private buildPlan(goal: Goal, intent: IntentResult, text: string): { steps: PlanStep[]; question?: string } {
    const steps: PlanStep[] = [];
    const e = intent.entities;
    const mk = (...a: [string, string, string, Record<string, unknown>, string[]?]) => this.mk(goal, steps, ...a);
    switch (intent.intent) {
      case 'research': {
        const query = e.query || text;
        const s1 = mk('Search the web', 'web.search', `Search the web for: ${query}`, { query });
        const s2 = mk('Read top sources', 'research.gather', `Read the top results for: ${query}`, { query }, [s1.id]);
        mk('Synthesize findings', 'synthesize', `Summarize findings for: ${query}`, { query }, [s2.id]);
        return { steps };
      }
      case 'open_app': {
        if (!e.app) return { steps, question: 'Which application should I open?' };
        mk(`Open ${e.app}`, 'app.open', `Open application ${e.app}`, { app: e.app });
        return { steps };
      }
      case 'browse': {
        if (!e.url) return { steps, question: 'Which website should I open?' };
        const url = /^https?:\/\//i.test(e.url) ? e.url : `https://${e.url}`;
        mk(`Open ${url}`, 'browse.open', `Open ${url} in the default browser`, { url });
        return { steps };
      }
      case 'delete_employee': {
        if (!e.name) return { steps, question: 'Which agent should I delete?' };
        mk(`Delete agent ${e.name}`, 'employee.remove', `Delete agent ${e.name}`, { name: e.name });
        return { steps };
      }
      case 'create_employee': {
        const role = e.role || 'general assistant';
        const name = e.name || `${titleCase(role.split(/\s+/).slice(0, 2).join(' '))} Agent`;
        const skills = this.skills.match(role, 3).map((m) => m.skill.name);
        if (!e.role) goal.assumptions.push('Role defaults to general assistant');
        mk(`Create employee ${name}`, 'employee.create', `Create employee ${name} (${role})`, { name, role, skills });
        return { steps };
      }
      case 'automation': {
        const sched = e.schedule ? (JSON.parse(e.schedule) as unknown) : undefined;
        if (!sched) return { steps, question: 'When should this run? For example: every morning at 8, daily at 9:30, or every 5 minutes.' };
        const task = e.task || text;
        const reminder = /\bremind me\b/i.test(text);
        const action: AutomationAction = reminder ? { type: 'notify', message: task } : { type: 'handle', text: task };
        mk(`Schedule: ${task}`, 'automation.create', `Create a recurring automation: ${task}`, { name: task.slice(0, 60), schedule: sched, action });
        return { steps };
      }
      case 'install_capability': {
        const target = e.target || '';
        const skill = this.skills.match(target, 1, 0.5)[0];
        if (skill) {
          mk(`Skill ${skill.skill.name} already available`, 'skill.match', `Skill ${skill.skill.name} is already installed`, { name: skill.skill.name });
          return { steps };
        }
        const url = /https?:\/\/\S+/.exec(target)?.[0];
        const cmd = /\b(npx|uvx|node|python3?|docker)\b\s+.+/.exec(target)?.[0];
        if (url) {
          mk(`Install MCP server ${url}`, 'mcp.install', `Install and connect MCP server at ${url}`, { transport: 'http', url });
          return { steps };
        }
        if (cmd) {
          const [command, ...args] = cmd.trim().split(/\s+/);
          mk(`Install MCP server ${cmd}`, 'mcp.install', `Install and connect MCP server by running: ${cmd}`, { transport: 'stdio', command, args });
          return { steps };
        }
        if (!target.trim()) return { steps, question: 'Which capability should I install? Name it, or give an MCP server URL or a launch command such as "npx -y @scope/server".' };
        mk(`Find and install ${target}`, 'capability.install', `Search and install capability: ${target}`, { query: target });
        return { steps };
      }
      case 'ui_extension': {
        const request = e.request || text;
        mk('Request UI extension', 'ui.extension', `UI extension: ${request}`, { title: request.slice(0, 60), description: request });
        return { steps };
      }
      default: {
        mk('Reply', 'chat.reply', 'Reply to the user', { text });
        return { steps };
      }
    }
  }

  private async runStep(goal: Goal, step: PlanStep, data: RunData, text: string, signal?: AbortSignal): Promise<void> {
    if (step.action.type !== 'employee.remove') {
      const decision = await this.broker.request(step.action, step.employeeId ?? 'jini');
      goal.decisions.push(`${step.action.type}: ${decision.approved ? 'approved' : 'denied'} (${decision.risk}${decision.reason ? `, ${decision.reason}` : ''})`);
      if (!decision.approved) {
        step.status = 'denied';
        step.error = decision.reason;
        this.emitEvent({ type: 'step.finished', goalId: goal.id, step: { ...step } });
        return;
      }
    }
    step.status = 'running';
    goal.activeWorkers = [...goal.activeWorkers, step.title];
    this.emitEvent({ type: 'step.started', goalId: goal.id, step: { ...step } });
    const h = this.workforce.queue.enqueue({ title: step.title, run: (ctx) => this.execute(step, data, text, goal, ctx.signal) });
    const onAbort = () => h.cancel();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      step.result = await h.promise;
      step.status = 'done';
      goal.completed.push(step.title);
      this.broker.audit(step.employeeId ?? 'jini', step.action.type, step.risk, 'executed', step.title);
    } catch (err) {
      if (err instanceof CancelledError) {
        step.status = 'cancelled';
      } else {
        step.status = 'failed';
        step.error = (err as Error).message;
        this.broker.audit(step.employeeId ?? 'jini', step.action.type, step.risk, 'failed', step.error);
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      goal.activeWorkers = goal.activeWorkers.filter((w) => w !== step.title);
      this.emitEvent({ type: 'step.finished', goalId: goal.id, step: { ...step } });
    }
  }

  /** Skills are listed by name; the model loads one with the skill tool when it fits (Claude Code style). */
  private async skillContext(_text: string): Promise<string> {
    const list = this.skills.list();
    if (!list.length) return '';
    return `\n\nSkills you can load with the skill tool when a task matches:\n${list.map((k) => `- ${k.name}: ${k.description.slice(0, 200)}`).join('\n')}`;
  }

  private skillTool(): ToolDef {
    return defineTool({
      name: 'skill',
      summary: 'Load a skill: step-by-step instructions for a kind of task, from an installed plugin or skill.',
      doc: 'Call with the exact skill name from the skills list before doing a task the skill covers, then follow what it says.',
      args: z.object({ name: z.string().min(1) }),
      examples: [
        { say: 'make a PDF report', call: { name: 'pdf' } },
        { say: 'review this pull request', call: { name: 'code-review' } }
      ],
      risk: 'automatic',
      timeoutMs: 5000,
      run: async ({ name }) => {
        const k = this.skills.get(name);
        const body = k ? this.skills.readBody(k.name) : undefined;
        if (!k || body === undefined) return { status: 'not_possible', reason: `No skill named "${name}". Available: ${this.skills.list().map((x) => x.name).join(', ') || 'none'}` };
        return { status: 'ok', say: `Loaded skill ${k.name}. Its files are in ${k.dir}.`, data: body.slice(0, 20000) };
      }
    }) as unknown as ToolDef;
  }

  /** Reload plugins after an install, removal or toggle, and pick up their skills and MCP servers. */
  reloadPlugins(): void {
    this.skills = new SkillRegistry([...this.baseSkillDirs, ...this.plugins.load()]);
    this.skills.load();
    this.emitEvent({ type: 'plugins.changed' } as never);
  }

  addMcpServer(cfg: McpServerConfig): void {
    const list = (this.store.getSetting<McpServerConfig[]>('mcp.user') ?? []).filter((c) => c.id !== cfg.id);
    list.push(cfg);
    this.store.setSetting('mcp.user', list);
    this.mcp.add({ ...cfg, authorized: ['jini'] });
  }

  async removeMcpServer(id: string): Promise<boolean> {
    this.store.setSetting('mcp.user', (this.store.getSetting<McpServerConfig[]>('mcp.user') ?? []).filter((c) => c.id !== id));
    return this.mcp.remove(id);
  }

  private async execute(step: PlanStep, data: RunData, text: string, goal: Goal, signal: AbortSignal): Promise<string> {
    const p = step.action.params;
    switch (step.action.type) {
      case 'web.search': {
        const q = String(p.query);
        const res = await this.webFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.1)' }, signal });
        if (!res.ok) throw new Error(`search failed with HTTP ${res.status}`);
        data.search = parseSearchResults(await res.text());
        if (!data.search.length) throw new Error('search returned no results');
        return data.search.map((r, i) => `${i + 1}. ${r.title} - ${r.url}`).join('\n');
      }
      case 'research.gather': {
        const pages: { url: string; text: string }[] = [];
        for (const r of (data.search ?? []).slice(0, 3)) {
          try {
            const res = await this.webFetch(r.url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.1)' }, signal });
            if (res.ok) pages.push({ url: r.url, text: htmlToText(await res.text()).slice(0, 3000) });
          } catch (err) {
            if (signal.aborted) throw err;
          }
        }
        data.pages = pages;
        return `Read ${pages.length} source(s).`;
      }
      case 'synthesize': {
        const sources = (data.search ?? []).slice(0, 5);
        const list = sources.map((s) => `- ${s.title} (${s.url})${s.snippet ? `: ${s.snippet}` : ''}`).join('\n');
        if (this.provider.kind === 'llm') {
          const material = (data.pages ?? []).map((pg) => `Source ${pg.url}:\n${pg.text}`).join('\n\n') || list;
          const sys = `You are Jini, a concise research assistant. Answer using only the provided sources and cite URLs.${await this.skillContext(text)}`;
          return this.provider.complete({ system: sys, messages: [{ role: 'user', content: `Question: ${p.query}\n\n${material}` }], signal });
        }
        return `Sources found for "${p.query}":\n${list}`;
      }
      case 'app.open': {
        if (!this.customLauncher && process.platform === 'win32') {
          const r = await this.desktop.run({ cmd: 'launch', name: String(p.app) }, 'jini');
          if (r.ok) return `Opened ${String(p.app)}.`;
        }
        await this.launcher(String(p.app), 'app');
        return `Opened ${String(p.app)}.`;
      }
      case 'browse.open': {
        if (this.browser.status().connected) {
          await this.browser.run({ action: 'navigate', url: String(p.url) });
          return `Opened ${String(p.url)} in the connected browser.`;
        }
        await this.launcher(String(p.url), 'url');
        return `Opened ${String(p.url)}.`;
      }
      case 'capability.install': {
        const found = await this.capabilities.searchDetailed(String(p.query));
        const pick = found.candidates[0];
        if (!pick) throw new Error(`no capability found for "${String(p.query)}"${found.warnings.length ? ` (${found.warnings.join('; ')})` : ''}`);
        const r = await this.capabilities.install(pick);
        if (!r.ok) throw new Error(`install of ${pick.name} failed at ${r.stage}: ${r.error ?? (r.denied ? 'denied' : 'unknown')}`);
        return `Installed ${pick.name} (${pick.risk.level} risk).`;
      }
      case 'employee.create': {
        const emp: Employee = this.workforce.create({ name: String(p.name), role: String(p.role), instructions: `You are ${String(p.name)}, responsible for: ${String(p.role)}.`, skills: (p.skills as string[]) ?? [] });
        this.emitEvent({ type: 'employee.created', employee: emp });
        return `Created employee ${emp.name} (${emp.role}).`;
      }
      case 'employee.remove': {
        const name = String(p.name);
        const emp = this.workforce.findByName(name);
        if (!emp) throw new Error(`No agent named ${name}`);
        const decision = await this.broker.request({ type: 'employee.remove', description: `Delete agent ${emp.name}`, params: { id: emp.id, name: emp.name } }, 'jini');
        goal.decisions.push(`employee.remove: ${decision.approved ? 'approved' : 'denied'} (${decision.risk}, ${decision.reason})`);
        if (!decision.approved) throw new Error(`deleting ${emp.name} was not approved (${decision.reason})`);
        if (!this.workforce.remove(emp.id)) throw new Error(`agent ${emp.name} could not be removed`);
        this.emitEvent({ type: 'employee.removed', id: emp.id });
        return `Deleted agent ${emp.name}`;
      }
      case 'automation.create': {
        const a: Automation = this.scheduler.create({ name: String(p.name), schedule: p.schedule as Automation['schedule'], action: p.action as AutomationAction });
        const s = a.schedule;
        return `Scheduled "${a.name}" ${s.kind === 'interval' ? `every ${Math.round(s.ms / 1000)}s` : `daily at ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`}.`;
      }
      case 'skill.match':
        return `Skill "${String(p.name)}" is already available.`;
      case 'mcp.install': {
        const id = `mcp-${randomUUID().slice(0, 8)}`;
        const cfg: McpServerConfig = p.transport === 'http' ? { id, transport: 'http', url: String(p.url) } : { id, transport: 'stdio', command: String(p.command), args: (p.args as string[]) ?? [] };
        this.mcp.add(cfg);
        const h = await this.mcp.health(id);
        if (!h.connected) {
          await this.mcp.remove(id);
          throw new Error(`could not connect to MCP server: ${h.error}`);
        }
        return `Installed MCP server ${id} with ${h.tools ?? 0} tool(s).`;
      }
      case 'ui.extension': {
        const spec = { title: String(p.title), description: String(p.description) };
        const list = this.store.getMemory<typeof spec[]>('ui.extensions') ?? [];
        this.store.setMemory('ui.extensions', [...list, spec]);
        this.emitEvent({ type: 'ui.extension', goalId: goal.id, spec });
        const m = await this.extensions.generate(spec.description);
        return `Created UI extension "${m.title}".`;
      }
      case 'chat.reply': {
        if (this.provider.kind !== 'llm') return NO_LLM;
        const sys = `You are Jini, a personal intelligence system. Be concise and direct.${await this.skillContext(text)}`;
        return this.provider.complete({ system: sys, messages: [{ role: 'user', content: String(p.text) }], signal });
      }
      default:
        throw new Error(`no executor for action type ${step.action.type}`);
    }
  }

  private async fireAutomation(a: Automation): Promise<string> {
    if (a.action.type === 'notify') {
      this.emitEvent({ type: 'message', goalId: a.id, text: a.action.message });
      return a.action.message;
    }
    const r = await this.handle(a.action.text, { origin: 'automation' });
    return r.reply;
  }
}
