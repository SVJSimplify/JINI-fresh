import { lookup } from 'node:dns/promises';
import { z } from 'zod/v4';
import type { AutomationAction, Schedule } from '../contracts.js';
import { BrowserError, type BrowserBridge } from '../browser.js';
import type { CapabilityManager } from '../capabilities.js';
import type { DesktopCommand, DesktopController, DesktopResult } from '../desktop.js';
import { describeSchedule, type AutomationScheduler } from '../scheduler.js';
import type { Workforce } from '../workforce.js';
import { defineTool, deniedBy, notPossible, ok, type ToolDef, type ToolReturn } from './types.js';

export type WebFetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface BuiltinDeps {
  launcher(target: string, kind: 'app' | 'url'): Promise<void>;
  customLauncher: boolean;
  desktop: Pick<DesktopController, 'run'>;
  browser: Pick<BrowserBridge, 'run' | 'status'>;
  webFetch: WebFetchLike;
  workforce: Pick<Workforce, 'create' | 'findByName' | 'remove'>;
  scheduler: Pick<AutomationScheduler, 'create'>;
  capabilities: Pick<CapabilityManager, 'searchDetailed' | 'install'>;
  parseSearchResults(html: string): { title: string; url: string; snippet: string }[];
  htmlToText(html: string): string;
  onAgentCreated?(e: unknown): void;
  onAgentRemoved?(id: string): void;
}

const BROWSER_ALIASES = /^(the\s+)?(web\s+)?(browser|internet|chrome|edge|firefox|default browser)$/i;
const PRIVATE_HOST = /^(localhost$|.+\.(localhost|local|internal|lan)$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[(::1?|::ffff:.*|f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*)\]$)/i;

/** True for addresses on this machine or the local network. Judged on the parsed host, so "a@127.0.0.1" and "0x7f000001" are caught. */
export function isPrivateUrl(url: string): boolean {
  try {
    return PRIVATE_HOST.test(new URL(normalizeUrl(url)).hostname);
  } catch {
    return true;
  }
}

/**
 * Fetch for reading web pages. A public name can point at a private address, and a public page
 * can redirect to one, so every hop is checked. An address that is private as written was
 * already approved by the user and is let through.
 */
export const guardedFetch: WebFetchLike = async (url, init) => {
  const asked = isPrivateUrl(url);
  let at = url;
  for (let hop = 0; hop < 6; hop++) {
    if (!asked) {
      const host = new URL(at).hostname;
      const found = isPrivateUrl(at) ? [{ address: host }] : await lookup(host.replace(/^\[|\]$/g, ''), { all: true }).catch(() => []);
      if (found.some((a) => isPrivateUrl(`http://${a.address.includes(':') ? `[${a.address}]` : a.address}/`))) throw new Error(`${host} points to a private network address, so it was not opened`);
    }
    const res = await fetch(at, { ...init, redirect: 'manual' });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) return res;
    at = new URL(next, at).toString();
  }
  throw new Error('too many redirects');
};

