import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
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
import { contextSizes, languageModelFor, listModels } from './llm.js';
import { SessionStore, type MessagePart, type SessionInfo } from './sessions.js';
import { Pilot } from './pilot.js';
import { CHECK_NOW, Checkup } from './checkup.js';
import type { FromWorker } from './speech/worker.js';
import { builtinTools, guardedFetch, isPrivateUrl } from './tools/builtin.js';
import { mcpToolDefs, slug } from './tools/mcp-tools.js';
import { ToolRegistry } from './tools/registry.js';
import { ToolOutputStore, resultQueryTool } from './tools/output-store.js';
import { isSecret, MemoryGraph, memoryTools, type Fact } from './memory.js';
import { appNoteTool, Fabric, recallTool } from './fabric.js';
import { AppIndex, findAppTool } from './apps.js';
import { learn, learnAtOnce, recap, tidyFacts } from './learn.js';
import { Attachments, type Attached } from './attach.js';
import { groupOf, sentence, sift, type Group } from './worth.js';
import { htmlToText, parseSearchResults, WebSearch, type SearchKeys } from './search.js';
import { Browsers, LABEL, PageCheck, usualBrowser, videoIdsIn, type BrowserName, type OpenWindow } from './web.js';
import { defaultFreefallExe, appTools, cameraTool, FreefallBridge, OLD_WINDOW_TOOLS, type FreefallOptions, type ScreenMode } from './freefall.js';
import { type ToolCtx, defineTool, type ToolDef, type ToolOutcome } from './tools/types.js';
import { generateText, type LanguageModel } from 'ai';
import { PermissionBroker, type Approver, wordsMayAnswer } from './permissions.js';
import { AutomationScheduler, describeSchedule, nextRun } from './scheduler.js';
import { SkillRegistry } from './skills.js';
import { PluginManager } from './plugins.js';
import { Compactor, contextSize, historyBudget, tooLong } from './compact.js';
import { helperTool, PLAN_PROMPT, planFilter, renderRoutine, todoTool, type AgentMode, type HelperProfile, type Routine, type Todo } from './agentkit.js';
import { z } from 'zod/v4';
import { RunLog, type Run } from './runs.js';
import { partsOf, describeJobs, Jobs, type Job } from './jobs.js';
import { ModelGate } from './gate.js';
import { newsOf, newsPage, noteVersion, type News } from './news.js';
import { Cards, sayWeather, sky, weatherAt } from './cards.js';
import { Active, type Player } from './active.js';
import { Channels } from './channels.js';
import { Globe } from './globe.js';
import { setFlightKey } from './globe-planes.js';
import { filmsAt } from './globe-video.js';
import { Ships } from './globe-ships.js';
import { placesPage, placeTool, SAY_PLACE, wantsPlace } from './places.js';
import { goesOn, isQuestion, makePlan, mayNeedPlan, type Draft, type PlanContext, type Step, nowText } from './plan.js';
import { jobTool, namesFolder, NEEDS_SCREEN, ON_SCREEN, Turnstile, Worksite, workersOf } from './background.js';
import { VoiceBox } from './speech/box.js';
import { Wake } from './speech/wake.js';
import { Talk, type TalkDeps } from './speech/talk.js';
import { spoken } from './voice.js';
import { corrects, Experience, preferenceIn, preferenceText, PREFERS, record, repeats, sameScope } from './experience.js';
import { Files } from './files.js';
import { OwnBrowser, type Doing } from './own-browser.js';
import { Setup, whyNot } from './setup.js';
import { hashOf, undoFile, UndoLog } from './undo.js';
import { yesOrNo } from './permissions.js';
import { Coders, coderTools, commandLine, npmCliNextTo, type CoderId, type OwnCoder } from './coders.js';
import { lookTool, mannerText, mix, type Look } from './look.js';
import { outside, type Outside } from './outside.js';
import { eyesTool } from './eyes.js';
import { pcTools } from './pc.js';
import { Shells } from './shells.js';
import { Trust } from './trust.js';
import { Sculptor } from './sculpt.js';
import { ShopTalk } from './shoptalk.js';
import { Workshop } from './workshop.js';
import { Store } from './store.js';
import { Live, type LiveAnswer, type LiveCheck } from './live.js';
import { Terminal } from './terminal.js';
import { Connector } from './connect.js';
import type { Pass } from './mcp-auth.js';
import { ABILITIES, abilityPage, gaveUp } from './abilities.js';
import { userBrowserTool } from './user-browser.js';
import { ChangeWatch, type Topic } from './watch.js';
import { CancelledError, TaskQueue, Workforce } from './workforce.js';

export { htmlToText, parseSearchResults };

export type WebFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export type Launcher = (target: string, kind: 'app' | 'url') => Promise<void>;

/** "Uh, can you like, tell that again?" needs no thinking: the same words once more. */
export const AGAIN = /^(?:(?:u+h+|u+m+|h+m+|hey|ok(?:ay)?|sorry|wait|no|jini|genie|can you|could you|would you|will you|please|like|actually|just|ठीक है|हाँ|अच्छा|i (?:didn'?t|did not|couldn'?t) (?:really )?(?:hear|catch|get) (?:that|you|it)|what)(?=[\s,.।?!]|$)[\s,.।?!]*)*(?:(?:say|tell|repeat|read)(?: me)?(?: (?:that|it|this))?(?: to me)?(?: (?:again|once more|one more time))|repeat (?:that|it|yourself)|what did you (?:just )?say|come again|pardon(?: me)?|say again)(?: please)?[\s.।?!]*$/i;
/** Using an app takes many small looks and steps. The repeat guard and Stop still end a turn that goes nowhere. */
const MAX_STEPS = 80;
/** A chat this quiet is over for now, and worth learning from. */
const LEARN_AFTER_MS = 30000;
/** Old chats are read one at a time and slowly, so a free model still has room for the user. */
const CATCH_UP_MS = 3 * 60000;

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
  /** For tests: where the app control helper is. */
  freefall?: FreefallOptions;
  /** For tests: which browser to drive. */
  ownBrowser?: Partial<ConstructorParameters<typeof OwnBrowser>[0]>;
  /** For tests: stand-ins for the coding agents. */
  coders?: Partial<ConstructorParameters<typeof Coders>[0]>;
  concurrency?: number;
  /** Longer work goes on in the background while the chat stays free. Off for a plain library call, which waits for the answer. */
  background?: boolean | { detachMs?: number; quietMs?: number; planMs?: number };
  /** How long a chat must be quiet before Jini learns from it. */
  learnAfterMs?: number;
  env?: NodeJS.ProcessEnv;
  approvalTimeoutMs?: number;
  dataDir?: string;
  bridgeToken?: string;
  /** Inject a model directly (tests, or a custom AI SDK provider). */
  model?: LanguageModel;
}

/** What a task that keeps an eye on something says when there is nothing to say. */
const NOTHING = /^\W*nothing (?:new|has changed|changed)\W*$/i;

export interface HandleOptions {
  goalId?: string;
  signal?: AbortSignal;
  origin?: 'user' | 'automation';
  sessionId?: string;
  /** Passed on by another chat, not said by the user just now: nothing here is a word to the window. */
  passed?: boolean;
  /** The user's own words, in front of this PC. Only those may press what a model may not. Never set for what a routine, a schedule or a phone says. */
  mine?: boolean;
  /** Files that go with the message, by the id they got when they were added. */
  files?: string[];
}

export interface HandleResult {
  goalId: string;
  reply: string;
  /** Set when the work goes on in the background. */
  job?: number;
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
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: process.platform === 'win32' && kind === 'app' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });

