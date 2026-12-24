import { spawn } from 'node:child_process';
import { generateText, type LanguageModel } from 'ai';
import { z } from 'zod/v4';
import { FIRST, type CoderId, type Coders } from './coders.js';
import { languageModelFor, listModels, type ProviderConfig, type ProviderKind } from './llm.js';
import { KNOWN } from './connect.js';
import type { McpManager } from './mcp.js';
import type { OwnBrowser } from './own-browser.js';
import type { PermissionBroker } from './permissions.js';
import type { PluginManager } from './plugins.js';
import { deniedBy, defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/** Getting Jini ready without the person having to know how. They choose, sign in and approve. */

export type ServiceId = 'free' | 'openai' | 'anthropic' | 'google' | 'openrouter' | 'kilo' | 'local';

export interface Service {
  id: ServiceId;
  name: string;
  about: string;
  kind: ProviderKind;
  baseUrl: string;
  /** Where the person gets a key. */
  keyUrl?: string;
  /** Best first. The first pattern that fits something in the service's own list wins, newest version first. */
  prefer: RegExp[];
}

const KILO = 'https://ai-gateway.kilo.ai/api/v1';
/** Kilo's gateway takes these without an account, counted per internet address. */
const FREE_MODELS = ['nvidia/nemotron-3-ultra-550b-a55b:free', 'kilo-auto/free'];
export const FREE_TERMS = 'https://kilo.ai/terms';

export const SERVICES: Service[] = [
  { id: 'openai', name: 'OpenAI', about: 'GPT models', kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', prefer: [/^gpt-[\d.]+$/, /^gpt-[\d.]+-mini$/, /^gpt-4o$/] },
  { id: 'anthropic', name: 'Anthropic', about: 'Claude models', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://platform.claude.com/settings/keys', prefer: [/^claude-sonnet-[\d-]+$/, /^claude-.*sonnet/, /^claude-haiku/, /^claude/] },
  { id: 'google', name: 'Google', about: 'Gemini models', kind: 'openai-compatible', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', prefer: [/gemini-[\d.]+-flash$/, /gemini-[\d.]+-pro$/, /gemini/] },
  { id: 'openrouter', name: 'OpenRouter', about: 'Many models with one key', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/settings/keys', prefer: [/^anthropic\/claude-sonnet-[\d.]+$/, /^openai\/gpt-[\d.]+$/, /^google\/gemini-[\d.]+-flash$/, /:free$/] },
  { id: 'kilo', name: 'Kilo', about: 'Many models with one key', kind: 'openai-compatible', baseUrl: KILO, keyUrl: 'https://app.kilo.ai', prefer: [/^kilo-auto\/(balanced|frontier)$/, /^kilo-auto\//, /^anthropic\/claude-sonnet/] },
  { id: 'local', name: 'On this PC', about: 'Ollama or LM Studio, if one is running', kind: 'openai-compatible', baseUrl: '', prefer: [/qwen|llama|gemma|mistral|gpt-oss/i, /./] }
];
const LOCAL = [['Ollama', 'http://127.0.0.1:11434/v1'], ['LM Studio', 'http://127.0.0.1:1234/v1']] as const;
/** Not for talking. */
const OTHER = /embed|whisper|tts|audio|image|dall|moderation|realtime|transcri|search|rerank|vision-only|instruct-0914|codex|veo|imagen|aqa|learnlm|guard/i;

const version = (id: string) => (id.match(/\d+(?:[.-]\d{1,2})?(?!\d)/)?.[0] ?? '0').replace('-', '.');

export function pickModel(prefer: RegExp[], ids: string[]): string | undefined {
  const talk = ids.filter((i) => !OTHER.test(i));
  for (const re of prefer) {
    const hit = talk.filter((i) => re.test(i.replace(/^models\//, ''))).sort((a, b) => Number(version(b)) - Number(version(a)) || a.length - b.length);
    if (hit.length) return hit[0];
  }
  return talk[0];
}

/** What went wrong, for somebody who does not know what a status code is. */
export function whyNot(e: unknown, name: string): string {
  const all: string[] = [];
  for (let x = e as { message?: string; statusCode?: number; cause?: unknown; lastError?: unknown; responseBody?: string } | undefined, i = 0; x && i < 5; i++) {
    all.push(`${x.statusCode ?? ''} ${x.message ?? ''} ${x.responseBody ?? ''}`);
    x = (x.lastError ?? x.cause) as typeof x;
  }
  const m = all.join(' ');
  // What Kilo's gateway says once an address has had its share for the hour.
  if (/come back later|sign up for free/i.test(m)) return `${name} has given all it gives for now. It counts by the hour, so wait a while, or connect your own key in Settings.`;
  if (/cannot connect|ENOTFOUND|EAI_AGAIN|EACCES|ENETUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network|getaddrinfo|socket/i.test(m)) return name === 'On this PC' ? 'No Ollama or LM Studio is running on this PC.' : `I could not reach ${name.replace(/^The /, 'the ')}. Is this PC online?`;
  // Without an account there is no key to be wrong. It is the model that costs something.
  if (name === 'The free service' && /\b40[123]\b|unauthori|paid|credit/i.test(m)) return 'The free service does not give that model away. Choose the free one again in Settings, or connect your own key.';
  if (/\b401\b|\b403\b|unauthori|invalid.{0,12}key|incorrect api key|api key not valid|authentication/i.test(m)) return `${name} did not accept that key. Copy it again, complete and without spaces.`;
  if (/\b402\b|insufficient|billing|credit|quota.*exceeded|exceeded.*quota/i.test(m)) return `The key is right, but the ${name} account has no credit left.`;
  if (/\b429\b|rate.?limit|too many/i.test(m)) return `${name} is getting too many requests from here right now. Try again in a few minutes.`;
  if (/\b404\b|not.?found|no such model|does not exist/i.test(m)) return `${name} does not know that model any more.`;
  if (/timeout|timed out|aborted|stopped responding/i.test(m)) return `${name} did not answer in time. Try again in a moment.`;
  return `${name} answered with a problem: ${((e as Error)?.message ?? String(e)).slice(0, 160)}`;
}

/** One tiny question. It has to come back with words, or the model is of no use here. */
export async function answers(model: LanguageModel, ms = 40000): Promise<number> {
  const t = Date.now();
  const r = await generateText({ model, prompt: 'Reply with the single word: ready', abortSignal: AbortSignal.timeout(ms), maxRetries: 0 });
  if (!r.text.trim() && !r.reasoningText) throw new Error('it sent back nothing');
  return Date.now() - t;
}

// ------------------------------------------------------------ installing

/** Programs Jini can fetch for the user, from Microsoft's own package list. */
const GET: Partial<Record<CoderId, string>> = { claude: 'Anthropic.ClaudeCode', codex: 'OpenAI.Codex', opencode: 'SST.opencode' };
const SIGN_IN: Record<CoderId, string> = { claude: 'auth login', codex: 'login', opencode: 'auth login', hermes: 'setup' };

/**
 * A window the user can see, for programs that ask things themselves, such as licence terms or a
 * sign-in. Only fixed words get here; the program's path travels in the environment, not in the command.
 */
function terminal(command: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((yes, no) => {
    const c = spawn('cmd.exe', ['/d', '/c', 'start', '"Jini"', 'cmd', '/d', '/k', command], { env, windowsHide: true, stdio: 'ignore', windowsVerbatimArguments: true });
    c.once('error', no);
    c.once('exit', () => yes());
  });
}

export type ReachState = 'ready' | 'sign-in' | 'key' | 'off' | 'missing' | 'problem';

export interface Reach {
  id: string;
  kind: 'model' | 'browser' | 'apps' | 'coder' | 'plugin' | 'server' | 'phone' | 'camera';
  name: string;
  about: string;
  state: ReachState;
  detail?: string;
  /** Where to get it, when Jini cannot. */
  link?: string;
  /** What the button does. */
  /** The connection a sign-in is for. */
  server?: string;
  can?: 'key' | 'choose' | 'sign-in' | 'check' | 'get' | 'turn-on' | 'turn-off' | 'pair' | 'keys';
}

export interface SetupDeps {
  save(c: ProviderConfig, fallbacks: ProviderConfig[]): Promise<void>;
  current(): ProviderConfig | undefined;
  coders: Coders;
  own: OwnBrowser;
  plugins: PluginManager;
  reloadPlugins(): void;
  mcp: McpManager;
  broker: Pick<PermissionBroker, 'request'>;
  apps(): { on: boolean; state: string; reason?: string };
  phones(): number;
  env: NodeJS.ProcessEnv;
  /** Open one of Jini's own screens. */
  show(place: string): void;
  modelFor?: (c: ProviderConfig) => Promise<LanguageModel>;
  list?: typeof listModels;
}

export class Setup {
  constructor(private readonly d: SetupDeps) {}

  private modelFor(c: ProviderConfig): Promise<LanguageModel> {
    return (this.d.modelFor ?? languageModelFor)(c);
  }

  services(): (Pick<Service, 'id' | 'name' | 'about' | 'keyUrl'> & { now: boolean })[] {
    const c = this.d.current();
    const now = c && (c.apiKey === 'anonymous' ? 'free' : SERVICES.find((s) => s.baseUrl && c.baseUrl === s.baseUrl)?.id ?? (LOCAL.some(([, u]) => c.baseUrl === u) ? 'local' : undefined));
    return [{ id: 'free' as const, name: 'Free', about: 'No account and no key', keyUrl: undefined, now: now === 'free' }, ...SERVICES.map(({ id, name, about, keyUrl }) => ({ id, name, about, keyUrl, now: now === id }))];
  }

  /** Free models come and go and are slow at times, so the one that answers first is used and the other stands by. */
  async free(): Promise<{ model: string; service: string }> {
    const all = FREE_MODELS.map((model): ProviderConfig => ({ kind: 'openai-compatible', baseUrl: KILO, apiKey: 'anonymous', model }));
    const tried = all.map(async (c) => (await answers(await this.modelFor(c)), c));
    let first: ProviderConfig;
    try {
      first = await Promise.any(tried);
    } catch (e) {
      throw new Error(whyNot((e as AggregateError).errors?.[0] ?? e, 'The free service'));
    }
    await this.d.save(first, all.filter((c) => c !== first));
    return { model: first.model, service: 'Free' };
  }

  async use(id: string, key = '', model?: string): Promise<{ model: string; service: string }> {
    if (id === 'free') return this.free();
    const s = SERVICES.find((x) => x.id === id);
    if (!s) throw new Error('I do not know that service');
    const apiKey = key.trim();
    if (!apiKey && s.id !== 'local') throw new Error('Paste the key first');
    if (/\s/.test(apiKey)) throw new Error('That does not look like a key: it has spaces in it');
    const list = this.d.list ?? listModels;
    let baseUrl = s.baseUrl;
    let ids: string[] = [];
    try {
      if (s.id === 'local') {
        const found = await Promise.any(LOCAL.map(async ([, url]) => ({ url, ids: await list({ kind: s.kind, baseUrl: url, apiKey: 'local' }) }))).catch((e: AggregateError) => {
          throw e.errors[0];
        });
        baseUrl = found.url;
        ids = found.ids;
        if (!ids.length) throw new Error('it has no models yet. Download one in it first');
      } else ids = await list({ kind: s.kind, baseUrl, apiKey });
      const pick = model || pickModel(s.prefer, ids);
      if (!pick) throw new Error('it lists no models');
      const c: ProviderConfig = { kind: s.kind, baseUrl, apiKey: apiKey || 'local', model: pick };
      await answers(await this.modelFor(c), s.id === 'local' ? 120000 : 40000);
      await this.d.save(c, []);
      return { model: pick, service: s.name };
    } catch (e) {
      throw new Error(whyNot(e, s.name));
    }
  }

  async reach(): Promise<Reach[]> {
    const c = this.d.current();
    const s = this.services().find((x) => x.now);
    const own = this.d.own.state();
    const apps = this.d.apps();
    const out: Reach[] = [
      { id: 'model', kind: 'model', name: 'Language model', about: "Jini's brain", state: c ? 'ready' : 'missing', detail: c ? `${s?.name ?? 'Your own'}: ${c.model}` : 'Choose one to start', can: 'choose' },
      { id: 'browser', kind: 'browser', name: "Jini's own browser", about: 'Reads and uses websites in the background, away from your windows', state: own.found ? 'ready' : 'missing', detail: own.found ? `Uses ${own.found}, which is already on this PC` : 'Needs Edge, Chrome or Brave', can: own.found ? 'sign-in' : undefined },
      { id: 'apps', kind: 'apps', name: 'Your apps and browser', about: 'Reads your open windows as text, clicks and types in them', state: !apps.on ? 'off' : apps.state === 'ready' || apps.state === 'starting' ? 'ready' : 'problem', detail: apps.on ? (apps.state === 'ready' || apps.state === 'starting' ? undefined : (apps.reason ?? 'It is not running')) : 'Switched off by you', can: apps.on ? 'turn-off' : 'turn-on' }
    ];
    // The rest is offered on the Agents page. Here it would only be a long list of things that are not there.
    for (const k of this.d.coders.list().filter((c) => c.installed || FIRST.includes(c.id)))
      out.push({ id: `coder:${k.id}`, kind: 'coder', name: k.name, about: 'Coding agent. Jini gives it work and passes on what it asks', link: k.site, state: !k.installed ? 'missing' : k.signedIn === false ? 'sign-in' : 'ready', detail: !k.installed ? 'Not on this PC' : k.signedIn === false ? 'Needs you to sign in' : k.signedIn ? undefined : 'Found, not tried yet', can: !k.installed ? (GET[k.id] ? 'get' : undefined) : k.signedIn === false ? 'sign-in' : k.signedIn ? undefined : 'check' });
    const health = new Map(await Promise.all(this.d.mcp.list().map(async (m) => [m.id, await this.d.mcp.health(m.id).catch((e: Error) => ({ connected: false, error: e.message, needsSignIn: false }))] as const)));
    for (const p of this.d.plugins.list()) {
      const needs = p.mcp.some((m) => m.needs.length);
      const h = p.mcp.map((m) => health.get(m.id)).filter(Boolean);
      const wants = h.some((x) => x!.needsSignIn);
      const broken = h.find((x) => !x!.connected && !x!.needsSignIn);
      out.push({ id: `plugin:${p.name}`, kind: 'plugin', name: p.name.replace(/[-_]/g, ' ').replace(/^./, (x) => x.toUpperCase()), about: p.description ?? 'Plugin', state: !p.enabled ? 'off' : needs ? 'key' : wants ? 'sign-in' : broken ? 'problem' : 'ready', detail: !p.enabled ? undefined : needs ? 'Needs a key from you' : wants ? undefined : broken?.error, can: !p.enabled ? 'turn-on' : needs ? 'keys' : wants ? 'sign-in' : 'turn-off', ...(wants ? { server: p.mcp.find((m) => health.get(m.id)?.needsSignIn)!.id } : {}) });
    }
    for (const m of this.d.mcp.list()) {
      if (m.id.startsWith('plugin_')) continue;
      const h = health.get(m.id);
const key = KNOWN.find((k) => k.id === m.id)?.key;
      const wants = !h?.connected && !!h?.needsSignIn;
      out.push({ id: `server:${m.id}`, kind: 'server', name: m.name, about: KNOWN.find((k) => k.id === m.id)?.about ?? 'Added by you', state: h?.connected ? 'ready' : wants ? (key ? 'key' : 'sign-in') : 'problem', detail: h?.connected ? ('tools' in h ? `${h.tools ?? 0} tools` : undefined) : wants ? undefined : (h?.error ?? 'It does not answer'), server: m.id, link: wants ? key?.where : undefined, can: wants ? (key ? 'key' : 'sign-in') : undefined });
    }
    const n = this.d.phones();
    out.push({ id: 'phone', kind: 'phone', name: 'Your phone', about: 'Talk to Jini from the Android app', state: n ? 'ready' : 'missing', detail: n ? `${n} linked` : 'No phone linked yet', can: 'pair' });
    return out;
  }

  private readonly windows = process.platform === 'win32';

  async getCoder(id: CoderId, actor = 'user'): Promise<string> {
    const k = this.d.coders.list().find((c) => c.id === id);
    if (!k) throw new Error('I do not know that one');
    if (k.installed) return `${k.name} is already on this PC.`;
    const pkg = GET[id];
    if (!pkg || !this.windows) throw new Error(`I cannot install ${k.name} by myself. It is at ${k.site}`);
    const d = await this.d.broker.request({ type: 'capability.install', description: `Install ${k.name}\nFrom Microsoft's package list (winget, ${pkg}). A window opens and shows the progress. If it asks you to accept terms, that answer is yours.`, params: { package: pkg } }, actor, 'controlled', k.name);
    if (!d.approved) throw Object.assign(new Error(`${k.name} was not installed: ${d.reason}`), { denied: true });
    await terminal(`winget install --id ${pkg} --exact --source winget`, this.d.env);
    // The window does the work. It counts as installed once the program is really there.
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      if (this.d.coders.path(id)) return `${k.name} is installed. Next it needs you to sign in once.`;
    }
    throw new Error(`${k.name} is still not on this PC. Look at the window that opened, it says why`);
  }

  async signInCoder(id: CoderId): Promise<string> {
    const k = this.d.coders.list().find((c) => c.id === id);
    const path = this.d.coders.path(id);
    if (!k || !path) throw new Error(`${k?.name ?? 'It'} is not on this PC yet`);
    if (!this.windows) throw new Error(k.signInHelp);
    await terminal(`""%JINI_RUN%" ${SIGN_IN[id] ?? ''}"`, { ...this.d.env, JINI_RUN: path });
    return `A window is open where ${k.name} asks you to sign in. Say when it is done, and I check it.`;
  }

  async addPlugin(name: string): Promise<string> {
    const clean = name.trim().toLowerCase().replace(/\s+(plugin|connector|integration)$/, '').replace(/^the\s+/, '').replace(/\s+/g, '-');
    if (!/^[\w.-]{2,60}$/.test(clean)) throw new Error('That is not a plugin name');
    const have = this.d.plugins.list().find((p) => p.name.toLowerCase() === clean);
    if (have) return `${have.name} is already there.`;
    const info = await this.d.plugins.install(`${clean}@anthropics/claude-plugins-official`);
    this.d.reloadPlugins();
    const needs = info.mcp.flatMap((m) => m.needs);
    if (needs.length) this.d.show('reach');
    return `${info.name} is installed${needs.length ? `. It needs a key from the user first. I opened the screen where they can paste it` : ''}.`;
  }

  /** "Connect Claude Code", "add the Linear plugin", "use a better model", "work with my phone". */
  tool(): ToolDef {
    const coder = z.enum(['claude', 'codex', 'opencode', 'hermes']);
    return defineTool({
      name: 'jini_setup',
      summary: 'Set Jini itself up: see what it can use, get and sign in coding agents, add plugins, change the language model, link the phone.',
      doc: 'do "list": everything and its state. do "get": put a coding agent on this PC (asks). do "sign_in": open the window where the user signs in to a coding agent. do "check": see whether one works now. do "plugin": add one from the official list by name, like linear or github (asks). do "model": opens the screen where the user picks a service and pastes a key; never let them write a key in the chat. do "phone": opens the screen with the code to scan. After get, go on with sign_in, and after the user signed in, with check.',
      args: z.object({ do: z.enum(['list', 'get', 'sign_in', 'check', 'plugin', 'model', 'phone']), coder: coder.optional(), plugin: z.string().max(80).optional() }).strict(),
      examples: [
        { say: 'connect Claude Code', call: { do: 'get', coder: 'claude' } },
        { say: 'add the Linear plugin', call: { do: 'plugin', plugin: 'linear' } }
      ],
      risk: 'self',
      timeoutMs: 660000,
      run: async ({ do: what, coder: id, plugin }, ctx) => {
        try {
          if (what === 'list') return ok((await this.reach()).map((r) => `- ${r.name}: ${{ ready: 'ready', 'sign-in': 'needs the user to sign in', key: 'needs a key from the user', off: 'switched off', missing: 'not there yet', problem: 'has a problem' }[r.state]}${r.detail ? `. ${r.detail}` : ''}`).join('\n'));
          if (what === 'model') return this.d.show('model'), ok('The screen for choosing a language model is open. The user picks a service there and pastes their key.');
          if (what === 'phone') return this.d.show('devices'), ok('The screen with the code for the phone is open. The user scans it with the Jini app on Android.');
          if (what === 'plugin') return plugin ? ok(await this.addPlugin(plugin)) : notPossible('Say which plugin.');
          if (!id) return notPossible('Say which coding agent: claude, codex, opencode or hermes.');
          if (what === 'get') return ok(await this.getCoder(id, ctx.actor));
          if (what === 'sign_in') return ok(await this.signInCoder(id));
          const r = await this.d.coders.check(id, ctx.actor);
          return r.ok ? ok(r.say) : notPossible(r.say);
        } catch (e) {
          const m = `${(e as Error).message.replace(/\.$/, '')}.`;
          return (e as { denied?: boolean }).denied || /not approved/i.test(m) ? deniedBy(m) : notPossible(m);
        }
      }
    }) as ToolDef;
  }
}