/** "youtube" -> https://www.youtube.com, "x.com/home" -> https://x.com/home. Rejects non-http schemes. */
export function normalizeUrl(input: string): string {
  const t = input.trim();
  // "localhost:3000" is a host with a port, not a link scheme.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t) && !/^https?:\/\//i.test(t)) throw new Error(`only http(s) links can be opened, got "${t.split(':')[0]}:"`);
  if (/^https?:\/\//i.test(t)) return new URL(t).toString();
  if (/^[a-z0-9-]+$/i.test(t)) return `https://www.${t.toLowerCase()}.com/`;
  return new URL(`https://${t}`).toString();
}

const SEARCH_SITES = {
  google: (q: string) => `https://www.google.com/search?q=${q}`,
  youtube: (q: string) => `https://www.youtube.com/results?search_query=${q}`,
  bing: (q: string) => `https://www.bing.com/search?q=${q}`,
  duckduckgo: (q: string) => `https://duckduckgo.com/?q=${q}`,
  github: (q: string) => `https://github.com/search?q=${q}`,
  maps: (q: string) => `https://www.google.com/maps/search/${q}`,
  wikipedia: (q: string) => `https://en.wikipedia.org/w/index.php?search=${q}`
} as const;

function fromDesktop(r: DesktopResult, say: (result: unknown) => string): ToolReturn {
  if (r.ok) return ok(say(r.result), r.result);
  if (r.error.code === 'UNSUPPORTED_PLATFORM') return notPossible(r.error.message);
  if (r.error.code === 'DENIED') return deniedBy(r.error.message);
  if (r.error.code === 'NOT_FOUND') return notPossible(r.error.message);
  throw new Error(`${r.error.code}: ${r.error.message}`);
}

async function viaBrowser(deps: BuiltinDeps, action: Record<string, unknown>, say: (r: Record<string, unknown>) => string): Promise<ToolReturn> {
  try {
    const r = await deps.browser.run(action);
    return ok(say(r), r);
  } catch (e) {
    if (e instanceof BrowserError) {
      if (e.code === 'not_connected' || e.code === 'disconnected') return notPossible('The Jini browser extension is not connected, so I cannot control browser tabs. Use open_url instead, or connect the extension.');
      if (e.code === 'denied' || e.code === 'refused') return deniedBy(e.message);
    }
    throw e;
  }
}

const handle = z.number().int().nonnegative().describe('Window handle from list_windows');
const tabId = z.number().int().nonnegative().describe('Tab id from browser_tabs');

export function builtinTools(deps: BuiltinDeps): ToolDef[] {
  const openUrl = async (url: string): Promise<string> => {
    if (deps.browser.status().connected) {
      await deps.browser.run({ action: 'navigate', url, show: true });
      return `Opened ${url} in the connected browser.`;
    }
    await deps.launcher(url, 'url');
    return `Opened ${url} in the default browser.`;
  };

  return [
    defineTool({
      name: 'open_url',
      summary: 'Open a website in the browser.',
      doc: 'Use for any website or link, including when the user says "open the browser" (omit url to open the home page). A bare site name like "youtube" becomes https://www.youtube.com. Do not use open_app for websites. To search inside a site, use open_search.',
      args: z.object({ url: z.string().min(1).max(2048).optional().describe('Full URL or domain, e.g. "github.com" or "https://example.com/page"') }).strict(),
      examples: [
        { say: 'open youtube', call: { url: 'youtube.com' } },
        { say: 'open the browser', call: {} }
      ],
      risk: 'automatic',
      async run({ url }) {
        const target = url ? normalizeUrl(url) : 'https://www.google.com/';
        return ok(await openUrl(target), { url: target });
      }
    }),
    defineTool({
      name: 'open_search',
      summary: 'Open search results on a site (Google, YouTube, Maps, GitHub, ...) in the browser.',
      doc: 'Use when the user wants to look something up or play something on a site, e.g. "play lo-fi on YouTube". This opens the page for the user; it does not return results to you. To read results yourself, use web_search.',
      args: z.object({
        query: z.string().min(1).max(500),
        site: z.enum(Object.keys(SEARCH_SITES) as [keyof typeof SEARCH_SITES, ...(keyof typeof SEARCH_SITES)[]]).default('google')
      }).strict(),
      examples: [
        { say: 'play lo-fi beats on youtube', call: { query: 'lo-fi beats', site: 'youtube' } },
        { say: 'find coffee shops near me', call: { query: 'coffee shops near me', site: 'maps' } }
      ],
      risk: 'automatic',
      async run({ query, site }) {
        const url = SEARCH_SITES[site](encodeURIComponent(query));
        return ok(await openUrl(url), { url });
      }
    }),
    defineTool({
      name: 'open_app',
      summary: 'Launch a desktop application by name.',
      doc: 'Use for installed programs such as Spotify, Notepad, VS Code, Calculator. Not for websites (use open_url). "Browser" on its own means open_url with no url.',
      args: z.object({ app: z.string().min(1).max(80).refine((s) => /^[\p{L}\p{N}\p{M} .,+()'’&_-]+$/u.test(s), 'use the name of the app only') }).strict(),
      examples: [
        { say: 'open spotify', call: { app: 'Spotify' } },
        { say: 'launch notepad', call: { app: 'Notepad' } }
      ],
      risk: 'automatic',
      async run({ app }) {
        if (BROWSER_ALIASES.test(app)) return ok(await openUrl('https://www.google.com/'));
        if (!deps.customLauncher && process.platform === 'win32') {
          const r = await deps.desktop.run({ cmd: 'launch', name: app }, 'jini');
          if (r.ok) return ok((r.result as { title?: string | null } | null)?.title ? `Opened ${app}.` : `Started ${app}, but no window has shown up yet.`, r.result);
          if (r.error.code === 'DENIED') return deniedBy(r.error.message);
          // It may be opening already. Trying another way would open it twice.
          if (r.error.code === 'TIMEOUT') throw new Error(`${app} is taking too long to open. It may still appear.`);
          // Handing the name to Windows anyway would look like success, whatever happened.
          if (r.error.code === 'NOT_FOUND') return notPossible(`There is no app called ${app} on this PC. Check the name with the user.`);
        }
        await deps.launcher(app, 'app');
        return ok(`Opened ${app}.`);
      }
    }),
    defineTool({
      name: 'web_search',
      summary: 'Search the web and return the top results to you (titles, links, snippets).',
      doc: 'Use to answer questions that need current information. Follow up with read_webpage on the best link. Results are for you to read; the user does not see a browser.',
      args: z.object({ query: z.string().min(1).max(500), limit: z.number().int().min(1).max(10).default(5) }).strict(),
      examples: [
        { say: 'what is the latest Node.js LTS', call: { query: 'latest Node.js LTS version' } },
        { say: 'find reviews of the Pixel 10', call: { query: 'Pixel 10 review', limit: 3 } }
      ],
      risk: 'automatic',
      timeoutMs: 20000,
      async run({ query, limit }, ctx) {
        const res = await deps.webFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.2)' }, signal: ctx.signal });
        if (!res.ok) throw new Error(`search provider returned HTTP ${res.status}`);
        const results = deps.parseSearchResults(await res.text()).slice(0, limit);
        if (!results.length) return notPossible('The search returned no results. Try different words.');
        return ok(`Found ${results.length} results.`, results);
      }
    }),
    defineTool({
      name: 'read_webpage',
      summary: 'Fetch a web page and return its readable text to you.',
      doc: 'Use after web_search, or when the user gives a link and asks about it. Returns plain text, cut to a few thousand characters. Pages behind a login will not work.',
      args: z.object({ url: z.string().min(1).max(2048) }).strict(),
      examples: [
        { say: 'summarize this article https://example.com/post', call: { url: 'https://example.com/post' } },
        { say: 'what does nodejs.org say', call: { url: 'nodejs.org' } }
      ],
      risk: ({ url }) => (isPrivateUrl(url) ? 'controlled' : 'automatic'),
      timeoutMs: 25000,
      async run({ url }, ctx) {
        const target = normalizeUrl(url);
        const res = await deps.webFetch(target, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.2)' }, signal: ctx.signal });
        if (!res.ok) throw new Error(`page returned HTTP ${res.status}`);
        const text = deps.htmlToText(await res.text());
        if (!text) return notPossible('The page has no readable text.');
        return ok(`Read ${target}.`, { url: target, text: text.slice(0, 12000) });
      }
    }),
    defineTool({
      name: 'browser_tabs',
      summary: 'List open tabs in the connected browser (needs the Jini browser extension).',
      doc: 'Use before browser_read, browser_click or browser_type to get a tab id.',
      args: z.object({}).strict(),
      examples: [
        { say: 'what tabs do I have open', call: {} },
        { say: 'list my tabs', call: {} }
      ],
      risk: 'self',
      run: () => viaBrowser(deps, { action: 'tabs' }, (r) => `Listed ${Array.isArray(r.tabs) ? r.tabs.length : 0} tabs.`)
    }),
    defineTool({
      name: 'browser_read',
      summary: 'Read the text of an open browser tab.',
      doc: 'Get the tab id from browser_tabs first.',
      args: z.object({ tab_id: tabId }).strict(),
      examples: [
        { say: 'read this tab', call: { tab_id: 12 } },
        { say: 'what does the current page say', call: { tab_id: 3 } }
      ],
      risk: 'self',
      run: ({ tab_id }) => viaBrowser(deps, { action: 'read', tabId: tab_id }, () => `Read tab ${tab_id}.`)
    }),
    defineTool({
      name: 'browser_click',
      summary: 'Click a link or button in a browser tab, by CSS selector or visible text.',
      doc: 'Give either selector or text. Prefer visible text when you know it. Payment and checkout buttons ask the user first.',
      args: z.object({ tab_id: tabId, selector: z.string().min(1).max(1024).optional(), text: z.string().min(1).max(512).optional() })
        .strict()
        .refine((a) => a.selector !== undefined || a.text !== undefined, { message: 'give selector or text' }),
      examples: [
        { say: 'click sign in', call: { tab_id: 4, text: 'Sign in' } },
        { say: 'click the first result', call: { tab_id: 4, selector: '#search a h3' } }
      ],
      risk: 'self',
      run: ({ tab_id, selector, text }) => viaBrowser(deps, { action: 'click', tabId: tab_id, selector, text }, () => `Clicked ${text ?? selector}.`)
    }),
    defineTool({
      name: 'browser_type',
      summary: 'Type text into a field in a browser tab.',
      doc: 'Selector is a CSS selector for the input. Set submit to press Enter after typing. Password fields are always refused.',
      args: z.object({ tab_id: tabId, selector: z.string().min(1).max(1024), text: z.string().max(10000), submit: z.boolean().default(false) }).strict(),
      examples: [
        { say: 'search for llamas', call: { tab_id: 4, selector: 'input[name=q]', text: 'llamas', submit: true } },
        { say: 'type hello in the message box', call: { tab_id: 9, selector: 'textarea', text: 'hello' } }
      ],
      risk: 'self',
      run: ({ tab_id, selector, text, submit }) => viaBrowser(deps, { action: 'type', tabId: tab_id, selector, text, submit }, () => 'Typed the text.')
    }),
    ...desktopTools(deps),
    defineTool({
      name: 'schedule_task',
      summary: 'Create a reminder or automation, once or repeating.',
      doc: 'schedule.kind "daily" runs at hour:minute local time; "weekly" runs at hour:minute on the given days (0 = Sunday, 6 = Saturday); "every" runs every N minutes; "once" runs one time, in_minutes from now. Set notify_only for plain reminders ("remind me to drink water"). Automations cannot create other automations.',
      args: z.object({
        task: z.string().min(1).max(500).describe('What to do or what to remind about'),
        schedule: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('daily'), hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59).default(0) }),
          z.object({ kind: z.literal('weekly'), days: z.array(z.number().int().min(0).max(6)).min(1).max(7), hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59).default(0) }),
          z.object({ kind: z.literal('every'), minutes: z.number().int().min(1).max(10080) }),
          z.object({ kind: z.literal('once'), in_minutes: z.number().int().min(1).max(525600) })
        ]),
        notify_only: z.boolean().default(false)
      }).strict(),
      examples: [
        { say: 'remind me to stretch every hour', call: { task: 'Stretch', schedule: { kind: 'every', minutes: 60 }, notify_only: true } },
        { say: 'remind me every Friday at 5 to send the report', call: { task: 'Send the report', schedule: { kind: 'weekly', days: [5], hour: 17, minute: 0 }, notify_only: true } },
        { say: 'every morning at 8 summarize tech news', call: { task: 'Summarize today\'s tech news', schedule: { kind: 'daily', hour: 8, minute: 0 } } }
      ],
      risk: 'controlled',
      async run({ task, schedule, notify_only }, ctx) {
        if (ctx.origin === 'automation') return notPossible('Automations cannot create other automations.');
        const sched: Schedule =
          schedule.kind === 'every' ? { kind: 'interval', ms: schedule.minutes * 60000 } : schedule.kind === 'once' ? { kind: 'once', at: Date.now() + schedule.in_minutes * 60000 } : schedule;
        const action: AutomationAction = notify_only ? { type: 'notify', message: task } : { type: 'handle', text: task };
        const a = deps.scheduler.create({ name: task.slice(0, 60), schedule: sched, action });
        return ok(`Scheduled "${a.name}" ${describeSchedule(sched)}.`, { id: a.id });
      }
    }),
    defineTool({
      name: 'create_agent',
      summary: 'Create a subagent with a name and a role.',
      doc: 'Use when the user asks for a helper agent for an ongoing job, e.g. "make an agent that tracks my invoices".',
      args: z.object({ name: z.string().min(1).max(60), role: z.string().min(1).max(300) }).strict(),
      examples: [
        { say: 'create an agent called Scout that researches competitors', call: { name: 'Scout', role: 'Research competitors' } },
        { say: 'make an invoice agent', call: { name: 'Invoice Agent', role: 'Track and chase invoices' } }
      ],
      risk: 'automatic',
      async run({ name, role }) {
        const emp = deps.workforce.create({ name, role, instructions: `You are ${name}, responsible for: ${role}.`, skills: [] });
        deps.onAgentCreated?.(emp);
        return ok(`Created agent ${emp.name}.`, { id: emp.id });
      }
    }),
    defineTool({
      name: 'remove_agent',
      summary: 'Delete a subagent by name.',
      doc: 'Asks the user to approve before deleting.',
      args: z.object({ name: z.string().min(1).max(60) }).strict(),
      examples: [
        { say: 'delete the Scout agent', call: { name: 'Scout' } },
        { say: 'remove invoice agent', call: { name: 'Invoice Agent' } }
      ],
      risk: 'controlled',
      async run({ name }) {
        const emp = deps.workforce.findByName(name);
        if (!emp) return notPossible(`There is no agent named ${name}.`);
        if (!deps.workforce.remove(emp.id)) throw new Error(`agent ${emp.name} could not be removed`);
        deps.onAgentRemoved?.(emp.id);
        return ok(`Deleted agent ${emp.name}.`);
      }
    }),
    defineTool({
      name: 'install_capability',
      summary: 'Find and install a new skill or MCP server that adds abilities.',
      doc: 'Use when the user asks Jini to learn a new ability or connect a service ("add a GitHub integration"). Installs ask the user to approve.',
      args: z.object({ query: z.string().min(1).max(200) }).strict(),
      examples: [
        { say: 'add a github integration', call: { query: 'github' } },
        { say: 'install a pdf skill', call: { query: 'pdf' } }
      ],
      risk: 'self',
      timeoutMs: 180000,
      async run({ query }) {
        const found = await deps.capabilities.searchDetailed(query);
        const pick = found.candidates[0];
        if (!pick) return notPossible(`No capability found for "${query}".${found.warnings.length ? ` ${found.warnings.join('; ')}` : ''}`);
        const r = await deps.capabilities.install(pick);
        if (r.denied) return deniedBy(`Installing ${pick.name} was not approved.`);
        if (!r.ok) throw new Error(`install of ${pick.name} failed at ${r.stage}: ${r.error ?? 'unknown error'}`);
        return ok(`Installed ${pick.name}.`);
      }
    })
  ] as ToolDef[];
}