/** A long list in a fixed amount of room: descriptions shrink first, then only names are left. Every name stays, so each can still be asked for. */
export function shortList(items: { name: string; about: string }[], room: number): string {
  const names = items.reduce((n, x) => n + x.name.length + 5, 0);
  const each = Math.min(200, Math.floor((room - names) / Math.max(1, items.length)));
  if (each < 24) return `- ${items.map((x) => x.name).join(', ')}`.slice(0, room * 2);
  return items.map((x) => `- ${x.name}: ${x.about.length > each ? `${x.about.slice(0, each).replace(/\s+\S*$/, '')}…` : x.about}`).join('\n');
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/** What Jini says when work goes on by itself: who does it, and that one will hear about it. The same two words every time tell nobody anything. */
const taken = (steps: Step[] = [], more = false): string => {
  const others = [...new Set(steps.filter((s) => !s.check && s.who !== 'Jini').map((s) => s.who))];
  if (others.length) return `${others.length > 1 ? `${others.slice(0, -1).join(', ')} and ${others.at(-1)} start` : `${others[0]} starts`} on that now. I'll tell you when it's done.`;
  return more ? "This takes a bit longer. I'll tell you as soon as I have it." : "I'll work on that in the background and tell you when it's done.";
};
/** Looking something up in Jini's own books is part of answering, however slow the model is. */
const QUICK = new Set(['background_job', 'recall', 'remember', 'forget', 'list_agents', 'coding_agents', 'find_app', 'note_app', 'skill', 'result_query', 'jini_screen', 'jini_window']);
const WORLD_MS = 5 * 60000;
const modelId = (m: LanguageModel): string => (typeof m === 'string' ? m : m.modelId);
export { nowText } from './plan.js';
/** Facts that are nobody's business but the user's. */
const PRIVATE_FACT = /address|phone|mobile|e-?mail|birth|born|allerg|diagnos|illness|condition|medic|doctor|salary|earns|debt|insurance|weigh|pregnan|religio|votes/i;

/** Results of background work, told together in one message. */
export function newsText(jobs: Job[]): string {
  const head = (j: Job) => (j.asks ? `About "${j.goal}":` : j.state === 'done' ? `Done: ${j.goal}` : j.state === 'partly' ? `Partly done: ${j.goal}` : j.state === 'stopped' ? `Stopped: ${j.goal}` : `That didn't work: ${j.goal}`);
  const body = (j: Job) => (j.asks ? (j.waits ?? '') : [j.answer, j.state === 'done' ? '' : j.evidence && !j.answer.includes(j.evidence) ? j.evidence : ''].filter(Boolean).join('\n\n'));
  if (jobs.length === 1) {
    const j = jobs[0]!;
    // Short work needs no heading: the answer says it.
    return j.loose && j.state === 'done' ? j.answer : `${j.asks ? head(j) : `**${head(j)}**`}\n\n${body(j)}`.trim();
  }
  return jobs.map((j) => `- **${head(j)}** ${body(j).replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
}

class EmptyReply extends Error {}

export class Jini extends EventEmitter {
  readonly store: Store;
  readonly broker: PermissionBroker;
  readonly router: IntentRouter;
  skills: SkillRegistry;
  private baseSkillDirs: string[] = [];
  private readonly streamReplies: boolean;
  /** One entry per chat that is working right now. Also what a reloaded window reads to catch up. */
  private readonly turns = new Map<string, { ac: AbortController; goalId: string; text: string; reply: string; steps: PlanStep[]; parts: MessagePart[]; startedAt: number }>();
  /** Messages sent to one chat run one after another; other chats are not held up. */
  private readonly queues = new Map<string, Promise<unknown>>();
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
  private readonly compactor: Compactor;
  /** Work that goes on while the conversation stays free. */
  readonly jobs: Jobs;
  private readonly site: Worksite;
  private readonly gate = new ModelGate();
  /** What was learned from Jini's own work. */
  readonly experience: Experience;
  /** How many phones are linked. The server knows. */
  phones: () => number = () => 0;
  readonly attached: Attachments;
  readonly files: Files;
  /** What Jini is doing on a page, for whoever looks on. */
  onDoing?: (d: Doing) => void;
  /** Jini's own browser window, for work in the background. */
  readonly own: OwnBrowser;
  readonly setup: Setup;
  readonly connector: Connector;
  readonly live: Live;
  /** Commands on this PC. */
  readonly terminal: Terminal;
  readonly speech: VoiceBox;
  /** Tries out every part on this PC. */
  readonly checkup: Checkup;
  /** While the check listens to itself, a conversation does not. */
  private tapped?: (m: FromWorker) => void;
  readonly wake: Wake;
  /** Set by whoever holds the microphone. */
  onWoke?: () => void;
  private readonly outputs: ToolOutputStore;
  /** Terminals the user and Jini share. */
  readonly shells: Shells;
  readonly trust: Trust;
  readonly workshop: Workshop;
  readonly sculptor: Sculptor;
  /** The world, live, and what Jini does with it for the user. */
  readonly globe: Globe;
  readonly active: Active;
  readonly pilot: Pilot;
  readonly channels: Channels;
  private readonly ships = new Ships(() => this.store.getSetting<string>('globe.aisKey'));
  /** What the user has up to look at. */
  readonly cards: Cards;
  readonly shopTalk: ShopTalk;
  /** How many windows are open that can draw. */
  windowsOpen: () => number = () => 0;
  readonly talk: Talk;
  /** Where spoken sound and what was heard go: the window that has the microphone. */
  voiceOut?: { emit: TalkDeps['emit']; play: TalkDeps['play'] };
  readonly undo: UndoLog;
  /** The browser Windows opens links in. */
  private usualBrowser?: BrowserName;
  private worldTimer?: NodeJS.Timeout;
  private traceTimer?: NodeJS.Timeout;
  private catchTimer?: NodeJS.Timeout;
  private changes?: ChangeWatch;
  private worldSeen = '';
  private readonly bg?: { detachMs: number; quietMs: number; planMs: number };
  private readonly newsTimers = new Map<string, NodeJS.Timeout>();
  /** Until when the user counts as typing or speaking. */
  private talkingUntil = 0;
  private lastTalk = 0;
  /** Which step of which job a run belongs to. */
  private readonly runsOfJobs = new Map<string, { job: string; step: string }>();
  /** Work done by agents and helpers, kept across restarts. */
  readonly runs: RunLog;
  /** Claude Code, Codex, OpenCode and Hermes, where they are installed. */
  readonly coders: Coders;
  /** Everything Jini knows, tied together. */
  readonly fabric: Fabric;
  readonly apps: AppIndex;
  readonly search: WebSearch;
  readonly browsers: Browsers;
  readonly page: PageCheck;
  /** Video links the user gave or a search found. Any other one came out of the model's head. */
  private readonly videos = new Set<string>();
  private readonly learning = new Map<string, NodeJS.Timeout>();
  private readonly learnAfterMs: number;
  private readonly closed = new AbortController();
  readonly freefall: FreefallBridge;
  private oldWindowTools: ToolDef[] = [];
  private browserTools: ToolDef[] = [];
  private memoryTimer?: NodeJS.Timeout;
  private readonly modelOverride?: LanguageModel;
  private cachedModel?: Promise<LanguageModel>;
  private extensionManager?: ExtensionManager;
  private readonly customLauncher: boolean;
  private provider: LLMProvider;
  readonly webFetch: WebFetch;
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
    this.broker.onEvent = (e) => {
      this.emitEvent(e);
      this.jobAsks(e.request.actor);
    };
    this.dataDir = opts.dataDir ?? this.env.JINI_DATA_DIR ?? (opts.dbPath && opts.dbPath !== ':memory:' ? dirname(opts.dbPath) : join(tmpdir(), `jini-${randomUUID()}`));
    this.mcp = new McpManager();
    this.capabilities = new CapabilityManager({ store: this.store, broker: this.broker, mcp: this.mcp, dataDir: this.dataDir });
    this.plugins = new PluginManager({
      dir: join(this.dataDir, 'plugins'),
      mcp: this.mcp,
      getState: () => this.store.getSetting('plugins.state'),
      setState: (st) => this.store.setSetting('plugins.state', st),
      values: (plugin) => (this.store.getSetting<Record<string, Record<string, string>>>('plugins.values') ?? {})[plugin] ?? {},
      env: this.env,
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
      onStatus: (s) => {
        this.offerBrowserTools(s.connected);
        this.emitEvent({ type: 'browser.status', connected: s.connected, tabs: s.tabs });
      }
    });
    this.customLauncher = opts.launcher !== undefined;
    this.workforce = new Workforce(this.store, new TaskQueue({ concurrency: opts.concurrency }));
    this.webFetch = opts.webFetch ?? guardedFetch;
    this.launcher = opts.launcher ?? defaultLauncher;
    this.scheduler = new AutomationScheduler(this.store, (a, late) => this.fireAutomation(a, late));
    this.scheduler.onFired = (automation, run) => this.emitEvent({ type: 'automation.fired', automation, run });
    this.scheduler.onCreated = (automation) => this.emitEvent({ type: 'automation.created', automation });
    this.scheduler.start();

    this.modelOverride = opts.model;
    this.sessions = new SessionStore(this.store.db);
    this.compactor = new Compactor(this.sessions);
    this.runs = new RunLog(this.store.db);
    this.runs.onChange = (run) => {
      this.emitEvent({ type: 'run.updated', run });
      const at = this.runsOfJobs.get(run.id);
      if (at) run.steps.forEach((s, i) => this.jobs.tool(at.job, at.step, { key: `${run.id}:${i}`, tool: s.tool ?? s.what, title: s.what === s.tool ? undefined : s.what, args: s.args, status: s.status, note: s.what === s.tool ? s.note : [s.what, s.note].filter(Boolean).join('. ') }));
    };
    if (this.ownsStore) this.tidyAfterRestart();
    if (opts.background) this.bg = { detachMs: 20000, quietMs: 1500, planMs: 12000, ...(typeof opts.background === 'object' ? opts.background : {}) };
    this.site = new Worksite(this.host());
    this.jobs = new Jobs(this.store.db, this.site, (t) => planFilter()(t) && !ON_SCREEN.has(t));
    this.jobs.onChange = (job) => this.emitEvent({ type: 'job.updated', job });
    this.jobs.onNews = (job) => this.newsSoon(job.sessionId);
    this.jobs.onEnd = (job) => this.jobOver(job);
    this.jobs.onUnplanned = (job) => void this.planJob(job.id, job.request, job.sessionId);
    this.gate.onWait = (until) => {
      const why = until ? `the AI service has had enough requests for now. It goes on around ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : undefined;
      for (const j of this.jobs.open()) this.jobs.hold(j.id, why);
    };
    this.freefall = new FreefallBridge({
      ...opts.freefall,
      onStatus: (status) => {
        if (!this.pointerOn()) this.tellPointer({ on: false });
        this.offerAppTools();
        this.emitEvent({ type: 'freefall.status', status });
        // The one that knows what plays has just come, or gone.
        if (status.state === 'ready') this.listenToMedia();
        else if (status.state !== 'starting') this.active?.deaf();
      },
      onEvent: (e) => e.event === 'media' && this.active?.media((e.playing ?? []) as Player[])
    });
    this.memory = new MemoryGraph(this.store.db);
    this.memory.maintain();
    this.fabric = new Fabric(this.store.db, this.memory, this.sessions);
    noteVersion(this.store, this.env.JINI_VERSION, !this.store.getSetting('facts.tidied'));
    if (!this.store.getSetting('facts.tidied')) {
      tidyFacts(this.memory);
      this.store.setSetting('facts.tidied', true);
    }
    this.fabric.onChange = () => this.emitEvent({ type: 'memory.changed' });
    this.experience = new Experience(this.fabric, () => this.learningOn());
    this.experience.trim();
    this.attached = new Attachments(this.dataDir);
    this.sessions.files = (list) => this.attached.words(list, true);
    this.trust = new Trust(this.store, () => this.env.USERPROFILE ?? this.env.HOME ?? homedir());
    this.files = new Files({ trusted: (p) => this.trust.covers(p), dataDir: this.dataDir, attached: this.attached.dir, broker: this.broker, env: this.env, asked: (actor) => this.broker.whyFor?.(actor), onWrite: (n, sid, actor) => {
      this.undo.add('file', `${n.backup ? 'Replaced' : 'Saved'} ${basename(n.path)}`, { ...n, hash: hashOf(n.path) });
      this.fileMade(n.path, sid, actor);
    } });
    this.speech = new VoiceBox({ store: this.store, onSwitch: () => this.talk.on() && this.talk.stop(), dataDir: this.dataDir, worker: this.env.JINI_SPEECH_WORKER, helper: defaultFreefallExe(this.env), onStatus: (status) => this.emitEvent({ type: 'voice.status', status }), on: (m) => (this.tapped ?? ((x) => this.talk.heard(x)))(m) });
    this.checkup = new Checkup(this, { model: () => this.agentModel(), tap: (f) => (this.tapped = f), changed: (state) => this.emitEvent({ type: 'check.changed', state }) });
    this.wake = new Wake({
      dataDir: this.dataDir,
      worker: this.env.JINI_SPEECH_WORKER,
      helper: defaultFreefallExe(this.env),
      isOn: () => this.store.getSetting<boolean>('voice.wake') === true,
      setOn: (on) => this.store.setSetting('voice.wake', on),
      onStatus: () => this.emitEvent({ type: 'voice.status', status: { ...this.speech.status(), wake: this.wake.status() } }),
      heard: () => this.onWoke?.()
    });
    this.talk = new Talk({
      speech: this.speech,
      handle: (text, sessionId, note) => {
        this.notes.set(sessionId, note);
        return this.handle(text, { sessionId, mine: true });
      },
      cancel: (id) => void this.cancelTurn(id),
      stopped: () => (this.globe.tour.hold(), this.globe.pace(0)),
      busy: (on) => this.setTalking(on),
      answer: (text) => this.broker.answerInWords(text),
      emit: (e) => this.voiceOut?.emit(e),
      play: (id, pcm, rate) => this.voiceOut?.play(id, pcm, rate),
      voice: () => this.voiceStyle(),
      pace: { get: () => Math.min(1.8, Math.max(0.85, Number(this.store.getSetting<number>('voice.pace')) || 1)), set: (k) => this.store.setSetting('voice.pace', k) }
    });
    this.workshop = new Workshop(this.dataDir, {
      show: (s) => this.emitEvent({ type: 'workshop.show', ...s }),
      changed: () => this.emitEvent({ type: 'workshop.changed' }),
      watched: () => this.windowsOpen() > 0,
      models: () => this.lookers()
    });
    this.shopTalk = new ShopTalk(this.workshop);
    this.sculptor = new Sculptor({ store: this.store, workshop: this.workshop, broker: this.broker, onChange: () => this.emitEvent({ type: 'workshop.changed' }) });
    this.shells = new Shells({
      env: this.env,
      broker: this.broker,
      trusted: (f) => this.trust.covers(f),
      onData: (id, data) => this.emitEvent({ type: 'shell.data', id, data }),
      onChange: () => this.emitEvent({ type: 'shells.changed' }),
      onOpened: (id) => this.emitEvent({ type: 'shell.opened', id })
    });
    this.terminal = new Terminal({
      trusted: (f) => this.trust.covers(f),
      env: this.env,
      broker: this.broker,
      onOutput: (callId, sessionId, text) => callId && this.emitEvent({ type: 'step.output', sessionId, callId, text: text.slice(-4000) }),
      onChange: () => this.emitEvent({ type: 'commands.changed' })
    });
    this.undo = new UndoLog(this.store.db);
    this.keepUndo();
    // Once, for what was saved before requests were kept out. It can be put back under What Jini did.
    if (!this.store.getSetting('facts.sifted')) {
      sift(this.memory);
      this.store.setSetting('facts.sifted', true);
    }
    this.learnAfterMs = opts.learnAfterMs ?? LEARN_AFTER_MS;
    this.apps = new AppIndex(this.fabric, this.desktop);
    this.apps.onChange = (added) => this.emitEvent({ type: 'apps.changed', added: added.length });
    this.browsers = new Browsers(this.env);
    this.page = new PageCheck(this.freefall);
    this.own = new OwnBrowser({ dataDir: this.dataDir, browsers: this.browsers, broker: this.broker, more: () => this.asksMore(), personal: (t) => this.isPersonal(t), onState: () => this.emitEvent({ type: 'world.changed' }), onPage: (k, p) => this.cards?.sees(k, p), onDoing: (d) => this.onDoing?.(d), ...opts.ownBrowser });
    this.coders = new Coders({
      dataDir: this.dataDir,
      runs: this.runs,
      broker: this.broker,
      env: this.env,
      npmCli: npmCliNextTo(),
      getSigned: () => this.store.getSetting<Partial<Record<CoderId, boolean>>>('coders.signed') ?? {},
      setSigned: (v) => this.store.setSetting('coders.signed', v),
      own: () => this.store.getSetting<OwnCoder[]>('coders.own') ?? [],
      trusted: (p) => this.trust.covers(p),
      givable: (p) => {
        try {
          return !!this.trust.fit(p);
        } catch {
          return false;
        }
      },
      named: (folder, sessionId) => !!sessionId && namesFolder([...(this.sessions.get(sessionId) ? this.sessions.messages(sessionId).filter((m) => m.role === 'user').slice(-30).map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ')) : []), ...(this.answers.get(sessionId) ?? [])], folder),
      asksMore: () => this.asksMore(),
      view: (o) => this.shells.view({ of: o.name, run: o.run.id, folder: o.folder }),
      ...opts.coders
    });
    this.setup = new Setup({
      save: async (c, fallbacks) => {
        await this.setProviderConfig(c, 'user', true);
        this.store.setSetting('provider.fallbacks', fallbacks);
        this.emitEvent({ type: 'world.changed' });
      },
      current: () => (this.provider instanceof ConfigurableProvider ? this.provider.config : undefined),
      coders: this.coders,
      own: this.own,
      plugins: this.plugins,
      reloadPlugins: () => this.reloadPlugins(),
      mcp: this.mcp,
      broker: this.broker,
      apps: () => ({ on: this.screenControlOn(), ...this.freefall.getStatus() }),
      phones: () => this.phones(),
      env: this.env,
      show: (place) => this.emitEvent({ type: 'ui.go', place })
    });
    this.mcp.passes = {
      get: (id) => (this.store.getSetting<Record<string, Pass>>('mcp.passes') ?? {})[id],
      set: (id, p) => {
        const { [id]: _, ...rest } = this.store.getSetting<Record<string, Pass>>('mcp.passes') ?? {};
        this.store.setSetting('mcp.passes', p ? { ...rest, [id]: p } : rest);
      }
    };
    this.connector = new Connector({
      mcp: this.mcp,
      add: (c) => this.addMcpServer(c),
      remove: (id) => this.removeMcpServer(id),
      broker: this.broker,
      fetch: this.webFetch as typeof fetch,
      open: (url) => this.launcher(url, 'url').then(() => undefined),
      show: (place) => this.emitEvent({ type: 'ui.go', place }),
      app: (name) => {
        const hit = this.apps.lookup(name);
        return 'app' in hit ? hit.app.name : undefined;
      },
      plugin: (name) => this.setup.addPlugin(name),
      ready: () => this.refreshMcpTools(),
      toolsOf: (id) => this.mcpToolsOf(id)
    });
    this.search = new WebSearch({ webFetch: this.webFetch, keys: () => this.searchKeys(), services: !opts.webFetch });
    this.memoryTimer = setInterval(() => this.memory.maintain(), 6 * 3600000);
    this.memoryTimer.unref?.();
    const outputs = (this.outputs = new ToolOutputStore(this.store.db));
    this.tools = new ToolRegistry(this.broker, outputs);
    this.tools.registerAll([resultQueryTool(outputs), ...memoryTools(this.memory, (id) => this.lastSaid(id)), recallTool(this.fabric), this.skillTool(), lookTool({ get: () => this.look(), set: (p) => this.setLook(p, true) })]);
    // With jobs there is one kind of plan. The to-do list is for when everything happens in the chat itself.
    if (this.bg) this.tools.register(jobTool({ jobs: () => this.jobs, begin: (goal, sid) => this.beginJob(goal, sid), goAhead: (id) => this.site.goAhead(id) }));
    else this.tools.register(todoTool(() => undefined, (sid, todos) => this.saveTodos(sid, todos)));
    this.tools.register(this.routineTool());
    const builtins = builtinTools({
        launcher: this.launcher,
        customLauncher: this.customLauncher,
        desktop: this.desktop,
        browser: this.browser,
        webFetch: this.webFetch,
        workforce: this.workforce,
        lastWork: (id) => this.lastWork(id),
        scheduler: this.scheduler,
        capabilities: this.capabilities,
        search: this.search,
        ...(this.onWindows() ? { browsers: this.browsers, page: this.page, apps: this.apps } : {}),
        toFront: (app, signal) => this.toFront(app, signal),
        toPlace: (id) => this.toPlace(id),
        onAppUsed: (app, sessionId) => this.appUsed(app.id, sessionId),
        videoKnown: (id, sessionId) => this.videos.has(id) || (!!sessionId && this.sessions.messages(sessionId).some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.includes(id)))),
        mayPress: () => this.screenControlOn() && this.screenMode() !== 'look',
        asked: (actor) => this.broker.whyFor?.(actor),
        lookUp: async (q, signal) => {
          const r = this.windowsOpen() > 0 ? await this.cards.web(q, signal) : undefined;
          return r && 'text' in r ? r.text : undefined;
        },
        onScheduled: (id, ctx) => {
          const automation = this.scheduler.list().find((a) => a.id === id);
          if (automation) this.undo.add('schedule', `Set "${automation.name}"`, { automation, added: true });
          this.syncFabric();
          this.made(ctx.actor, 'set', `reminder:${id}`, ctx.sessionId);
        },
        onAgentCreated: (e) => {
          this.undo.add('agent', `Made the agent ${(e as Employee).name}`, { agent: e as Employee, added: true });
          this.emitEvent({ type: 'employee.created', employee: e as Employee });
        },
        onAgentRemoved: (id, agent) => {
          if (agent) this.undo.add('agent', `Removed the agent ${agent.name}`, { agent });
          this.runs.removeOf(id);
          this.fabric.drop(`agent:${id}`);
          this.emitEvent({ type: 'employee.removed', id });
        }
      });
    this.tools.registerAll(builtins);
    this.tools.registerAll(coderTools(this.coders));
    this.tools.registerAll(this.files.tools());
    this.tools.registerAll(this.terminal.tools());
    this.tools.register(this.shells.tool());
    this.tools.registerAll(this.workshop.tools());
    this.tools.register(this.sculptor.tool());
    this.tools.register(eyesTool({ models: () => this.lookers(), desktop: this.desktop, broker: this.broker, where: (p) => this.pictureAt(p), trusted: (p) => this.trust.covers(p) }));
    if (this.onWindows()) this.tools.registerAll(pcTools({ broker: this.broker, player: (what) => this.active.key(what) }));
    this.tools.register(this.undo.tool());
    this.tools.register(placeTool((id) => this.toPlace(id)));
    this.cards = new Cards({
      fetch: this.webFetch,
      search: (q, n, signal) => this.search.search(q, n, signal),
      // A result that leads into the user's own network was not chosen by the user.
      read: async (url, signal) => (isPrivateUrl(url) ? '' : (await this.search.read(url, false, signal)).text),
      where: (p) => this.files.where(p),
      home: this.files.home,
      isOpen: () => this.windowsOpen() > 0,
      changed: (cards, fresh) => this.emitEvent({ type: 'cards.changed', cards, fresh }),
      usualPlace: { get: () => this.store.getSetting<string>('cards.place'), set: (p) => this.store.setSetting('cards.place', p) },
      reminders: () => this.sayReminders(),
      agents: () => this.sayAgents(),
      ...(this.own.which() ? { browser: { pages: () => this.own.pages(), open: (k: string, url: string) => this.own.open(k, url), hold: (k: string, on: boolean) => this.own.hold(k, on) } } : {})
    });
    this.tools.registerAll(this.cards.tools());
    setFlightKey(this.store.getSetting<string>('globe.flightKey') ?? '');
    this.globe = new Globe({
      get: this.webFetch,
      earth: (earth) => void this.setLook({ earth }, true),
      kept: { get: (k) => this.store.getSetting(k), set: (k, v) => this.store.setSetting(k, v) },
      isOpen: () => this.windowsOpen() > 0,
      changed: (state, go) => {
        this.emitEvent({ type: 'globe.changed', state });
        if (go) this.toPlace('globe');
      },
      peek: () => this.cards.world(),
      tell: (text) => {
        const id = randomUUID();
        this.emitEvent({ type: 'reminder', id, text });
        this.emitEvent({ type: 'message', goalId: id, text });
      },
      aloud: { say: (text) => this.talk.talking() && this.talk.say(text), state: () => (this.talk.talking() ? this.talk.state : 'off') },
      sky,
      weather: async (p) => {
        const w = await weatherAt(p, this.webFetch);
        return w && { say: sayWeather(w), hours: w.hours, now: w.now };
      },
      reminders: () => this.sayReminders(),
      done: (since) => this.jobs.list(undefined, 40).filter((j) => j.updatedAt > since && j.state === 'done').map((j) => j.goal.slice(0, 100)),
      ships: (a) => (this.store.getSetting('globe.aisKey') ? this.ships.around(a) : undefined),
      films: (p) => filmsAt(this.webFetch, p, this.store.getSetting<string>('globe.windyKey') || undefined)
    });
    this.tools.registerAll(this.globe.tools());
    this.channels = new Channels({
      sessions: this.sessions,
      main: () => this.mainChat(),
      current: () => this.currentSession(),
      busy: (id) => this.chatBusy(id),
      answer: (id, text) => this.handle(text, { sessionId: id, passed: true }).then((r) => ({ reply: r.reply, job: r.job })),
      tell: (id, text) => void this.tell(id, text, undefined, true),
      show: (id) => {
        if (!this.windowsOpen()) return false;
        this.openSession(id);
        this.emitEvent({ type: 'chat.go', sessionId: id });
        return true;
      },
      changed: () => this.emitEvent({ type: 'changed', topics: ['chats'] })
    });
    this.tools.registerAll(this.channels.tools());
    const front = (w: 'timer' | 'command' | 'browser' | 'helper', id: string) => {
      if (w === 'browser') return void this.cards.quick('show your browser', AbortSignal.timeout(5000)).catch(() => undefined);
      const c = w === 'command' ? this.terminal.list().find((x) => x.id === id) : undefined;
      if (c) return void this.toPlace('terminal');
      this.toPlace(w === 'timer' ? 'tasks' : 'agents');
    };
    this.active = new Active({
      ready: () => this.freefall.getStatus().state === 'ready',
      windows: () => this.freefall.call<OpenWindow[]>('windows', {}, undefined, 8000),
      window: async (pid, act) => void (await this.freefall.call('window', { pid, do: act }, undefined, 9000)),
      player: async (act, app, to) => (await this.freefall.call<{ did: boolean }>('media_do', { what: act, app, ...(to === undefined ? {} : { to }) }, undefined, 8000)).did,
      timers: () => this.scheduler.list().flatMap((a) => (a.enabled && a.schedule.kind === 'once' ? [{ id: a.id, name: a.name, due: a.schedule.at, createdAt: a.createdAt ?? 0 }] : [])),
      commands: () => this.terminal.running(),
      browsing: () => this.own.pages().map((p) => ({ id: p.key, title: p.title, url: p.url })),
      helpers: () => [...this.runs.running().map((x) => ({ id: x.id, name: x.name, task: x.task, startedAt: x.startedAt })), ...this.jobs.open().filter((j) => j.state === 'working').map((j) => ({ id: `job:${j.id}`, name: 'Jini', task: j.goal, startedAt: j.createdAt }))],
      stop: (kind, id) => {
        if (kind === 'timer') this.scheduler.cancel(id);
        else if (kind === 'command') this.terminal.kill(id);
        else if (kind === 'browser') void this.own.shut(id);
        else if (id.startsWith('job:')) this.jobs.stop(id.slice(4));
        else this.stopRun(id);
      },
      go: (kind, id) => (kind === 'helper' && id.startsWith('job:') ? void this.toPlace('visual') : front(kind, id)),
      changed: (items) => this.emitEvent({ type: 'active.changed', items })
    });
    this.tools.register(this.active.tool());
    this.pilot = new Pilot({ isOpen: () => this.windowsOpen() > 0, send: (e) => this.emitEvent(e) });
    this.tools.register(this.pilot.tool());
    this.tools.after = (name, args, o) => this.active.did(name, args, o);
    if (this.ownsStore) this.active.start();
    this.mainChat();
    this.globe.run();
    this.tools.register(this.setup.tool());
    this.tools.register(this.connector.tool());
    this.live = new Live({
      ff: this.freefall,
      on: () => this.screenControlOn(),
      // While a step uses the screen, work in the background keeps its hands off it. The model's own steps see to that themselves.
      call: async (name, args, ctx) => {
        const free = await this.site.screen.enter(ctx.signal);
        try {
          return await this.tools.call(name, args, ctx);
        } finally {
          free();
        }
      },
      isApp: (name) => 'app' in this.apps.lookup(name),
      keep: (said, did, steps) => {
        const chat = this.liveChat();
        this.sessions.append(chat, 'user', [{ type: 'text', text: said }]);
        this.tell(chat, did, undefined, false, steps);
      },
      doing: (tool, args) => this.emitEvent({ type: 'live.step', tool, args }),
      think: async (text, note, check) => {
        const chat = this.liveChat();
        this.notes.set(chat, note);
        this.checks.set(chat, check);
        try {
          return await this.handle(text, { sessionId: chat, mine: true });
        } finally {
          if (this.checks.get(chat) === check) this.checks.delete(chat);
        }
      },
      judge: async (prompt, signal) => {
        const model = await this.agentModel();
        return model ? (await generateText({ model, prompt, abortSignal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), maxOutputTokens: 1200 })).text : '';
      }
    });
    if (this.own.which()) this.tools.registerAll(this.own.tools());
    this.oldWindowTools = builtins.filter((t) => OLD_WINDOW_TOOLS.has(t.name));
    this.browserTools = builtins.filter((t) => t.name.startsWith('browser_'));
    if (this.onWindows()) {
      this.tools.registerAll([findAppTool(this.apps, this.fabric), appNoteTool((n) => this.apps.known(n), this.fabric)]);
      this.apps.start(this.env);
    }
    this.offerAppTools();
    this.offerBrowserTools(this.browser.status().connected);
    this.syncFabric();
    this.changes = new ChangeWatch(this.store.db, (t) => this.onChanged(t));
    // Work that was cut off goes on where it can.
    if (this.bg) {
      this.jobs.resume();
      for (const s of this.sessions.list(200)) if (this.jobs.untold(s.id).length) this.newsSoon(s.id);
      this.watchWorld();
    }
    if ((!opts.model || opts.freefall) && this.screenControlOn()) void this.freefall.start();
  }

  /** Windows, and starting things for real (tests bring their own launcher). */
  private onWindows(): boolean {
    return process.platform === 'win32' && !this.customLauncher;
  }

  searchKeys(): SearchKeys {
    return this.store.getSetting<SearchKeys>('search.keys') ?? {};
  }

  setSearchKey(service: keyof SearchKeys, key: string): void {
    const keys = this.searchKeys();
    if (key.trim()) keys[service] = key.trim();
    else delete keys[service];
    this.store.setSetting('search.keys', keys);
  }

  private appUsed(id: string, sessionId?: string): void {
    this.fabric.used(id);
    if (!sessionId) return;
    this.syncChat(sessionId);
    this.fabric.tie(`chat:${sessionId}`, 'used', id);
  }

  private syncChat(id: string): void {
    const s = this.sessions.get(id);
    if (s) this.fabric.put('chat', `chat:${id}`, s.title, { data: { at: s.updatedAt } });
  }

  /** Agents, reminders, skills and the rest live in their own places. Memory only mirrors what is there. */
  syncFabric(): void {
    const f = this.fabric;
    f.sync('agent', this.workforce.list().map((e) => ({ id: e.id, name: e.name, words: e.role, data: { last: this.lastWork(e.id) ?? '' } })).concat(this.coders.list().filter((c) => c.installed).map((c) => ({ id: `code:${c.id}`, name: c.name, words: 'coding agent, code, programming, software', data: { last: this.lastWork(`code:${c.id}`) ?? '' } }))));
    f.sync('reminder', this.scheduler.list().map((a) => ({ id: a.id, name: a.name, words: a.action.type === 'notify' ? a.action.message : a.action.text, data: { when: describeSchedule(a.schedule), on: a.enabled } })));
    f.sync('skill', this.skills.list().map((k) => ({ id: k.name, name: k.name, words: k.description.slice(0, 200) })));
    f.sync('plugin', this.plugins.list().map((p) => ({ id: p.name, name: p.name, words: (p.description ?? '').slice(0, 200) })));
    f.sync('job', this.jobs.list(undefined, 60).filter((j) => !j.draft && j.steps.length).map((j) => ({ id: j.id, name: j.goal, words: `${j.request.slice(0, 200)} ${j.answer.replace(/\s+/g, ' ').slice(0, 400)}`, data: { when: `${j.state}, ${new Date(j.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` } })));
    f.sync('routine', this.routines().map((r) => ({ id: r.id, name: r.title, words: (r.description ?? r.instructions).slice(0, 200) })));
    f.sync('chat', this.sessions.list(1000).filter((s) => s.messageCount > 0).map((s) => ({ id: s.id, name: s.title, data: { at: s.updatedAt } })));
    if (this.onWindows()) f.sync('profile', this.browsers.profiles().map((p) => ({ id: `${p.browser}/${p.dir}`, name: `${LABEL[p.browser]} ${p.name}`, words: p.also.join(', ') })));
  }

  /** For the search box on the Memory screen. */
  lookUp(query: string): { facts: { id: string; text: string }[]; things: { id: string; kind: string; name: string }[]; chats: { id: string; title: string; text: string; at: number }[] } {
    return {
      facts: this.memory.search(query, 20).map((f) => ({ id: f.id, text: `${f.subject} ${f.predicate} ${f.object}` })),
      things: this.fabric.search(query, 12).filter((t) => t.kind !== 'chat').map(({ id, kind, name }) => ({ id, kind, name })),
      chats: this.sessions.search(query, 8).map((c) => ({ id: c.sessionId, title: c.title, text: c.text, at: c.at }))
    };
  }

  learningOn(): boolean {
    return this.store.getSetting<boolean>('memory.learn') !== false;
  }

  /**
   * Whether plans look at how something like it was done before. Off from the start: measured with the
   * free model on the same requests, it made plans neither shorter nor better.
   */
  waysOn(): boolean {
    return this.learningOn() && this.store.getSetting<boolean>('learn.ways') === true;
  }

  setWays(on: boolean): boolean {
    if (on !== this.waysOn()) this.undo.add('setting', on ? 'Let plans use ways that worked' : 'Stopped plans from using ways that worked', { key: 'learn.ways', before: this.waysOn() });
    this.store.setSetting('learn.ways', on);
    return this.waysOn();
  }

  setLearning(on: boolean): void {
    if (on !== this.learningOn()) this.undo.add('setting', on ? 'Turned learning on' : 'Turned learning off', { key: 'memory.learn', before: this.learningOn() });
    this.store.setSetting('memory.learn', on);
    if (on) return;
    for (const t of this.learning.values()) clearTimeout(t);
    this.learning.clear();
  }

  private async toFront(app: string, signal: AbortSignal): Promise<string | undefined> {
    if (this.freefall.getStatus().state !== 'ready' || this.screenMode() === 'look') return undefined;
    const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, '').trim();
    const want = flat(app);
    const w = (await this.page.all(signal)).find((x) => flat(x.app) === want || flat(x.exe) === want || flat(x.app).endsWith(` ${want}`));
    if (!w) return undefined;
    return this.freefall.call<{ title: string }>('window', { pid: w.pid, do: 'front' }, signal).then((r) => r.title || w.app, () => undefined);
  }

  private readonly notes = new Map<string, string>();
  /** Goes with one message to the model and is not kept. */
  /** Looks whether what was asked through the live bar is really done. */
  private readonly checks = new Map<string, LiveCheck>();
  private takeNote(sessionId?: string): string {
    const n = (sessionId && this.notes.get(sessionId)) || '';
    if (sessionId) this.notes.delete(sessionId);
    return n;
  }

  /** The chat that belongs to the live bar. A new one starts after a quiet night. */
  liveChat(): string {
    const id = this.store.getSetting<string>('live.session');
    const s = id ? this.sessions.get(id) : undefined;
    if (s && Date.now() - s.updatedAt < 8 * 3600000) return s.id;
    const now = this.store.getSetting<string>('session.current');
    const fresh = this.sessions.create('Live');
    this.store.setSetting('live.session', fresh.id);
    if (now) this.store.setSetting('session.current', now);
    return fresh.id;
  }

  private readonly liveStops = new Set<AbortController>();
  /** Something said to the live bar. */
  async liveDo(text: string): Promise<LiveAnswer> {
    const chat = this.liveChat();
    if (/^(stop|cancel|enough|halt)[.! ]*$/i.test(text.trim())) {
      this.liveStop();
      return { say: 'Stopped', by: 'jini', ok: true, ms: 0, stay: true };
    }
    const ac = new AbortController();
    this.liveStops.add(ac);
    this.emitEvent({ type: 'live.started', sessionId: chat });
    try {
      return await this.live.do(text, ac.signal, chat);
    } finally {
      this.liveStops.delete(ac);
    }
  }

  liveStop(): void {
    for (const a of this.liveStops) a.abort(new Error('stopped'));
    this.freefall.letGo();
    const chat = this.store.getSetting<string>('live.session');
    if (chat) this.cancelTurn(chat);
  }

  /** What was said in plain words is known at once, without asking a model. */
  private learnNow(said: string, sessionId: string): void {
    if (!this.learningOn()) return;
    const got = learnAtOnce(this.memory, said);
    for (const f of got) {
      this.memory.from(f.id, 'chat', sessionId);
      for (const name of [f.subject, f.object]) {
        const t = this.fabric.named(name);
        if (t && t.id !== 'you') this.fabric.tie(`chat:${sessionId}`, 'about', t.id);
      }
    }
    if (got.length) this.broker.audit('jini', 'memory.learn', 'automatic', 'executed', `Learned: ${got.map((f) => `${f.subject} ${f.predicate} ${f.object}`).join('; ')}`.slice(0, 500));
  }

  /** Once a chat has been quiet for a while, note what the user said about themselves in it. */
  private learnLater(sessionId: string, model: LanguageModel): void {
    clearTimeout(this.learning.get(sessionId));
    if (!this.learningOn()) return;
    const t = setTimeout(() => {
      this.learning.delete(sessionId);
      void this.learnFrom(sessionId, model)
        .then(() => this.recapChat(sessionId, model))
        .catch((e: Error) => this.broker.audit('jini', 'memory.learn', 'automatic', 'failed', e.message.slice(0, 200)));
    }, this.learnAfterMs);
    t.unref?.();
    this.learning.set(sessionId, t);
  }

  async learnFrom(sessionId: string, model: LanguageModel): Promise<number> {
    if (!this.learningOn() || this.turns.has(sessionId)) return 0;
    const key = `learn.upto.${sessionId}`;
    const upto = this.store.getSetting<number>(key) ?? 0;
    const news = this.sessions.messages(sessionId).filter((m) => m.role === 'user' && m.createdAt > upto);
    if (!news.length) return 0;
    const said = news.map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'));
    const got = await learn(this.memory, said, model, this.closed.signal);
    // Moved on only when it worked, so a busy provider does not cost what was said.
    if (this.sessions.get(sessionId)) this.store.setSetting(key, news.at(-1)!.createdAt);
    if (got.facts.length) this.broker.audit('jini', 'memory.learn', 'automatic', 'executed', `Learned: ${got.facts.map((f) => `${f.subject} ${f.predicate} ${f.object}`).join('; ')}`.slice(0, 500));
    for (const f of got.facts) this.memory.from(f.id, 'chat', sessionId);
    for (const f of got.facts) for (const name of [f.subject, f.object]) {
      const t = this.fabric.named(name);
      if (t && t.id !== 'you') this.fabric.tie(`chat:${sessionId}`, 'about', t.id);
    }
    return got.facts.length;
  }

  private lastSaid(sessionId?: string): string | undefined {
    const m = sessionId ? this.sessions.messages(sessionId).filter((x) => x.role === 'user').at(-1) : undefined;
    return m?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
  }

  /** What is known, in words a person would use, and the card each belongs on. */
  known(facts = this.memory.list()): (Fact & { group: Group; lead: string; value: string })[] {
    const people = this.fabric.people();
    return facts.map((f) => ({ ...f, group: groupOf(f, people), ...sentence(f) }));
  }

  changeFact(id: string, value: string): boolean {
    if (isSecret(value)) throw new Error('Passwords, PINs and card numbers are never saved.');
    return !!this.memory.change(id, value);
  }

  private lastMessageAt(sessionId: string): number {
    return this.sessions.messages(sessionId).at(-1)?.createdAt ?? 0;
  }

  /** Writes down what a chat was about, once there is something to say and only when it moved on since. */
  async recapChat(sessionId: string, model: LanguageModel): Promise<boolean> {
    if (!this.learningOn() || this.turns.has(sessionId)) return false;
    const last = this.lastMessageAt(sessionId);
    if (!last || last <= (this.store.getSetting<number>(`recap.upto.${sessionId}`) ?? 0)) return false;
    const lines = this.sessions.messages(sessionId).map((m) => ({ role: m.role, text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n') })).filter((l) => l.text.trim());
    const enough = lines.filter((l) => l.role === 'user').reduce((n, l) => n + l.text.length, 0) > 40;
    const note = enough ? await recap(lines, model, this.closed.signal) : undefined;
    if (!this.sessions.get(sessionId) || this.closed.signal.aborted) return false;
    this.store.setSetting(`recap.upto.${sessionId}`, last);
    if (!note) return false;
    this.syncChat(sessionId);
    this.fabric.setNote(`chat:${sessionId}`, note);
    this.fabric.mention(`chat:${sessionId}`, note);
    return true;
  }

  /** Reads one older chat that was closed before Jini could learn from it. True when there was one. */
  async catchUp(): Promise<boolean> {
    if (!this.learningOn() || this.turns.size || Date.now() - this.lastTalk < 20000 || this.jobs.open().some((j) => j.state === 'working')) return false;
    const seen = (k: string, id: string) => this.store.getSetting<number>(`${k}.upto.${id}`) ?? 0;
    const next = this.sessions.list(200).find((s) => s.messageCount > 0 && !this.learning.has(s.id) && Date.now() - s.updatedAt < 60 * 86400000 && this.lastMessageAt(s.id) > seen('recap', s.id));
    const model = next && (await this.workModel());
    if (!next || !model) return false;
    await this.learnFrom(next.id, model);
    await this.recapChat(next.id, model);
    return true;
  }

  /** Work cut off by a crash or shutdown is closed, so nothing looks like it is still running. */
  private tidyAfterRestart(): void {
    for (const g of this.store.listGoals()) {
      if (g.status !== 'active' && g.status !== 'planning') continue;
      for (const s of g.plan) if (s.status === 'running' || s.status === 'pending') s.status = 'cancelled';
      this.store.saveGoal({ ...g, status: 'cancelled', activeWorkers: [] });
    }
    this.sessions.closeInterrupted('I was closed before I could answer this. Send it again if you still need it.');
  }

  /** Stop the reply being written in a chat, or every reply when no chat is given. */
  cancelTurn(sessionId?: string): boolean {
    const hit = sessionId ? [this.turns.get(sessionId)].filter((t) => t !== undefined) : [...this.turns.values()];
    for (const t of hit) t.ac.abort(new Error('cancelled'));
    if (!sessionId) for (const a of this.unseen) a.abort(new Error('cancelled'));
    return hit.length > 0;
  }

  activeTurns(): { sessionId: string; goalId: string; text: string; reply: string; steps: PlanStep[]; parts: MessagePart[]; startedAt: number }[] {
    return [...this.turns.entries()].map(([sessionId, { ac: _ac, ...t }]) => ({ sessionId, ...t }));
  }

  deleteSession(id: string): boolean {
    if (this.sessions.get(id)?.kind === 'main') throw new Error('The main chat stays');
    this.cancelTurn(id);
    this.store.deleteSetting(`todos.${id}`);
    this.store.deleteSetting(`learn.upto.${id}`);
    this.store.deleteSetting(`recap.upto.${id}`);
    clearTimeout(this.learning.get(id));
    this.learning.delete(id);
    this.compactor.forget(id);
    clearTimeout(this.newsTimers.get(id));
    this.newsTimers.delete(id);
    this.jobs.removeSession(id);
    this.fabric.drop(`chat:${id}`);
    // The copies of attached files go with the chat they were given to.
    for (const m of this.sessions.messages(id)) for (const p of m.parts) if (p.type === 'file') this.attached.drop(p.id);
    return this.sessions.delete(id);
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
    if (this.talk?.talking()) this.alsoSay(e);
  }

  /** In a spoken conversation, what appears in the chat is also said. */
  private alsoSay(e: JiniEvent): void {
    if (e.type === 'turn.started') this.talk.begun(e.sessionId, e.goalId);
    else if (e.type === 'message.delta') this.talk.delta(e.goalId, e.text);
    else if (e.type === 'step.started') this.talk.step(e.goalId);
    else if (e.type === 'message' && e.news) this.talk.news(e.sessionId, e.spoken ?? e.text);
    else if (e.type === 'permission.requested') {
      const what = spoken(e.request.action.description.split('\n')[0]!.replace(/[{}]/g, ''), 160).replace(/[.?!:\s]+$/, '');
      this.talk.question(wordsMayAnswer(e.request) ? `I need your OK. ${what}. Shall I?` : `I need your OK on the screen. ${what}.`);
    }
  }

  voiceStyle(): { sid: number; speed: number } {
    const v = this.store.getSetting<{ sid?: number; speed?: number }>('voice.style') ?? {};
    return { sid: Math.min(9, Math.max(0, Math.round(v.sid ?? 0))), speed: Math.min(1.5, Math.max(0.7, v.speed ?? 1.05)) };
  }
  setVoiceStyle(v: { sid?: number; speed?: number }): { sid: number; speed: number } {
    this.store.setSetting('voice.style', { ...this.voiceStyle(), ...v });
    return this.voiceStyle();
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

  /** `confirmed` is set when the person pressed Save on this PC, which is already a yes. */
  async setProviderConfig(cfg: Partial<ProviderConfig>, actor = 'user', confirmed = false): Promise<MaskedProviderConfig> {
    const d = confirmed ? { approved: true, reason: 'saved in Settings' } : await this.broker.request({ type: 'settings.provider.set', description: 'Change the language model provider configuration', params: { kind: cfg.kind, baseUrl: cfg.baseUrl, model: cfg.model } }, actor);
    if (!d.approved) throw new Error(`permission denied: ${d.reason}`);
    const saved = saveProviderConfig(this.store, cfg);
    // Somebody who brings their own service has chosen where their words go. The free one does not stay behind it.
    const spare = this.store.getSetting<ProviderConfig[]>('provider.fallbacks') ?? [];
    if (saved.apiKey !== 'anonymous' && spare.some((f) => f.apiKey === 'anonymous')) this.store.setSetting('provider.fallbacks', spare.filter((f) => f.apiKey !== 'anonymous'));
    this.provider = new ConfigurableProvider(saved);
    this.router.setProvider(this.provider);
    this.cachedModel = undefined;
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
    this.closed.abort();
    for (const t of this.learning.values()) clearTimeout(t);
    this.learning.clear();
    this.apps.stop();
    this.jobs.stopAll();
    for (const t of this.newsTimers.values()) clearTimeout(t);
    this.newsTimers.clear();
    this.coders.close();
    this.terminal.stopAll();
    this.shells.closeAll();
    this.speech.close();
    this.wake.rest();
    this.own.close();
    this.active.close();
    this.globe.stop();
    this.ships.stop();
    this.freefall.stop();
    if (this.memoryTimer) clearInterval(this.memoryTimer);
    clearInterval(this.worldTimer);
    clearInterval(this.traceTimer);
    clearInterval(this.catchTimer);
    this.changes?.stop();
    this.scheduler.stop();
    this.cancelTurn();
    this.workforce.queue.cancelAll();
    void this.mcp.disconnectAll();
    if (this.ownsStore) this.store.close();
  }

  private save(goal: Goal): void {
    // Talking is not a task. A goal is kept only once there is something Jini did or must ask about.
    if (goal.plan.every((s) => s.action.type === 'chat.reply') && !goal.openQuestions.length) return;
    goal.updatedAt = Date.now();
    const total = goal.plan.length;
    const done = goal.plan.filter((s) => s.status === 'done' || s.status === 'skipped' || s.status === 'denied' || s.status === 'failed' || s.status === 'cancelled').length;
    goal.progress = total ? Math.round((done / total) * 100) / 100 : goal.status === 'completed' ? 1 : 0;
    this.store.saveGoal(goal);
    this.emitEvent({ type: 'goal.updated', goal: structuredClone(goal) });
  }

  private listenToMedia(): void {
    void this.freefall.call('media_watch', { on: true }, undefined, 8000).catch(() => undefined);
  }

  /** Opens one of Jini's own screens, when there is a window to open it in. */
  toPlace(id: string): boolean {
    if (!this.windowsOpen()) return false;
    this.emitEvent({ type: 'ui.go', place: id, front: true });
    return true;
  }

  async handle(text: string, opts: HandleOptions = {}): Promise<HandleResult> {
    const clean = text.trim();
    if (!clean) throw new Error('empty request');
    // "Make this red", said while pointing at something in the workshop, is done before anybody has to think.
    if (opts.origin !== 'automation' && !opts.passed && !opts.files?.length) {
      const again = AGAIN.test(clean) && this.sessions.lastSaid((opts.sessionId ? this.sessionOrThrow(opts.sessionId) : this.currentSession()).id);
      if (again) return this.say(opts.sessionId ? this.sessionOrThrow(opts.sessionId) : this.currentSession(), clean, again);
      const says = this.shopTalk.quick(clean);
      const session = () => (opts.sessionId ? this.sessionOrThrow(opts.sessionId) : this.currentSession());
      if (says) return this.say(session(), clean, says);
      const check = CHECK_NOW.exec(clean);
      if (check && !this.checkup.state().running) {
        const full = /\b(?:full|complete|whole|everything|fully|completely|all)\b/i.test(clean);
        this.checkup.start(full ? 'full' : 'quick');
        this.toPlace('check');
        return this.say(session(), clean, full ? 'I am checking everything, whole tasks too. That takes about ten minutes. You see each result as it comes.' : 'I am checking my parts. It takes about a minute, and you see each result as it comes.');
      }
      const song = await this.active.quick(clean);
      if (song) return this.say(session(), clean, song);
      const channel = await this.channels.quick(clean, session());
      if (channel) return this.say(session(), clean, channel);
      const place = wantsPlace(clean);
      if (place && this.toPlace(place.id)) return this.say(session(), clean, SAY_PLACE[place.id] ?? `${place.label} is open.`);
      // "Pull up the weather", and "bigger", "next" or "close it" for what is up already.
      const world = await this.globe.quick(clean);
      if (world) return this.say(session(), clean, world);
      const shown = await this.cards.quick(clean, AbortSignal.timeout(9000));
      if (shown) return this.say(session(), clean, shown);
      // Any button, switch or choice in this window, by the name that is written on it.
      const pressed = opts.mine ? await this.pilot.quick(clean) : undefined;
      if (pressed) return this.say(session(), clean, pressed);
    }
    const model = await this.agentModel();
    if (model) return this.handleWithAgent(clean, model, opts);
    // No model yet: simple rules answer, and the chat is kept all the same.
    const session = opts.origin === 'automation' ? undefined : opts.sessionId ? this.sessionOrThrow(opts.sessionId) : this.currentSession();
    if (session) {
      this.sessions.append(session.id, 'user', [{ type: 'text', text: clean }]);
      if (session.messageCount === 0 && session.kind === 'chat') this.sessions.rename(session.id, clean.slice(0, 60));
    }
    const r = await this.handleByRules(clean, opts);
    if (session && this.sessions.get(session.id)) {
      const tools = r.goal.plan
        .filter((s) => s.action.type !== 'chat.reply')
        .map((s): MessagePart => ({ type: 'tool', callId: s.id, tool: s.title, args: s.action.params, status: s.status === 'done' ? 'ok' : s.status === 'denied' ? 'denied' : 'failed', message: s.error ?? s.result }));
      this.sessions.append(session.id, 'assistant', [...tools, { type: 'text', text: r.reply }], r.goalId);
      this.emitEvent({ type: 'session.updated', sessionId: session.id });
    }
    return { ...r, sessionId: session?.id };
  }

  private async handleByRules(clean: string, opts: HandleOptions): Promise<HandleResult> {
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
    this.emitEvent({ type: 'message', goalId: goal.id, text: reply, spoken: spoken(reply) });
    return { goalId: goal.id, reply, intent, goal };
  }

  // ---- Agent path: model picks typed tools, sees results, loops until done ----

  /**
   * For work in the background. Each call to it has its own time limit and moves on to the next model
   * when one goes silent, in the middle of a step too. Around that, a used up service is waited for.
   */
  private async workModel(): Promise<LanguageModel | undefined> {
    const m = await this.agentModel();
    return m && this.gate.wrap(ModelGate.chain([m, ...(await this.fallbackModels())], 120000, 300000));
  }

  private async agentModel(): Promise<LanguageModel | undefined> {
    if (this.modelOverride) return this.modelOverride;
    if (!(this.provider instanceof ConfigurableProvider)) return undefined;
    this.cachedModel ??= languageModelFor(this.provider.config);
    return this.cachedModel;
  }

  currentSession(): SessionInfo {
    const id = this.store.getSetting<string>('session.current');
    return (id && this.sessions.get(id)) || this.openSession(this.mainChat().id);
  }

  /** The one chat for everything. It is made once, and on that day the window starts in it. */
  mainChat(): SessionInfo {
    const m = this.sessions.main();
    if (m) return m;
    const made = this.sessions.create('Main chat', 'main');
    this.store.setSetting('session.current', made.id);
    return made;
  }

  newSession(title?: string): SessionInfo {
    const s = this.sessions.create(title);
    this.store.setSetting('session.current', s.id);
    return s;
  }

  openSession(id: string): SessionInfo {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`no session ${id}`);
    // What was open until now has been read, and so is this.
    const was = this.store.getSetting<string>('session.current');
    for (const x of new Set([was, id])) if (x) this.sessions.about(x, { seenAt: Date.now() });
    this.store.setSetting('session.current', s.id);
    return s;
  }

  screenMode(): ScreenMode {
    const m = this.store.getSetting<string>('freefall.mode');
    // 'guide' is what "only show me" was called before.
    return m === 'guide' || m === 'look' ? 'look' : m === 'background' ? 'background' : 'drive';
  }

  /** Jini's own pointer, so the user can see what it does. */
  pointerOn(): boolean {
    return this.store.getSetting<boolean>('screen.pointer') !== false;
  }

  setPointer(on: boolean): boolean {
    this.store.setSetting('screen.pointer', on);
    this.tellPointer({ on });
    return on;
  }

  private tellPointer(p: { on?: boolean; hide?: boolean }): void {
    if (this.freefall.getStatus().state === 'ready') void this.freefall.call('pointer', p).catch(() => undefined);
  }

  screenControlOn(): boolean {
    return this.store.getSetting<boolean>('freefall.enabled') !== false;
  }

  /** The model gets one way to use apps: app control when it runs, the older window tools when it cannot, none when switched off. */
  private offerAppTools(): void {
    if (!this.tools) return;
    this.tools.unregisterWhere((n) => n === 'look_at_app' || n === 'use_app' || n === 'switch_app' || n === 'use_browser' || n === 'take_photo' || OLD_WINDOW_TOOLS.has(n));
    if (!this.screenControlOn()) return;
    const state = this.freefall.getStatus().state;
    if (state !== 'ready' && state !== 'starting') return this.tools.registerAll(this.oldWindowTools);
    const memory = {
      tips: (app: string, title: string) => this.apps.known(app, title)?.note ?? '',
      used: (app: string, title: string, sessionId?: string) => {
        const t = this.apps.known(app, title);
        if (t) this.appUsed(t.id, sessionId);
      }
    };
    const both = appTools(this.freefall, this.broker, () => this.screenMode(), memory, { more: () => this.asksMore(), personal: (t) => this.isPersonal(t) });
    this.tools.registerAll([...both, cameraTool(this.freefall, this.broker)]);
    const open = this.tools.get('open_url');
    const pick = (n: string) => both.find((t) => t.name === n);
    if (open && pick('look_at_app') && pick('use_app'))
      this.tools.register(userBrowserTool({ ff: this.freefall, look: pick('look_at_app')!, use: pick('use_app')!, open, usual: () => this.usualBrowser, installed: () => this.browsers.installed(), asked: (actor) => this.broker.whyFor?.(actor) }));
  }

  /** Tools for browser tabs exist for the model only while the extension that carries them out is there. */
  private offerBrowserTools(connected: boolean): void {
    if (!this.tools) return;
    this.tools.unregisterWhere((n) => n.startsWith('browser_'));
    if (connected) this.tools.registerAll(this.browserTools);
  }

  async setScreenControl(enabled: boolean, mode?: ScreenMode): Promise<unknown> {
    if (mode) this.store.setSetting('freefall.mode', mode);
    this.store.setSetting('freefall.enabled', enabled);
    if (!enabled) {
      this.freefall.stop();
      return this.freefall.getStatus();
    }
    return this.freefall.start();
  }

  /** A picture out of the workshop or the globe, into the user's own documents. */
  keepPicture(name: string, base64: string): string {
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > 20_000_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('That is not a picture');
    const dir = join(this.files.documents(), 'Pictures');
    mkdirSync(dir, { recursive: true });
    const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'Picture';
    const at = join(dir, `${clean} ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.jpg`);
    writeFileSync(at, bytes);
    return at;
  }

  /** What comes up, for the card and to be said. */
  private sayReminders(now = Date.now()): string {
    const next = this.scheduler
      .list()
      .filter((a) => a.enabled)
      .map((a) => ({ name: a.name, at: nextRun(a, now) }))
      .filter((a) => Number.isFinite(a.at))
      .sort((a, b) => a.at - b.at);
    if (!next.length) return 'Nothing is coming up.';
    const when = (at: number) => new Date(at).toLocaleString('en-US', { ...(at - now < 20 * 3600_000 ? {} : { weekday: 'long' }), hour: 'numeric', minute: '2-digit' });
    return `${next.length === 1 ? 'One thing is' : `${next.length} things are`} coming up. ${next.slice(0, 3).map((a) => `${a.name}, ${when(a.at)}`).join('. ')}.`;
  }

  private sayAgents(): string {
    const open = this.jobs.open().filter((j) => j.state === 'working');
    const b = this.board();
    const busy = [...open.map((j) => `I am on "${j.goal.slice(0, 80)}"`), ...b.working.map((r) => `${r.name} is on "${r.task.split('\n')[0]!.slice(0, 80)}"`), ...b.outside.filter((o) => o.status !== 'done').map((o) => `${o.name} ${o.status === 'waiting' ? 'may need you' : 'is working'}`)];
    return busy.length ? `${busy.slice(0, 4).join('. ')}.` : 'Nobody is working on anything right now.';
  }

  /** Which Jini this is, and what the last update brought. */
  news(): News {
    return newsOf(this.store);
  }

  /** Which tool for which page, in a line. */
  private webWays(): string {
    return this.tools.get('web_open') ? "\n- Pages: read_webpage reads an article. web_open and web_use work on a site in your own browser inside Jini, which the user can watch live and take over. That is the one for looking things up, comparing, checking and filling in forms. open_url, open_search and use_browser are for the user's own browser: only when they want something opened there, or it is about a page or a sign-in they have there. Never use their browser just to find something out." : '';
  }

  /** What is connected right now, so the model never guesses (re-read every turn). */
  private runtimeContext(allow: (tool: string) => boolean = () => true): string {
    const b = this.browser.status();
    const ff = this.freefall.getStatus();
    const has = (n: string) => allow(n) && !!this.tools.get(n);
    const lines = [
      `- App control (look_at_app, use_app, use_browser): ${!this.screenControlOn() ? 'turned off by the user in Settings' : ff.state === 'ready' || ff.state === 'starting' ? { look: 'ready, but only to look', background: 'ready, without the mouse and keyboard', drive: 'ready' }[this.screenMode()] : ff.state === 'unavailable' ? `unavailable: ${ff.reason}` : 'not working right now'}`,
      ...(b.connected ? [`- The optional browser extension is connected, ${b.tabs.length} tab(s) open (browser_* tools)`] : [])
    ];
    const grouped = new Set(ABILITIES.flatMap((a) => a.tools));
    const others = this.tools.catalog().map((t) => t.name).filter((n) => allow(n) && !grouped.has(n));
    return `\n\nCurrent state (live):\n${lines.join('\n')}${this.webWays()}\n\nWhat you can do (true right now):\n${abilityPage(has)}\nAlso: ${others.join(', ')}${has('jini_screen') ? placesPage() + newsPage(newsOf(this.store)) : ''}${has('card') ? this.cards.page() : ''}${has('globe') ? this.globe.page() : ''}${has('going_on') ? this.active.words() : ''}`;
  }

  /** Re-read tools from connected MCP servers so the model can call them. */
  private mcpFailedAt = new Map<string, number>();

  private mcpToolsOf(id: string): string[] {
    const name = this.mcp.list().find((m) => m.id === id)?.name || id;
    return this.tools.names().filter((n) => n.startsWith(`mcp_${slug(name)}_`));
  }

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
    const session = opts.origin === 'automation' ? undefined : opts.sessionId ? this.sessionOrThrow(opts.sessionId) : this.currentSession();
    if (!session) return this.runTurn(text, model, opts, undefined);
    this.lastTalk = Date.now();
    // A plain yes or no belongs to the question that is on the screen, if there is one.
    const answered = this.broker.answerInWords(text);
    if (answered) return this.say(session, text, { yes: 'OK, going ahead.', no: 'OK, I left it.', 'on screen': 'For this one I need you to press the button on the card itself.', which: 'More than one question is open. Please answer on the cards.' }[answered]);
    const prev = this.queues.get(session.id) ?? Promise.resolve();
    const at = this.stops;
    const mine = prev.catch(() => undefined).then(() => (at === this.stops ? this.runTurn(text, model, opts, this.sessions.get(session.id) ?? session) : this.say(session, text, 'Stopped.')));
    this.queues.set(session.id, mine);
    try {
      return await mine;
    } finally {
      if (this.queues.get(session.id) === mine) this.queues.delete(session.id);
    }
  }

  // ---- Work in the background ----

  /** Whether closing the window should only put it away. By itself: while there is something to look after. */
  stay(): { mode: 'auto' | 'always' | 'never'; on: boolean; why?: string } {
    const mode = this.store.getSetting<'auto' | 'always' | 'never'>('app.stay') ?? 'auto';
    const n = this.scheduler.list().filter((a) => a.enabled).length;
    const why = n ? (n === 1 ? 'one thing is scheduled' : `${n} things are scheduled`) : this.globe.alerts().length || this.globe.trips().length ? 'it watches something for you' : this.jobs.open().some((j) => j.state === 'working') ? 'it is working' : undefined;
    return { mode, on: mode === 'always' || (mode === 'auto' && !!why), why };
  }

  /** What a chat is on right now, or what it waits for. */
  private chatBusy(id: string): { working?: string; needs?: string } | undefined {
    const short = (t: string) => t.split('\n')[0]!.replace(/\s+/g, ' ').slice(0, 110);
    const jobs = this.jobs.open().filter((j) => j.sessionId === id);
    const turn = this.turns.get(id);
    const asks = this.broker.waiting().find((r) => jobs.some((j) => r.actor === `job:${j.no}` || r.actor.startsWith(`job:${j.no} `)) || (turn && r.actor === 'jini'));
    if (asks) return { needs: short(asks.action.description) };
    const waits = jobs.find((j) => j.state === 'waiting');
    if (waits) return { needs: short(waits.draft ? `Should I start with "${waits.goal}"?` : waits.goal) };
    const doing = jobs.find((j) => j.state === 'working');
    if (turn || doing) return { working: short(turn?.text ?? doing!.goal) };
    return undefined;
  }

  /** A message Jini writes without asking a model. */
  private tell(sessionId: string, text: string, goalId: string = randomUUID(), news = false, steps: MessagePart[] = []): HandleResult {
    this.sessions.append(sessionId, 'assistant', [...steps, { type: 'text', text }], goalId);
    this.emitEvent({ type: 'session.updated', sessionId });
    this.emitEvent({ type: 'message', goalId, sessionId, text, spoken: spoken(text), ...(news ? { news } : {}) });
    return { goalId, reply: text, intent: { intent: 'chat', confidence: 1, entities: {}, needsClarification: false }, goal: this.newGoal(text), sessionId };
  }

  private say(session: SessionInfo, said: string, reply: string): HandleResult {
    this.sessions.append(session.id, 'user', [{ type: 'text', text: said }]);
    return this.tell(session.id, reply);
  }

  /** Bigger requests become a job with a plan. The answer is one short line, and the chat is free again. */
  private async takeOn(text: string, session: SessionInfo, model: LanguageModel, goal: Goal, signal: AbortSignal): Promise<HandleResult | undefined> {
    const drafts = this.jobs.list(session.id, 5).filter((j) => j.draft && j.state === 'waiting');
    if (drafts.length === 1) {
      const t = text.trim();
      const yes = yesOrNo(text) ?? (/^(not now|never ?mind)\b/i.test(t) ? false : goesOn(text) && !/^(thanks|thank you|thx|cool|nice|good)\b/i.test(t) ? true : undefined);
      if (yes) return this.jobs.go(drafts[0]!.id) && { ...this.tell(session.id, taken(drafts[0]!.steps), goal.id), goal, job: drafts[0]!.no };
      if (yes === false) return this.jobs.stop(drafts[0]!.id) ? { ...this.tell(session.id, 'OK, I left it.', goal.id), goal } : undefined;
    }
    const blocked = this.jobs.open().filter((j) => j.waits?.includes(NEEDS_SCREEN));
    if (blocked.length === 1 && /^\W*(yes|ok(ay)?|sure)?\W*(go ahead|go on|you can use (it|my mouse|the screen))\W*$/i.test(text)) {
      this.site.goAhead(blocked[0]!.id);
      return { ...this.tell(session.id, 'OK, I go on.', goal.id), goal, job: blocked[0]!.no };
    }
    if (!mayNeedPlan(text)) return undefined;
    const context = this.planContext(signal, session.id, text);
    const planning = makePlan(ModelGate.chain([model, ...(await this.fallbackModels())], 30000), text, context);
    const mark = { used: context.used, model: modelId(model) };
    if (this.agentMode() === 'plan') {
      const draft = await planning.catch(() => null);
      if (!draft || signal.aborted) return undefined;
      const job = this.jobs.propose(draft, text, session.id);
      this.jobs.mark(job.id, mark);
      return { ...this.tell(session.id, `${draft.goal}\n\n${draft.steps.map((s, i) => `${i + 1}. ${s.text}${s.who === 'Jini' ? '' : ` (${s.who})`}`).join('\n')}\n\nShould I start?`, goal.id), goal, job: job.no };
    }
    // Quick planners decide before anything is said. A slow one does not keep the user waiting.
    const early = await Promise.race([planning.catch(() => null), new Promise<'slow'>((r) => setTimeout(() => r('slow'), this.bg!.planMs).unref?.())]);
    if (early === null || signal.aborted) return undefined;
    const job = early === 'slow' ? this.jobs.begin(text, session.id) : this.jobs.start(early, text, session.id);
    this.jobs.mark(job.id, mark);
    if (early === 'slow') void planning.catch(() => null).then((draft) => this.jobs.give(job.id, draft));
    return { ...this.tell(session.id, taken(job.steps), goal.id), goal, job: job.no };
  }

  /** A job the model itself asked for. */
  private async beginJob(goal: string, sessionId?: string): Promise<Job> {
    const job = this.jobs.begin(goal, sessionId);
    void this.planJob(job.id, goal, sessionId);
    return job;
  }

  /** What the person wrote on the cards of jobs, by chat. It counts as much as what they say in the chat. */
  private readonly answers = new Map<string, string[]>();

  /** The person said something about one job, on its card or on the plan map. */
  tellJob(id: string, text: string): Job | undefined {
    const j = this.jobs.get(id);
    if (j?.sessionId) this.answers.set(j.sessionId, [...(this.answers.get(j.sessionId) ?? []), text].slice(-30));
    if (j?.draft) {
      const no = yesOrNo(text) === false || /^(not now|never ?mind)\b/i.test(text.trim());
      if (no) return this.jobs.stop(id) ? this.jobs.get(id) : undefined;
      return yesOrNo(text) || goesOn(text) ? this.jobs.go(id) : this.jobs.change(id, text);
    }
    if (j?.waits?.includes(NEEDS_SCREEN) && (yesOrNo(text) || goesOn(text))) {
      this.site.goAhead(id);
      return this.jobs.get(id);
    }
    return this.jobs.change(id, text);
  }

  private async planJob(id: string, request: string, sessionId?: string): Promise<void> {
    const signal = this.jobs.signal(id) ?? this.closed.signal;
    const model = await this.agentModel();
    const context = this.planContext(signal, sessionId, request);
    const draft: Draft | null = model ? await makePlan(this.gate.wrap(ModelGate.chain([model, ...(await this.fallbackModels())], 30000)), request, context).catch(() => null) : null;
    if (model) this.jobs.mark(id, { used: context.used, model: modelId(model) });
    this.jobs.give(id, draft);
  }

  private planContext(signal?: AbortSignal, sessionId?: string, request = ''): PlanContext & { used: string[] } {
    const running = this.jobs.open().filter((j) => !j.draft && (!sessionId || j.sessionId === sessionId));
    const ways = !!request && this.waysOn();
    const used = ways ? this.experience.find(request).map((t) => t.id) : [];
    return {
      used,
      notes: request ? [ways ? this.experience.hints(request) : '', this.fabric.page().text.trim()].filter(Boolean).join('\n\n') : undefined,
      workers: workersOf(this.workforce.list().filter((e) => e.status !== 'disabled').map((e) => ({ ...e, record: record(this.runs.of(e.id, 30)) })), this.coders.list().map((c) => ({ ...c, record: record(this.runs.of(`code:${c.id}`, 30)) }))),
      now: nowText(),
      running: running.length ? running.map((j) => `#${j.no} ${j.goal}`).join('\n') : undefined,
      signal
    };
  }

  private jobContext(sessionId?: string): string {
    if (!this.bg || !sessionId) return '';
    const open = this.jobs.open();
    const past = this.jobs.list(sessionId, 4).filter((j) => !['working', 'waiting'].includes(j.state) && Date.now() - j.updatedAt < 86400000);
    if (!open.length && !past.length) return '';
    return `\n\nWork in the background. You are the one doing it, and it goes on by itself while you talk:\n${describeJobs([...open, ...past])}\n- If the user asks how it is going, answer from this list.\n- If they change, answer or stop one of these, pass it on with background_job. If it is not clear which one they mean, ask.\n- Anything else they say has nothing to do with it: answer normally, and do not bring the jobs up.\n- Never do the work of a running job again yourself.`;
  }

  /** The user is typing or speaking, or has stopped. Without news it runs out by itself, so a closed window cannot keep Jini quiet. */
  setTalking(on: boolean): void {
    this.talkingUntil = on ? Date.now() + 20000 : 0;
    this.lastTalk = Date.now();
  }

  private newsSoon(sessionId?: string): void {
    if (!sessionId || this.newsTimers.has(sessionId) || this.closed.signal.aborted) return;
    const quiet = this.bg?.quietMs ?? 1500;
    const t = setTimeout(() => {
      this.newsTimers.delete(sessionId);
      if (this.closed.signal.aborted || !this.sessions.get(sessionId)) return;
      // Never into the middle of an answer or of what the user is saying.
      if (this.turns.has(sessionId) || this.queues.has(sessionId) || Date.now() < this.talkingUntil || Date.now() - this.lastTalk < quiet) return this.newsSoon(sessionId);
      const news = this.jobs.untold(sessionId);
      const idea = this.suggestions.get(sessionId);
      this.suggestions.delete(sessionId);
      if (!news.length && !idea) return;
      this.jobs.tell(news.map((j) => j.id));
      this.tell(sessionId, [news.length ? newsText(news) : '', idea].filter(Boolean).join('\n\n'), undefined, true, news.flatMap(partsOf));
      if (news.length) this.channels.news(sessionId, newsText(news), this.jobs.open().some((j) => j.sessionId === sessionId));
    }, Math.min(quiet, 700));
    t.unref?.();
    this.newsTimers.set(sessionId, t);
  }

  /** A job is over: it is tied to everything it touched, and what it teaches is kept. */
  private jobOver(job: Job): void {
    this.syncFabric();
    const id = `job:${job.id}`;
    if (!this.fabric.get(id)) return;
    if (job.sessionId && this.fabric.get(`chat:${job.sessionId}`)) this.fabric.tie(`chat:${job.sessionId}`, 'led to', id);
    this.fabric.mention(id, `${job.request} ${job.goal}`);
    for (const s of job.steps) {
      const agent = s.who === 'Jini' ? undefined : this.fabric.list('agent').find((a) => a.name === s.who);
      if (agent) this.fabric.tie(id, 'given to', agent.id);
      for (const t of s.tools) {
        const app = t.status === 'ok' ? (t.args as { app?: unknown } | undefined)?.app : undefined;
        const known = typeof app === 'string' && this.onWindows() ? this.apps.known(app) : undefined;
        if (known) this.fabric.tie(id, 'used', known.id);
      }
    }
    for (const r of this.madeBy.get(job.no) ?? []) if (this.fabric.get(r.id)) this.fabric.tie(id, r.rel, r.id);
    this.madeBy.delete(job.no);
    const how = this.experience.learnFrom(job, job.used);
    if (how) this.fabric.tie(id, 'taught', how.id);
  }

  /** Files and reminders made while a job runs, by its number. They are tied to it when it is over. */
  private readonly madeBy = new Map<number, { rel: string; id: string }[]>();
  private made(actor: string | undefined, rel: string, id: string, sessionId?: string): void {
    const no = Number(/^job:(\d+)/.exec(actor ?? '')?.[1]);
    if (no) this.madeBy.set(no, [...(this.madeBy.get(no) ?? []), { rel, id }]);
    else if (sessionId) {
      this.syncChat(sessionId);
      this.fabric.tie(`chat:${sessionId}`, rel, id);
    }
  }

  private fileMade(path: string, sessionId?: string, actor?: string): void {
    const id = `file:${path}`;
    this.fabric.put('file', id, basename(path), { words: path.replace(/[\\/._-]+/g, ' ').slice(0, 200), data: { path, at: Date.now() } });
    this.fabric.used(id);
    for (const f of this.fabric.list('file').sort((a, b) => b.usedAt - a.usedAt).slice(200)) this.fabric.drop(f.id);
    this.made(actor, 'made', id, sessionId);
  }

  /** Looks at what the user just wrote: a correction to keep, or a habit worth a routine. Never in the way of the answer. */
  private notice(said: string, history: { role: 'user' | 'assistant'; content: string }[], sessionId: string, model: LanguageModel): void {
    if (!this.learningOn()) return;
    const did = history.at(-1);
    const asked = [...history].reverse().find((m) => m.role === 'user');
    if (corrects(said) && did?.role === 'assistant' && asked)
      void preferenceIn(said, { asked: asked.content, did: did.content }, this.gate.wrap(model), this.closed.signal)
        .then((p) => {
          if (!p || this.closed.signal.aborted) return;
          for (const f of this.memory.list()) if (sameScope(f, p.when)) this.memory.forgetOne(f.id);
          this.memory.from(this.memory.remember('user', PREFERS, preferenceText(p), 'core', true, p.words).id, 'correction', sessionId);
          this.broker.audit('jini', 'memory.learn', 'automatic', 'executed', `Learned from a correction: ${preferenceText(p)}`);
        })
        .catch(() => undefined);
    const r = repeats(said, this.sessions.said().slice(1), Date.now());
    if (r) this.suggest(r, sessionId);
  }

  /** Offers a routine once for each habit. Only the user's yes makes one. */
  private suggest(r: NonNullable<ReturnType<typeof repeats>>, sessionId: string): void {
    const key = r.text.toLowerCase().replace(/\s+/g, ' ').trim();
    const done = this.store.getSetting<string[]>('learn.suggested') ?? [];
    if (done.includes(key) || this.scheduler.list().some((a) => a.name.toLowerCase().includes(key.slice(0, 40)))) return;
    this.store.setSetting('learn.suggested', [...done, key].slice(-200));
    const at = r.hour === undefined ? '' : ` ${r.day === undefined ? 'every day' : `every ${new Date(2023, 0, 1 + r.day).toLocaleDateString('en-GB', { weekday: 'long' })}`} around ${String(r.hour).padStart(2, '0')}:00`;
    this.suggestions.set(sessionId, `You have asked me for "${r.text.slice(0, 120)}" on ${r.times} different days. ${at ? `Shall I do it by myself${at}?` : 'Shall I save it as a routine, so one word starts it?'}`);
    this.newsSoon(sessionId);
  }
  private readonly suggestions = new Map<string, string>();

  /** Notices by itself when coding agents, browser profiles or sign-ins change. Apps have their own watcher. */
  private watchWorld(): void {
    const look = async () => {
      await this.coders.refreshSignIns().catch(() => undefined);
      if (this.closed.signal.aborted) return;
      const now = JSON.stringify([this.coders.list().map((c) => [c.id, c.installed, c.signedIn]), this.onWindows() ? this.browsers.profiles().map((p) => [p.browser, p.name]) : []]);
      if (now === this.worldSeen) return;
      const first = !this.worldSeen;
      this.worldSeen = now;
      this.syncFabric();
      if (!first) this.emitEvent({ type: 'world.changed' });
    };
    setTimeout(() => void look(), 1500).unref?.();
    this.worldTimer = setInterval(() => void look(), WORLD_MS);
    this.worldTimer.unref?.();
    const read = () => void this.catchUp().catch(() => undefined);
    setTimeout(read, 60000).unref?.();
    this.catchTimer = setInterval(read, CATCH_UP_MS);
    this.catchTimer.unref?.();
    if (this.onWindows()) void usualBrowser().then((b) => (this.usualBrowser = b));
    // Signing in or installing something leaves a trace on the disk. Seeing it takes a few seconds instead of minutes.
    let trace = this.coders.trace();
    this.traceTimer = setInterval(() => {
      const now = this.coders.trace();
      if (now === trace) return;
      trace = now;
      void look();
    }, 3000);
    this.traceTimer.unref?.();
  }

  /** Something that is kept changed. Memory mirrors it first, so every screen then shows the same. */
  private onChanged(topics: Topic[]): void {
    if (this.closed.signal.aborted) return;
    if (topics.some((t) => t === 'agents' || t === 'schedule' || t === 'jobs' || t === 'settings')) this.syncFabric();
    this.emitEvent({ type: 'changed', topics });
  }

  /** A job that asks for permission waits for the answer, and says so. */
  private jobAsks(actor: string): void {
    const no = /^job:(\d+)/.exec(actor)?.[1];
    const job = no && this.jobs?.open().find((j) => j.no === Number(no));
    if (job) this.jobs.hold(job.id, this.broker.waiting(`job:${no}`).length ? 'it needs your OK, on the card' : undefined);
  }

  /** Everyday things go ahead by themselves unless the user wants to be asked more. */
  asksMore(): boolean {
    // When what the user had decided cannot be read any more, asking more is the safe side.
    const more = this.store.getSetting<boolean>('approvals.more') === true;
    return more || this.broker.rulesUnreadable() || this.store.damaged.has('approvals.more');
  }

  setAsksMore(on: boolean): boolean {
    this.undo.add('setting', on ? 'Turned on asking more often' : 'Turned off asking more often', { key: 'approvals.more', before: this.asksMore() });
    this.store.setSetting('approvals.more', on);
    this.emitEvent({ type: 'approvals.style', more: on });
    return on;
  }

  /** Something private Jini knows about the user, about to be typed into a page or a chat. */
  private isPersonal(text: string): boolean {
    const low = text.toLowerCase();
    return this.memory.list().some((f) => PRIVATE_FACT.test(f.predicate) && f.object.length > 3 && low.includes(f.object.toLowerCase()));
  }

  private host(): ConstructorParameters<typeof Worksite>[0] {
    return {
      tools: () => this.tools,
      jobs: () => this.jobs,
      model: () => this.workModel(),
      roomForTurn: async (m) => Math.round((await this.contextOf(m)) * 0.5),
      context: (allow) => `${this.runtimeContext(allow)}`,
      memory: (text) => {
        const page = this.fabric.page();
        return `${page.text}${this.fabric.forMessage(text, page.ids)}`;
      },
      helper: async (name, task, job, step, signal) => {
        const profile = this.helperProfiles().find((p) => p.name === name);
        const model = await this.workModel();
        if (!model) throw new Error('no language model is set up');
        return this.runHelper(model, task, profile, 1, { signal, actor: `job:${job.no} ${name}`, origin: 'user', sessionId: job.sessionId }, { job: job.id, step: step.id });
      },
      coder: (name) => {
        const c = this.coders.list().find((x) => x.name === name);
        return c && { id: c.id, name: c.name };
      },
      code: async (id, folder, task, job, step, signal) => {
        const r = await this.coders.work({ id: id as CoderId, folder, task, about: step.text, sessionId: job.sessionId, actor: `job:${job.no}`, signal, onRun: (run) => {
          this.runsOfJobs.set(run.id, { job: job.id, step: step.id });
          if (run.view) this.jobs.watch(job.id, step.id, run.view);
        } });
        this.runsOfJobs.delete(r.id);
        return { status: r.status, result: r.result };
      },
      hooks: (sessionId) => ({
        beforeCall: (n, a) => this.preToolHook(n, a, sessionId),
        onFinish: (o) => {
          for (const v of videoIdsIn(`${o.message}\n${o.data === undefined ? '' : JSON.stringify(o.data)}`)) this.videos.add(v);
          this.postToolHook(o, sessionId);
        }
      }),
      planContext: (signal, request) => this.planContext(signal, undefined, request),
      looksOnly: (t) => planFilter()(t) && !ON_SCREEN.has(t),
      idle: async () => (this.freefall.getStatus().state === 'ready' ? (await this.freefall.call<{ seconds: number }>('idle', {}, undefined, 5000)).seconds : undefined)
    };
  }

  private sessionOrThrow(id: string): SessionInfo {
    const s = this.sessions.get(id);
    if (!s) throw new Error('that chat no longer exists');
    return s;
  }

  private async runTurn(text: string, model: LanguageModel, opts: HandleOptions, session: SessionInfo | undefined): Promise<HandleResult> {
    const fromAutomation = opts.origin === 'automation';
    const budget = await this.historyBudget(model);
    if (session) await this.makeRoom(session.id, model, budget, { always: true, signal: opts.signal });
    const history = session ? this.sessions.history(session.id, budget) : [];
    // "/command args" from an installed plugin becomes that command's prompt.
    const said = text;
    const expanded = this.plugins.expand(text);
    const files = (opts.files ?? []).slice(0, 10).map((id) => this.attached.get(id)).filter((f): f is Attached => !!f);
    text = files.length ? `${expanded.text}\n\n${this.attached.words(files)}` : expanded.text;
    const goal = this.newGoal(said);
    if (expanded.command) goal.decisions.push(`command: ${expanded.command}`);
    goal.decisions.push('mode: agent');
    this.save(goal);
    for (const id of videoIdsIn(`${said}\n${text}`)) this.videos.add(id);
    if (session) {
      this.sessions.append(session.id, 'user', [{ type: 'text', text: said }, ...files.map((f) => ({ type: 'file' as const, ...f }))], goal.id);
      if (session.messageCount === 0 && session.kind === 'chat') this.sessions.rename(session.id, said.slice(0, 60));
    }

    const parts: MessagePart[] = [];
    const steps = new Map<string, PlanStep>();
    const ac = new AbortController();
    const signal = opts.signal ? AbortSignal.any([ac.signal, opts.signal]) : ac.signal;
    const turn = { ac, goalId: goal.id, text: said, reply: '', steps: goal.plan, parts, startedAt: Date.now() };
    const sessionId = session?.id;
    if (!sessionId) this.unseen.add(ac);
    if (sessionId) {
      this.turns.set(sessionId, turn);
      this.emitEvent({ type: 'turn.started', goalId: goal.id, sessionId, text: said });
    }
    try {
      const talking = this.gate.talk();
      const free = () => {
        talking();
        this.lastTalk = Date.now();
      };
      try {
        // Live control happens right in front of the person, so it is neither planned in the background nor sent there.
        const here = !!session && this.checks.has(session.id);
        // A file is looked at in the chat itself. The planner sees words only, and long text is not a big job.
        if (this.bg && session && !here && !fromAutomation && !expanded.command && !files.length) {
          const taken = await this.takeOn(text, session, model, goal, signal);
          if (taken) return taken;
        }
        const late: { job?: ReturnType<Jobs['adopt']> } = {};
        const body = this.runTurnBody({ pictures: files.flatMap((f) => this.attached.picture(f) ?? []), text, said, model, session, history, goal, parts, steps, signal, turn, fromAutomation, late });
        if (!this.bg || !session || fromAutomation || here) return await body;
        // Work that takes long goes on by itself, and the chat is free again.
        const t = { timer: undefined as NodeJS.Timeout | undefined };
        let since = Date.now();
        const long = new Promise<'long'>((yes) => {
          t.timer = setInterval(() => {
            // Waiting for the user's OK is not work that takes long.
            if (this.broker.waiting('jini').length) since = Date.now();
            // A question is worth waiting for: the answer is all there is to it.
            if (Date.now() - since >= this.bg!.detachMs * (isQuestion(said) ? 3 : 1) && parts.some((p) => p.type === 'tool' && !QUICK.has(p.tool)) && !turn.reply.trim() && !signal.aborted) yes('long');
          }, Math.min(500, this.bg!.detachMs));
        });
        const first = await Promise.race([body, long]).finally(() => clearInterval(t.timer));
        if (first !== 'long') return first;
        late.job = this.jobs.adopt(said.replace(/\s+/g, ' ').slice(0, 120), session.id, ac, parts.flatMap((p) => (p.type === 'tool' ? [{ key: p.callId, tool: p.tool, args: p.args, status: p.status, note: p.message?.split('\n')[0]?.slice(0, 300), out: p.message?.slice(0, 3000), startedAt: p.startedAt, ms: p.ms }] : [])));
        for (const p of parts) if (p.type === 'aside') late.job.aside(p);
        // However it ends, the task ends with it.
        void body.catch((e: Error) => late.job?.end(signal.aborted ? 'stopped' : 'failed', `It went wrong: ${e.message}`));
        const r = this.tell(session.id, taken([], true), goal.id);
        return { ...r, goal, job: late.job.no };
      } finally {
        free();
        // Nothing more is coming, so the pointer does not stay on the screen.
        if (parts.some((p) => p.type === 'tool' && ON_SCREEN.has(p.tool))) this.tellPointer({ hide: true });
      }
    } finally {
      this.unseen.delete(ac);
      if (sessionId) {
        if (this.turns.get(sessionId) === turn) this.turns.delete(sessionId);
        this.emitEvent({ type: 'turn.finished', goalId: goal.id, sessionId });
      }
    }
  }

  private async runTurnBody(t: {
    pictures: { mediaType: string; data: Uint8Array }[];
    text: string;
    said: string;
    model: LanguageModel;
    session: SessionInfo | undefined;
    history: { role: 'user' | 'assistant'; content: string }[];
    goal: Goal;
    parts: MessagePart[];
    steps: Map<string, PlanStep>;
    signal: AbortSignal;
    turn: { reply: string };
    fromAutomation: boolean;
    /** Filled in when the turn has moved to the background. */
    late?: { job?: ReturnType<Jobs['adopt']> };
  }): Promise<HandleResult> {
    const { text, said, model, session, history, goal, parts, steps, signal, turn, fromAutomation, late } = t;
    /** The chat may have been deleted while Jini was working. */
    const keep = (p: MessagePart[]) => {
      if (session && this.sessions.get(session.id)) this.sessions.append(session.id, 'assistant', p, goal.id);
    };
    await this.refreshMcpTools().catch(() => undefined);

    let reply: string;
    let outcomes: ToolOutcome[] = [];
    /** Set while this turn uses the screen, so work in the background waits for it. */
    const screens: (() => void)[] = [];
    const mode = this.agentMode();
    const check = session && this.checks.get(session.id);
    const prompt = await this.plugins.runHooks('UserPromptSubmit', { prompt: text, session_id: session?.id });
    if (prompt.blocked) {
      reply = `A plugin stopped this message: ${prompt.reason}`;
      goal.status = 'blocked';
      this.save(goal);
      keep([{ type: 'text', text: reply }]);
      return { goalId: goal.id, reply, intent: { intent: 'chat', confidence: 1, entities: {}, needsClarification: false }, goal, sessionId: session?.id };
    }
    this.outputs.fit(await this.contextOf(model));
    this.syncFabric();
    const page = this.fabric.page();
    if (session) this.fabric.mention(`chat:${session.id}`, said);
    this.tools.unregisterWhere((n) => n === 'delegate');
    this.tools.register(this.delegateTool(model, 0));
    try {
      const input: AgentInput = {
        model,
        fallbacks: await this.fallbackModels(),
        registry: this.tools,
        history,
        pictures: t.pictures,
        // What memory adds for this one message goes to the model with it, and is never saved as something the user said.
        text: `${text}\n\n(Now: ${nowText()})${session ? this.shopTalk.note() : ''}${this.fabric.forMessage(text, page.ids, session?.id)}${this.takeNote(session?.id)}`,
        maxSteps: MAX_STEPS,
        secondLook: (reply: string, done: ToolOutcome[], round: number) => (round === 0 ? gaveUp(reply, said, done.length, (n) => !!this.tools.get(n) && (mode !== 'plan' || planFilter(this.tools)(n))) : undefined) ?? (check ? check(reply, done, round) : undefined),
        roomForTurn: Math.round((await this.contextOf(model)) * 0.5),
        system: `${AGENT_SYSTEM}${this.callMe() ? `\n- The user likes to be called "${this.callMe()}". Use it now and then, not in every reply.` : ''}${mannerText(this.look())}${mode === 'plan' ? PLAN_PROMPT : ''}${this.runtimeContext()}${await this.skillContext(text)}${this.helperContext()}${page.text}${this.todoContext(session?.id)}${this.jobContext(session?.id)}${this.channels.page(session?.id)}${prompt.context ? `\n\nNotes from plugins:\n${prompt.context}` : ''}`,
        allowTools: mode === 'plan' ? planFilter(this.tools) : undefined,
        onAside: (a) => {
          if (late?.job) return late.job.aside({ ...a, text: a.text.slice(0, 3000) });
          const kept = { ...a, text: a.text.slice(0, 6000) };
          const at = parts.findIndex((p) => p.type === 'aside' && p.id === a.id);
          if (at >= 0) parts[at] = kept;
          else parts.push(kept);
          // It is no longer the answer being written.
          if (a.kind === 'say') turn.reply = '';
          this.emitEvent({ type: 'aside', sessionId: session?.id, aside: kept });
        },
        onDelta: this.streamReplies
          ? (piece) => {
              turn.reply += piece;
              if (late?.job) return;
              this.emitEvent({ type: 'message.delta', goalId: goal.id, sessionId: session?.id, text: piece });
            }
          : undefined,
        ctx: { signal, actor: 'jini', origin: fromAutomation ? 'automation' : 'user', sessionId: session?.id },
        hooks: {
          beforeCall: async (name, args) => {
            const no = await this.preToolHook(name, args, session?.id);
            if (!no && this.bg && ON_SCREEN.has(name)) screens.push(await this.site.screen.enter(signal));
            return no;
          },
          onStart: (name, args, id) => {
            late?.job?.tool({ key: id, tool: name, args, status: 'running' });
            const step = this.mk(goal, goal.plan, name, name, `Tool ${name}`, (args ?? {}) as Record<string, unknown>);
            Object.assign(step, { status: 'running', callId: id ?? step.id, startedAt: Date.now() });
            steps.set(id ?? step.id, step);
            parts.push({ type: 'tool', callId: id ?? step.id, tool: name, args, status: 'running', startedAt: step.startedAt });
            goal.activeWorkers = [...goal.activeWorkers, name];
            if (!late?.job) this.emitEvent({ type: 'step.started', goalId: goal.id, sessionId: session?.id, step: { ...step } });
            this.save(goal);
          },
          onFinish: (o, id) => {
            if (ON_SCREEN.has(o.tool)) screens.shift()?.();
            late?.job?.tool({ key: id, tool: o.tool, status: o.status, note: o.message.split('\n')[0]!.slice(0, 300), out: o.message.slice(0, 3000) });
            outcomes.push(o);
            for (const v of videoIdsIn(`${o.message}\n${o.data === undefined ? '' : JSON.stringify(o.data)}`)) this.videos.add(v);
            const key = id ?? [...steps.keys()].at(-1) ?? '';
            const step = steps.get(key);
            const part = parts.find((p): p is Extract<MessagePart, { type: 'tool' }> => p.type === 'tool' && p.callId === key);
            const ms = step?.startedAt ? Date.now() - step.startedAt : undefined;
            if (part) Object.assign(part, { status: o.status, message: o.message, ms, ...(o.status === 'ok' && o.data !== undefined ? { data: (typeof o.data === 'string' ? o.data : JSON.stringify(o.data)).slice(0, 2500) } : {}) });
            if (!step) return;
            step.ms = ms;
            step.outcome = o.status;
            step.status = o.status === 'ok' ? 'done' : o.status === 'denied' ? 'denied' : 'failed';
            if (o.status === 'ok') {
              step.result = o.message;
              goal.completed.push(step.title);
            } else step.error = `${o.status.replace('_', ' ')}: ${o.message.split('\n')[0]}`;
            goal.activeWorkers = goal.activeWorkers.filter((w) => w !== step.title);
            // The window gets all of it, the goal keeps the first line.
            if (!late?.job) this.emitEvent({ type: 'step.finished', goalId: goal.id, sessionId: session?.id, step: { ...step, result: o.message } });
            this.save(goal);
            this.postToolHook(o, session?.id);
          }
        }
      };
      const provider = this.provider instanceof ConfigurableProvider ? this.provider.config : undefined;
      const useCline = this.store.getSetting<string>('agent.engine') === 'cline' && provider && !this.modelOverride;
      // Loaded only when switched on; Cline's provider kit is large.
      const go = async (x: AgentInput) => (useCline ? (await import('./cline-engine.js')).runClineAgent(x, provider) : runAgent(x));
      const r = await go(input).catch(async (e: unknown) => {
        // Nothing has happened yet and it was simply too much to read: fold harder and ask once more.
        if (!tooLong(e) || outcomes.length || turn.reply || signal.aborted) throw e;
        const less = Math.round((await this.historyBudget(model)) / 3);
        if (session) await this.makeRoom(session.id, model, less, { always: true, signal, at: 0.5 });
        return go({ ...input, history: session ? this.sessions.history(session.id, less).slice(0, -1) : [] });
      });
      goal.decisions.push(`engine: ${useCline ? 'cline' : 'jini'}${r.model ? ` (${r.model})` : ''}`);
      outcomes = r.outcomes;
      const silent = !r.text && !r.outcomes.length && !r.hitStepLimit;
      if (silent) throw new EmptyReply();
      reply = r.text ? guardClaims(r.text, r.outcomes, said) : fallbackReply(r.outcomes, r.hitStepLimit);
      if (r.text && r.hitStepLimit) reply += '\n\nI stopped after too many steps without finishing. Say "continue" to keep going.';
      const bad = outcomes.filter((o) => o.status !== 'ok');
      goal.status = signal.aborted ? 'cancelled' : outcomes.length && bad.length === outcomes.length ? 'failed' : 'completed';
    } catch (err) {
      for (const leave of screens.splice(0)) leave();
      this.gate.refused(err);
      const msg = (err as Error).message || String(err);
      goal.status = signal.aborted ? 'cancelled' : 'failed';
      goal.decisions.push(`language model error: ${msg}`);
      // Whatever already ran stays in the answer, so a retry is not made blind.
      const did = outcomes.length ? `${fallbackReply(outcomes, false)}\n\n` : '';
      const partial = turn.reply.trim() ? `${turn.reply.trim()}\n\n` : '';
      reply = signal.aborted ? `${partial}${outcomes.length ? did : ''}Stopped.` : err instanceof EmptyReply ? 'The language model sent back an empty reply. Try again, or pick another model in Settings.' : `${partial}${did}${did ? 'Then I lost the language model. ' : ''}${whyNot(err, this.setup.services().find((x) => x.now)?.id === 'free' ? 'The free service' : (this.setup.services().find((x) => x.now)?.name ?? 'The language model'))}${did ? ' What is listed above did happen.' : ''}`;
      this.broker.audit('jini', 'llm.request', 'automatic', 'failed', msg.slice(0, 300));
    }
    for (const p of parts) if (p.type === 'tool' && p.status === 'running') p.status = 'failed';
    goal.activeWorkers = [];
    goal.decisions.push(`tools: ${outcomes.map((o) => `${o.tool}=${o.status}`).join(', ') || 'none'}`);
    this.save(goal);
    parts.push({ type: 'text', text: reply });
    if (late?.job) late.job.end(signal.aborted ? 'stopped' : goal.status === 'failed' ? 'failed' : 'done', reply);
    else {
      keep(parts);
      if (session) this.emitEvent({ type: 'session.updated', sessionId: session.id });
      this.emitEvent({ type: 'message', goalId: goal.id, sessionId: session?.id, text: reply, spoken: spoken(reply) });
    }
    if (session && !signal.aborted) {
      if (!fromAutomation) this.learnNow(said, session.id);
      this.learnLater(session.id, model);
      if (!fromAutomation) this.notice(said, history, session.id, model);
    }
    // Fold older turns into a summary once the chat gets long, after the reply is out.
    if (session && !signal.aborted) void this.historyBudget(model).then((budget) => this.makeRoom(session.id, model, budget, { at: 0.7 })).catch(() => undefined);
    return { goalId: goal.id, reply, intent: { intent: 'chat', confidence: 1, entities: {}, needsClarification: false }, goal, sessionId: session?.id };
  }

  /** What the model can read, from its provider's own list where it says so. */
  async contextOf(model: LanguageModel): Promise<number> {
    const id = typeof model === 'string' ? model : model.modelId;
    const c = this.provider instanceof ConfigurableProvider && !this.modelOverride ? this.provider.config : undefined;
    if (c && c.model === id && !contextSizes.has(id)) {
      const kept = this.store.getSetting<Record<string, number>>('model.context') ?? {};
      if (kept[id]) contextSizes.set(id, kept[id]!);
      else {
        // Asked once. Zero means the provider does not say.
        contextSizes.set(id, 0);
        void listModels({ kind: c.kind, baseUrl: c.baseUrl, apiKey: c.apiKey })
          .then(() => contextSizes.get(id) && this.store.setSetting('model.context', { ...kept, [id]: contextSizes.get(id) }))
          .catch(() => undefined);
      }
    }
    return contextSize(id, contextSizes.get(id));
  }

  private async historyBudget(model: LanguageModel): Promise<number> {
    return historyBudget(await this.contextOf(model));
  }

  /** Fold older messages into a summary before the chat outgrows the model, and tell the window when it happened. */
  private async makeRoom(id: string, model: LanguageModel, budget: number, o: { at?: number; always?: boolean; signal?: AbortSignal } = {}): Promise<boolean> {
    const did = await this.compactor.room(id, { ...o, budget, models: [model, ...(await this.fallbackModels())] });
    if (did) this.emitEvent({ type: 'session.updated', sessionId: id });
    return did;
  }

  private async preToolHook(name: string, args: unknown, sessionId?: string): Promise<ToolOutcome | undefined> {
    if (!this.plugins.hasHooks('PreToolUse')) return undefined;
    const h = await this.plugins.runHooks('PreToolUse', { tool_name: name, tool_input: args, session_id: sessionId }, name);
    return h.blocked ? { tool: name, status: 'denied', message: `Blocked by a plugin hook: ${h.reason}` } : undefined;
  }

  private postToolHook(o: ToolOutcome, sessionId?: string): void {
    if (!this.plugins.hasHooks('PostToolUse')) return;
    void this.plugins.runHooks('PostToolUse', { tool_name: o.tool, tool_response: { status: o.status, message: o.message }, session_id: sessionId }, o.tool).catch(() => undefined);
  }

  look(): Look {
    return mix(this.store.getSetting('look'), {});
  }

  /** `said`: asked for in words, so it can be put back in words too. Moving a slider needs no undo of its own. */
  setLook(patch: unknown, said = false): Look {
    const before = this.look();
    const next = mix(before, patch);
    if (JSON.stringify(next) === JSON.stringify(before)) return next;
    if (said) this.undo.add('setting', 'Changed how Jini looks', { key: 'look', before });
    this.store.setSetting('look', next);
    this.emitEvent({ type: 'look.changed', look: next });
    return next;
  }

  /** Who is working on what right now, whoever gave the work. */
  board(): { working: Run[]; outside: Outside[]; recent: Run[]; open: { id: string; folder: string }[] } {
    const show = this.store.getSetting<boolean>('agents.outside') !== false;
    const home = this.env.USERPROFILE ?? this.env.HOME ?? homedir();
    const flat = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase();
    // What Jini itself handed over is on the list already.
    const mine = (o: Outside) => this.coders.folders(o.who.slice(5)).some((f) => flat(f) === flat(o.folder));
    return { working: this.runs.running(), outside: show ? outside(home, this.env).filter((o) => !mine(o)) : [], recent: this.runs.recent(12), open: this.coders.open() };
  }

  /** Work given on the Agents page. Answers once the agent has begun; how it ends is told by its run. */
  async giveWork(who: string, task: string, folder?: string, again = false): Promise<Run> {
    const t = task.trim();
    if (!t) throw new Error('Say what should be done');
    if (who.startsWith('code:')) {
      const id = this.coders.find(who.slice(5));
      if (!id) throw new Error('I do not know that agent');
      if (!folder?.trim()) throw new Error('Say which folder it should work in');
      return new Promise<Run>((yes, no) => {
        this.coders
          .work({ id, task: t, folder: folder.trim(), again, actor: 'user', onRun: (r) => (this.runs.byHand(r.id), yes(r)) })
          .catch(no);
      });
    }
    const e = this.workforce.get(who);
    const profile = this.helperProfiles().find((p) => p.id === who);
    if (!e || !profile) throw new Error('That agent is switched off or gone');
    const model = await this.workModel();
    if (!model) throw new Error('Choose a language model in Settings first');
    const before = new Set(this.runs.running().map((r) => r.id));
    const done = this.runHelper(model, t, profile, 1, { signal: this.closed.signal, actor: `helper:${e.name}`, origin: 'user' });
    const run = this.runs.running().find((r) => r.who === who && !before.has(r.id));
    if (!run) throw await done.then(() => new Error('It did not start'), (x: Error) => x);
    this.runs.byHand(run.id);
    // How it failed is in its run.
    done.catch(() => undefined);
    return run;
  }

  /** Stops one piece of work, whoever does it. */
  stopRun(id: string): boolean {
    if (this.coders.stop(id)) return true;
    const stop = this.helperStops.get(id);
    stop?.abort(new CancelledError('stopped by you'));
    return !!stop;
  }
  private readonly helperStops = new Map<string, AbortController>();

  addCoder(name: string, line: string): OwnCoder {
    const clean = name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40);
    if (!clean) throw new Error('Give it a name');
    const all = this.store.getSetting<OwnCoder[]>('coders.own') ?? [];
    if (all.length >= 20) throw new Error('Twenty agents of your own is the most');
    if (this.coders.list().some((c) => c.name.toLowerCase() === clean.toLowerCase())) throw new Error(`There is already an agent called ${clean}`);
    const c: OwnCoder = { id: `own-${randomUUID().slice(0, 8)}`, name: clean, ...commandLine(line) };
    this.store.setSetting('coders.own', [...all, c]);
    if (!this.coders.path(c.id)) {
      this.store.setSetting('coders.own', all);
      throw new Error(`There is no program "${c.command}" on this PC. Give its full path, or check that it starts in a terminal`);
    }
    return c;
  }

  removeCoder(id: string): boolean {
    const all = this.store.getSetting<OwnCoder[]>('coders.own') ?? [];
    this.store.setSetting('coders.own', all.filter((c) => c.id !== id));
    this.runs.removeOf(`code:${id}`);
    return all.some((c) => c.id === id);
  }

  /** Whoever may be able to see, best first. */
  async lookers(): Promise<LanguageModel[]> {
    const model = await this.agentModel();
    return model ? [model, ...(await this.fallbackModels())] : [];
  }

  /** A picture by its path. One the user attached to a chat may be looked at without asking. */
  private pictureAt(path: string): { path: string; own: boolean } | { problem: string } {
    const real = resolve(path);
    if (real.startsWith(this.attached.dir + sep)) return { path: real, own: true };
    return this.files.where(path);
  }

  /** What Jini calls the user. Empty means it does not use a name. */
  callMe(): string {
    return this.store.getSetting<string>('profile.callMe') ?? '';
  }

  setCallMe(name: string): string {
    const clean = name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40);
    this.store.setSetting('profile.callMe', clean);
    return clean;
  }

  async openLink(url: string): Promise<{ ok: true }> {
    if (!/^https?:\/\//i.test(url)) throw new Error('only http(s) links can be opened');
    await this.launcher(new URL(url).toString(), 'url');
    return { ok: true };
  }

  agentMode(): AgentMode {
    return this.store.getSetting<AgentMode>('agent.mode') === 'plan' ? 'plan' : 'act';
  }

  todos(sessionId: string): Todo[] {
    return this.store.getSetting<Todo[]>(`todos.${sessionId}`) ?? [];
  }

  private saveTodos(sessionId: string, todos: Todo[]): void {
    this.store.setSetting(`todos.${sessionId}`, todos);
    this.emitEvent({ type: 'todos.updated', sessionId, todos });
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
    const own = this.workforce
      .list()
      .filter((e) => e.status !== 'disabled')
      .map((e): HelperProfile => {
        const past = this.runs.of(e.id, 3).filter((r) => r.status === 'done');
        return {
          id: e.id,
          name: e.name,
          description: e.role,
          state: e.status === 'busy' ? 'working now' : 'free',
          prompt: `Your name is ${e.name}. Your job: ${e.role}.${e.instructions ? `\n${e.instructions}` : ''}${past.length ? `\n\nWhat you did before, newest first:\n${past.map((r) => `- ${r.task.slice(0, 200)}: ${r.result.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}` : ''}`
        };
      });
    return [...own, ...this.plugins.agents().map((a) => ({ name: a.name, description: a.description, prompt: a.prompt, tools: a.tools }))];
  }

  private lastWork(agentId: string): string | undefined {
    const r = this.runs.of(agentId, 1)[0];
    return r && `${r.task.replace(/\s+/g, ' ').slice(0, 100)} (${r.status}${r.result ? `: ${r.result.replace(/\s+/g, ' ').slice(0, 160)}` : ''})`;
  }

  private helperContext(): string {
    const all = this.helperProfiles();
    const own = all.filter((x) => x.id);
    const rest = all.filter((x) => !x.id);
    const mine = own.length ? `\n\nThe user's own agents. Give one work with delegate when it fits its job:\n${own.slice(0, 20).map((x) => `- ${x.name}: ${x.description.slice(0, 160)} (${x.state})`).join('\n')}` : '';
    const code = this.coders.list().filter((c) => c.installed);
    const coding = code.length ? `\n\nCoding agents on this PC, for code_task: ${code.map((c) => `${c.name}${c.signedIn === false ? ' (not signed in)' : ''}`).join(', ')}. Hand real coding work to them.` : '';
    return `${mine}${coding}${rest.length ? `\n\nHelpers from plugins, also for delegate:\n${shortList(rest.map((x) => ({ name: x.name, about: x.description })), 1800)}` : ''}`;
  }

  private delegateTool(model: LanguageModel, depth: number): ToolDef {
    return helperTool({
      profiles: () => this.helperProfiles(),
      depth,
      run: ({ task, profile, depth: d, ctx }) => this.runHelper(model, task, profile, d, ctx)
    });
  }

  /** Lets one of the user's agents, or a plain helper, do a piece of work. */
  private async runHelper(model: LanguageModel, task: string, profile: HelperProfile | undefined, d: number, ctx: ToolCtx, of?: { job: string; step: string }): Promise<{ text: string; ok: number; failed: number }> {
        const allowed = profile?.tools?.length ? new Set(profile.tools) : undefined;
        const log = this.runs.start(profile?.id ?? 'helper', profile?.name ?? 'Helper', task, ctx.sessionId);
        if (of) this.runsOfJobs.set(log.id, of);
        // It can be stopped by itself, without the chat or job it belongs to.
        const own = new AbortController();
        this.helperStops.set(log.id, own);
        ctx = { ...ctx, signal: AbortSignal.any([ctx.signal, own.signal]) };
        const work = async (signal: AbortSignal) => {
          const sub = await runAgent({
          model,
          ...(of ? { stallMs: 86400000 } : { fallbacks: await this.fallbackModels() }),
          registry: this.tools,
          history: [],
          text: task,
          system: `${AGENT_SYSTEM}\n\nYou are a helper working on one sub-job for Jini. Do the job, then reply with the result only.${profile ? `\n\n${profile.prompt}` : ''}${this.runtimeContext((n) => n !== 'delegate' && n !== 'background_job')}${this.fabric.page().text}`,
          maxSteps: 40,
          allowTools: (n) => n !== 'delegate' && n !== 'background_job' && (!allowed || allowed.has(n)) && (this.agentMode() !== 'plan' || planFilter(this.tools)(n)),
          ctx: { signal, actor: of ? ctx.actor : `helper:${profile?.name ?? 'general'}:${d}`, origin: ctx.origin, sessionId: ctx.sessionId },
          // Helpers answer to the same plugin hooks as Jini itself.
          hooks: {
            beforeCall: (n, a) => this.preToolHook(n, a, ctx.sessionId),
            onStart: (n, a, id) => this.runs.step(log.id, id ?? n, { what: n, tool: n, args: a, status: 'running' }),
            onFinish: (o, id) => {
              for (const v of videoIdsIn(o.message)) this.videos.add(v);
              this.runs.step(log.id, id ?? o.tool, { what: o.tool, tool: o.tool, status: o.status, note: o.message.split('\n')[0]!.slice(0, 300), out: o.message.slice(0, 3000) });
              this.postToolHook(o, ctx.sessionId);
            }
          }
          });
          const tried = sub.outcomes.length;
          const worked = sub.outcomes.filter((o) => o.status === 'ok').length;
          const text = sub.text || fallbackReply(sub.outcomes, sub.hitStepLimit);
          if (!sub.text && tried && !worked) throw new Error(text);
          return { text, ok: worked, failed: tried - worked };
        };
        try {
          // The user's own agents go through the work queue, so what they show as busy, done and failed is true.
          let done: { text: string; ok: number; failed: number };
          if (profile?.id) {
            const h = this.workforce.assign(profile.id, { title: task.slice(0, 80), run: (c) => work(c.signal) });
            const stop = () => h.cancel();
            ctx.signal.addEventListener('abort', stop, { once: true });
            try {
              done = await h.promise;
            } finally {
              ctx.signal.removeEventListener('abort', stop);
            }
          } else done = await work(ctx.signal);
          this.runs.end(log.id, 'done', done.text);
          this.workDone(log);
          return done;
        } catch (e) {
          this.runs.end(log.id, ctx.signal.aborted || e instanceof CancelledError ? 'stopped' : 'failed', (e as Error).message);
          throw e;
        } finally {
          this.runsOfJobs.delete(log.id);
          this.helperStops.delete(log.id);
        }
  }

  /** An agent's work joins the rest of memory: which chat it was for, and what came out. */
  private workDone(r: Run): void {
    if (!this.workforce.get(r.who)) return;
    this.syncFabric();
    if (r.sessionId) this.fabric.tie(`chat:${r.sessionId}`, 'gave work to', `agent:${r.who}`);
  }

  /** What can be put back, and how. */
  private keepUndo(): void {
    const u = this.undo;
    u.via = (id) => this.putBack(id);
    u.onChange = () => this.emitEvent({ type: 'undo.changed' });
    this.broker.whyFor = (actor) => {
      const no = Number(/^job:(\d+)/.exec(actor)?.[1]);
      if (no) return this.jobs?.list(undefined, 60).find((j) => j.no === no)?.request;
      // An answer that took long goes on as a job but keeps its name. With more than one at work, guessing would be wrong.
      const asked = [...[...this.turns.values()].map((t) => t.text), ...(this.jobs?.open() ?? []).filter((j) => j.loose).map((j) => j.request)];
      return /^(jini|helper:)/.test(actor) && asked.length === 1 ? asked[0] : undefined;
    };
    u.can('file', undoFile);
    u.can('setting', (d) => {
      this.store.setSetting(String(d.key), d.before);
      return 'The setting is back as it was.';
    });
    u.can('memory', (d) => {
      const { added, gone } = d as { added: string[]; gone: string[] };
      const n = added.filter((id) => this.memory.forgetOne(id)).length + gone.filter((id) => this.memory.restore(id)).length;
      if (!n) throw new Error('Those memories are not there any more');
      return 'The memory is back as it was.';
    });
    u.can('schedule', (d) => {
      const a = d.automation as Automation;
      if (d.added) {
        if (!this.scheduler.cancel(a.id)) throw new Error('It is not there any more');
        return `Took "${a.name}" away again.`;
      }
      if (a.schedule.kind === 'once' && a.schedule.at <= Date.now()) throw new Error('Its time has already passed');
      this.scheduler.create({ name: a.name, schedule: a.schedule, action: a.action });
      return `"${a.name}" is back.`;
    });
    u.can('agent', (d) => {
      const e = d.agent as Employee;
      if (d.added) {
        if (!this.workforce.remove(e.id)) throw new Error('That agent is not there any more');
        this.emitEvent({ type: 'employee.removed', id: e.id });
        return `Removed ${e.name} again.`;
      }
      this.store.saveEmployee({ ...e, status: 'idle' });
      this.emitEvent({ type: 'employee.created', employee: e });
      return `${e.name} is back.`;
    });
    // One thing the user did can touch several facts at once, like a new home replacing the old one.
    let batch: { added: string[]; gone: string[]; what: string[] } | undefined;
    this.memory.onEdit = (f, gone) => {
      if (!batch) {
        batch = { added: [], gone: [], what: [] };
        queueMicrotask(() => {
          if (this.closed.signal.aborted) return;
          const b = batch!;
          batch = undefined;
          if (this.undoing) return;
          u.add('memory', `${b.added.length ? 'Remembered' : 'Forgot'}: ${b.what.slice(0, 3).map((w) => w.replace(/^(user|me|i) /i, 'You: ')).join('; ')}${b.what.length > 3 ? ` and ${b.what.length - 3} more` : ''}`, { added: b.added, gone: b.gone });
        });
      }
      (gone ? batch.gone : batch.added).push(f.id);
      if (!gone || !batch.added.length) batch.what.push(`${f.subject} ${f.predicate} ${f.object}`);
    };
    this.scheduler.onRemoved = (automation) => !this.undoing && u.add('schedule', `Removed "${automation.name}"`, { automation });
  }
  private undoing = false;
  /** Turns with no chat (automations), so Stop reaches them too. */
  private readonly unseen = new Set<AbortController>();
  private stops = 0;

  putBack(id?: number): string {
    this.undoing = true;
    try {
      const said = this.undo.run(id);
      this.syncFabric();
      return said;
    } finally {
      // The memory reports its changes a moment later.
      setTimeout(() => (this.undoing = false), 0);
    }
  }

  /** Everything learned, gone at once. A week long it can still be brought back. */
  forgetAll(): number {
    const all = this.memory.list();
    for (const f of all) this.memory.forgetOne(f.id);
    for (const h of this.fabric.list('howto')) this.fabric.drop(h.id);
    this.store.deleteSetting('learn.suggested');
    return all.length;
  }

  /** Stopped with a button. The chat says so, or its last words would stay that it is being worked on. */
  stopJobs(ids: string[]): number {
    const stopped = ids.filter((id) => this.jobs.stop(id)).map((id) => this.jobs.get(id)!);
    for (const chat of new Set(stopped.map((j) => j.sessionId))) if (chat && this.sessions.get(chat)) this.tell(chat, newsText(stopped.filter((j) => j.sessionId === chat)), undefined, true);
    return stopped.length;
  }

  /** The big red button: every answer, job, agent and screen step ends now. Reminders stay. */
  stopEverything(): { turns: number; jobs: number } {
    const turns = this.turns.size;
    this.stops++;
    this.cancelTurn();
    const jobs = this.stopJobs(this.jobs.open().map((j) => j.id));
    this.coders.stopAll();
    this.terminal.stopAll();
    this.workforce.queue.cancelAll();
    this.own.close();
    this.freefall.letGo();
    this.broker.refuseAll('you stopped everything');
    this.broker.audit('user', 'stop.everything', 'automatic', 'executed', `Stopped ${turns} answers and ${jobs} jobs`);
    return { turns, jobs };
  }

  updateAgent(id: string, patch: { name?: string; role?: string; instructions?: string; status?: 'idle' | 'disabled' }): Employee {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<Employee>;
    if (clean.name !== undefined && !clean.name.trim()) throw new Error('an agent needs a name');
    const e = this.workforce.update(id, clean);
    this.emitEvent({ type: 'employee.created', employee: e });
    return e;
  }

  removeAgent(id: string): boolean {
    const agent = this.workforce.get(id);
    const ok = this.workforce.remove(id);
    if (ok) {
      this.undo.add('agent', `Removed the agent ${agent!.name}`, { agent });
      this.runs.removeOf(id);
      this.fabric.drop(`agent:${id}`);
      this.emitEvent({ type: 'employee.removed', id });
    }
    return ok;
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
        if (!sched) return { steps, question: 'When should this run? For example: every morning at 8, every Friday at 5, tomorrow at 9, or in 20 minutes.' };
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
    return `\n\nSkills you can load with the skill tool when a task matches:\n${shortList(list.map((k) => ({ name: k.name, about: k.description })), 3000)}`;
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
    this.emitEvent({ type: 'plugins.changed' });
  }

  /** Keys a plugin asked for. Its server is started again with them. */
  async setPluginValues(plugin: string, values: Record<string, string>): Promise<void> {
    const all = this.store.getSetting<Record<string, Record<string, string>>>('plugins.values') ?? {};
    const mine = { ...(all[plugin] ?? {}) };
    for (const [k, v] of Object.entries(values)) {
      if (v.trim()) mine[k] = v.trim();
      else delete mine[k];
    }
    this.store.setSetting('plugins.values', { ...all, [plugin]: mine });
    for (const m of this.plugins.list().find((p) => p.name === plugin)?.mcp ?? []) await this.mcp.remove(m.id);
    this.reloadPlugins();
  }

  addMcpServer(cfg: McpServerConfig): void {
    // Added first: if the name is taken this throws, and the saved server is left alone.
    this.mcp.add({ ...cfg, authorized: ['jini'] });
    const list = (this.store.getSetting<McpServerConfig[]>('mcp.user') ?? []).filter((c) => c.id !== cfg.id);
    this.store.setSetting('mcp.user', [...list, cfg]);
  }

  async removeMcpServer(id: string): Promise<boolean> {
    this.store.setSetting('mcp.user', (this.store.getSetting<McpServerConfig[]>('mcp.user') ?? []).filter((c) => c.id !== id));
    this.mcp.passes?.set(id, undefined);
    return this.mcp.remove(id);
  }

  private async execute(step: PlanStep, data: RunData, text: string, goal: Goal, signal: AbortSignal): Promise<string> {
    const p = step.action.params;
    switch (step.action.type) {
      case 'web.search': {
        const q = String(p.query);
        data.search = (await this.search.search(q, 8, signal)).results;
        if (!data.search.length) throw new Error('search returned no results');
        return data.search.map((r, i) => `${i + 1}. ${r.title} - ${r.url}`).join('\n');
      }
      case 'research.gather': {
        const pages: { url: string; text: string }[] = [];
        for (const r of (data.search ?? []).slice(0, 3)) {
          try {
            pages.push({ url: r.url, text: (await this.search.read(r.url, false, signal)).text.slice(0, 3000) });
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
        if (this.onWindows()) {
          const hit = await this.apps.find(String(p.app));
          if ('close' in hit && hit.close.length) throw new Error(`it is not clear which app "${String(p.app)}" is. On this PC there is: ${hit.close.map((a) => a.name).join(', ')}`);
          const launch = 'app' in hit && typeof hit.app.data.launch === 'string' ? hit.app.data.launch : undefined;
          const r = await this.desktop.run(launch ? { cmd: 'launch', path: launch } : { cmd: 'launch', name: String(p.app) }, 'jini');
          if (r.ok) return `Opened ${String(p.app)}.`;
          if (r.error.code === 'NOT_FOUND') throw new Error(`there is no app called ${String(p.app)} on this PC`);
        }
        await this.launcher(String(p.app), 'app');
        return `Opened ${String(p.app)}.`;
      }
      case 'browse.open': {
        if (this.browser.status().connected) {
          await this.browser.run({ action: 'navigate', url: String(p.url), show: true });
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
        const emp: Employee = this.workforce.create({ name: String(p.name), role: String(p.role), instructions: '', skills: (p.skills as string[]) ?? [] });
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
        return `Scheduled "${a.name}" ${describeSchedule(a.schedule)}.`;
      }
      case 'skill.match':
        return `Skill "${String(p.name)}" is already available.`;
      case 'mcp.install': {
        const id = `mcp-${randomUUID().slice(0, 8)}`;
        const cfg: McpServerConfig = p.transport === 'http' ? { id, transport: 'http', url: String(p.url) } : { id, transport: 'stdio', command: String(p.command), args: (p.args as string[]) ?? [] };
        this.addMcpServer(cfg);
        const h = await this.mcp.health(id);
        if (!h.connected) {
          await this.removeMcpServer(id);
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

  private async fireAutomation(a: Automation, late?: number): Promise<string> {
    const from = late ? ` (from ${new Date(late).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}, your PC was off or asleep)` : '';
    if (a.action.type === 'notify') {
      const text = `${a.action.message}${from}`;
      this.emitEvent({ type: 'reminder', id: a.id, text });
      this.emitEvent({ type: 'message', goalId: a.id, text });
      return a.action.message;
    }
    const last = a.onlyNews ? a.history.filter((h) => h.ok && !NOTHING.test(h.result)).at(-1)?.result : undefined;
    const ask = `${a.action.text}\n\n(This runs by itself, ${describeSchedule(a.schedule)}, set by the user. Nobody is there to answer, so do not ask anything back.${late ? ` It is late${from}.` : ''}${a.onlyNews ? ` The user only wants to hear about it when something is different. ${last ? `The last thing they heard: "${last.slice(0, 700)}". ` : ''}If nothing that matters has changed, answer with exactly: Nothing new.` : ''})`;
    // A briefing has its facts even on a day without a language model.
    const brief = /\bbrief(?:ing| me)\b/i.test(a.action.text);
    const r = await this.handle(ask, { origin: 'automation' }).catch((e: Error) => (brief ? { reply: '', goal: { status: 'failed' } } : Promise.reject(e)));
    let say = r.reply;
    if (r.goal.status === 'failed' || r.goal.status === 'blocked') {
      if (!brief) throw new Error(say.slice(0, 600) || 'It did not work');
      say = (await this.globe.briefing()).replace(/^Weather: unknown.*$/m, '').trim();
    }
    if (a.onlyNews && NOTHING.test(say)) return 'Nothing new';
    const to = (a.sessionId && this.sessions.get(a.sessionId)?.id) || this.mainChat().id;
    this.tell(to, `${late ? `This was for ${new Date(late).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. ` : ''}${say}`, undefined, true);
    return say;
  }
}