function desktopTools(deps: BuiltinDeps): ToolDef[] {
  const run = (cmd: DesktopCommand) => deps.desktop.run(cmd, 'jini');
  const target = { name: z.string().min(1).max(200).optional().describe('Visible name of the control'), automation_id: z.string().min(1).max(200).optional() };
  const needsTarget = (a: { name?: string; automation_id?: string }) => a.name !== undefined || a.automation_id !== undefined;
  return [
    defineTool({
      name: 'list_windows',
      summary: 'List open desktop windows with their handles (Windows only).',
      doc: 'Call this first to get a handle for inspect_window, click_control, type_into_control, send_keys or focus_window.',
      args: z.object({}).strict(),
      examples: [
        { say: 'what windows are open', call: {} },
        { say: 'find the notepad window', call: {} }
      ],
      risk: 'self',
      run: async () => fromDesktop(await run({ cmd: 'windows' }), (r) => `Listed ${Array.isArray(r) ? r.length : 0} windows.`)
    }),
    defineTool({
      name: 'inspect_window',
      summary: 'Show the buttons, fields and other controls inside a window.',
      doc: 'Use to find the name or automation id of a control before clicking or typing. Keep depth low (2-4) for speed.',
      args: z.object({ handle, depth: z.number().int().min(1).max(8).default(3) }).strict(),
      examples: [
        { say: 'what buttons does this window have', call: { handle: 132456 } },
        { say: 'inspect calculator deeply', call: { handle: 99812, depth: 5 } }
      ],
      risk: 'self',
      run: async ({ handle: h, depth }) => fromDesktop(await run({ cmd: 'tree', handle: h, depth }), () => 'Read the window controls.')
    }),
    defineTool({
      name: 'click_control',
      summary: 'Click a button or control inside a desktop window.',
      doc: 'Give the window handle and the control name or automation_id from inspect_window.',
      args: z.object({ handle, ...target }).strict().refine(needsTarget, { message: 'give name or automation_id' }),
      examples: [
        { say: 'press the Save button', call: { handle: 132456, name: 'Save' } },
        { say: 'click equals in calculator', call: { handle: 99812, automation_id: 'equalButton' } }
      ],
      risk: 'self',
      run: async ({ handle: h, name, automation_id }) => fromDesktop(await run({ cmd: 'invoke', handle: h, name, automationId: automation_id }), () => `Clicked ${name ?? automation_id}.`)
    }),
    defineTool({
      name: 'type_into_control',
      summary: 'Set the text of a field inside a desktop window.',
      doc: 'Give the window handle, the field name or automation_id, and the text.',
      args: z.object({ handle, ...target, text: z.string().max(10000) }).strict().refine(needsTarget, { message: 'give name or automation_id' }),
      examples: [
        { say: 'type hello in the notepad text area', call: { handle: 132456, name: 'Text Editor', text: 'hello' } },
        { say: 'enter 42 in the amount box', call: { handle: 77, automation_id: 'amount', text: '42' } }
      ],
      risk: 'self',
      run: async ({ handle: h, name, automation_id, text }) => fromDesktop(await run({ cmd: 'setText', handle: h, name, automationId: automation_id, text }), () => 'Entered the text.')
    }),
    defineTool({
      name: 'send_keys',
      summary: 'Send keystrokes to a desktop window.',
      doc: 'Uses SendKeys syntax: ^ for Ctrl, % for Alt, + for Shift, {ENTER}, {TAB}. Example: "^s" saves.',
      args: z.object({ handle, keys: z.string().min(1).max(500) }).strict(),
      examples: [
        { say: 'save the document', call: { handle: 132456, keys: '^s' } },
        { say: 'press enter', call: { handle: 132456, keys: '{ENTER}' } }
      ],
      risk: 'self',
      run: async ({ handle: h, keys }) => fromDesktop(await run({ cmd: 'keys', handle: h, keys }), () => 'Sent the keys.')
    }),
    defineTool({
      name: 'focus_window',
      summary: 'Bring a desktop window to the front.',
      doc: 'Use before send_keys when the window is behind others.',
      args: z.object({ handle }).strict(),
      examples: [
        { say: 'switch to notepad', call: { handle: 132456 } },
        { say: 'bring chrome to front', call: { handle: 5550 } }
      ],
      risk: 'self',
      run: async ({ handle: h }) => fromDesktop(await run({ cmd: 'focus', handle: h }).then((r): DesktopResult => (r.ok && (r.result as { focused?: boolean } | null)?.focused === false ? { ok: false, error: { code: 'NOT_FOUND', message: 'Windows would not bring that window to the front.' } } : r)), () => 'Focused the window.')
    })
  ] as ToolDef[];
}
