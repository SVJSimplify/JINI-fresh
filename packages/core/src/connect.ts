import { z } from 'zod/v4';
import type { McpHealth, McpManager, McpServerConfig } from './mcp.js';
import type { PermissionBroker } from './permissions.js';
import { isPrivateUrl } from './tools/builtin.js';
import { deniedBy, defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * "Connect Notion." One way in for anything the person names. First the services whose own address is known,
 * then the public list of connectors, where only a service's own address counts as the real one, then an
 * address they give. When there is no connector, Jini says which other way it can work with it: the app on
 * this PC, or the website in a browser.
 */
export interface Service {
  id: string;
  name: string;
  about: string;
  url: string;
  also?: RegExp;
  /** It does not let new apps sign in by themselves, so it takes a key made on its site. */
  key?: { where: string; header: (key: string) => Record<string, string> };
}

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

/** Addresses that belong to the service itself. */
export const KNOWN: Service[] = [
  { id: 'notion', name: 'Notion', about: 'Pages and databases', url: 'https://mcp.notion.com/mcp' },
  { id: 'linear', name: 'Linear', about: 'Issues and projects', url: 'https://mcp.linear.app/mcp' },
  { id: 'github', name: 'GitHub', about: 'Repositories, issues and pull requests', url: 'https://api.githubcopilot.com/mcp/', key: { where: 'https://github.com/settings/personal-access-tokens', header: bearer } },
  { id: 'gitlab', name: 'GitLab', about: 'Projects, issues and merge requests', url: 'https://gitlab.com/api/v4/mcp' },
  { id: 'atlassian', name: 'Jira and Confluence', about: 'Issues and pages', url: 'https://mcp.atlassian.com/v1/mcp', also: /^(jira|confluence|atlassian)$/ },
  { id: 'sentry', name: 'Sentry', about: 'Errors in your apps', url: 'https://mcp.sentry.dev/mcp' },
  { id: 'canva', name: 'Canva', about: 'Designs', url: 'https://mcp.canva.com/mcp' },
  { id: 'stripe', name: 'Stripe', about: 'Payments and customers', url: 'https://mcp.stripe.com' },
  { id: 'supabase', name: 'Supabase', about: 'Databases and projects', url: 'https://mcp.supabase.com/mcp' },
  { id: 'vercel', name: 'Vercel', about: 'Sites and deployments', url: 'https://mcp.vercel.com' },
  { id: 'huggingface', name: 'Hugging Face', about: 'Models, datasets and papers', url: 'https://huggingface.co/mcp', also: /^hugging ?face$/ },
  { id: 'context7', name: 'Context7', about: 'Up-to-date documentation for code', url: 'https://mcp.context7.com/mcp' },
  { id: 'deepwiki', name: 'DeepWiki', about: 'Questions about public GitHub projects', url: 'https://mcp.deepwiki.com/mcp', also: /^deep ?wiki$/ }
];

const REGISTRY = 'https://registry.modelcontextprotocol.io/v0.1/servers';

export interface Found {
  id: string;
  name: string;
  about: string;
  url: string;
  /** The address belongs to the service that was asked for, as far as an address can show it. */
  own: boolean;
  key?: Service['key'];
  from: 'known' | 'list' | 'address';
}

const plain = (s: string) => s.toLowerCase().replace(/\b(the|my|connector|integration|plugin|account|app|service|mcp|server|please)\b/g, ' ').replace(/[^\p{L}\p{N}.]+/gu, ' ').trim();
const idOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'service';

/** notion.com for mcp.notion.com, and bbc.co.uk for x.bbc.co.uk. */
export function siteOf(host: string): string {
  const p = host.toLowerCase().split('.');
  const n = p.length > 2 && /^(co|com|org|net|ac|gov)$/.test(p[p.length - 2]!) && p[p.length - 1]!.length === 2 ? 3 : 2;
  return p.slice(-n).join('.');
}

/** What the public list says about a name. Its entries are written by anybody, so the address decides, not the title. */
export async function fromList(name: string, get: typeof fetch, signal?: AbortSignal): Promise<Found[]> {
  const r = await get(`${REGISTRY}?${new URLSearchParams({ search: name, version: 'latest', limit: '40' }).toString()}`, { signal: signal ?? AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`the list of connectors answered ${r.status}`);
  const body = (await r.json()) as { servers?: { server?: { name?: string; title?: string; description?: string; remotes?: { type?: string; url?: string; headers?: { isRequired?: boolean }[] }[] } }[] };
  const want = plain(name).replace(/\s+/g, '');
  const out: Found[] = [];
  for (const { server: s } of body.servers ?? []) {
    const remote = s?.remotes?.find((x) => x.type === 'streamable-http' && /^https:\/\/[^{}]+$/.test(x.url ?? ''));
    if (!s?.name || !remote?.url) continue;
    const site = siteOf(new URL(remote.url).hostname);
    // com.notion/mcp is given only to whoever owns notion.com. Both that and the address have to fit.
    const owner = siteOf(s.name.split('/')[0]!.split('.').reverse().join('.'));
    out.push({ id: idOf(want), name: (s.title ?? s.name).slice(0, 60), about: (s.description ?? '').slice(0, 160), url: remote.url, own: site === owner && site.split('.')[0] === want, from: 'list' });
  }
  return out.filter((x, i) => out.findIndex((y) => y.url === x.url) === i).sort((a, b) => Number(b.own) - Number(a.own));
}

export interface ConnectDeps {
  mcp: McpManager;
  add(c: McpServerConfig): void;
  remove(id: string): Promise<boolean>;
  broker: Pick<PermissionBroker, 'request'>;
  fetch: typeof fetch;
  /** Opens a page in the user's own browser. */
  open(url: string): Promise<void>;
  show(place: string): void;
  /** An app on this PC by that name. */
  app(name: string): string | undefined;
  /** The official plugins, for names that have no address of their own. */
  plugin(name: string): Promise<string>;
  /** The tools of a new connection have to reach the model at once. */
  ready(): Promise<unknown>;
  /** Names of the tools a connected service brought. */
  toolsOf(id: string): string[];
}

export interface Connected {
  say: string;
  state: 'ready' | 'sign-in' | 'key' | 'choose' | 'other';
  id?: string;
}

export class Connector {
  constructor(private readonly d: ConnectDeps) {}

  known(): (Pick<Service, 'id' | 'name' | 'about'> & { there: boolean; key: boolean })[] {
    const have = new Set(this.d.mcp.list().map((m) => m.id));
    return KNOWN.map(({ id, name, about, key }) => ({ id, name, about, there: have.has(id), key: !!key }));
  }

  async find(what: string, signal?: AbortSignal): Promise<Found[]> {
    const t = what.trim();
    const full = /^https?:\/\//i.test(t);
    // "deepwiki.com" or a link to its front page means the service, not the address of a connector.
    const web = full ? new URL(t) : /^(?:[\w-]+\.)+[a-z]{2,}\/?$/i.test(t) ? new URL(`https://${t}`) : undefined;
    if (web && web.pathname === '/' && !/^(mcp|api)\./i.test(web.hostname)) {
      const site = siteOf(web.hostname);
      const mine = KNOWN.find((s) => siteOf(new URL(s.url).hostname) === site || s.id === site.split('.')[0]);
      if (mine) return this.find(mine.name, signal);
      const listed = full && !/^www\./i.test(web.hostname) ? [] : (await fromList(site.split('.')[0]!, this.d.fetch, signal).catch(() => [])).map((f) => ({ ...f, own: f.own && siteOf(new URL(f.url).hostname) === site }));
      if (listed.length || !full) return listed;
    }
    if (full) {
      const u = new URL(t);
      if (u.protocol !== 'https:' && !isPrivateUrl(t)) throw new Error('only addresses that start with https can be connected');
      return [{ id: idOf(siteOf(u.hostname).split('.')[0]!), name: siteOf(u.hostname), about: 'The address you gave', url: t, own: true, from: 'address' }];
    }
    const name = plain(t);
    if (!name) return [];
    const k = KNOWN.find((s) => s.id === name.replace(/\s+/g, '') || s.name.toLowerCase() === name || s.also?.test(name));
    if (k) return [{ id: k.id, name: k.name, about: k.about, url: k.url, own: true, key: k.key, from: 'known' }];
    return fromList(name, this.d.fetch, signal).catch(() => []);
  }

  /** Everything up to the point where the person has to do something themselves. */
  async connect(what: string, actor = 'user', signal?: AbortSignal): Promise<Connected> {
    const all = await this.find(what, signal);
    const best = all.find((x) => x.own);
    if (!best) return this.otherWay(what, all);
    const have = this.d.mcp.list().find((m) => m.id === best.id);
    if (!have) {
      const r = await this.d.broker.request(
        { type: 'capability.install', description: `Connect ${best.name} to Jini\n${best.about ? `${best.about}. ` : ''}Address: ${new URL(best.url).host}${best.from === 'list' ? ', from the public list of connectors' : ''}. You sign in there yourself. After that Jini can use it, and asks before it changes, sends or deletes anything there.`, params: { url: best.url } },
        actor,
        'controlled',
        best.name
      );
      if (!r.approved) throw Object.assign(new Error(`${best.name} was not connected: ${r.reason}`), { denied: true });
      this.d.add({ id: best.id, name: best.name, transport: 'http', url: best.url, ...(best.from === 'address' ? {} : { own: true }) });
    }
    const h = await this.d.mcp.health(best.id);
    if (h.connected) return this.done(best.id, best.name, h);
    if (best.key) {
      this.d.show('reach');
      return { state: 'key', id: best.id, say: `${best.name} is added, but it needs a key that you make at ${best.key.where}. I opened the screen where you paste it.` };
    }
    if (h.needsSignIn) return this.signIn(best.id, signal);
    if (!have) await this.d.remove(best.id);
    throw new Error(`${best.name} did not answer: ${h.error ?? 'no reason given'}`);
  }

  /** Opens the service's own page and waits until the person is back. */
  async signIn(id: string, signal?: AbortSignal): Promise<Connected> {
    const name = this.d.mcp.list().find((m) => m.id === id)?.name ?? id;
    try {
      await this.d.mcp.signIn(id, (url) => this.d.open(url), signal);
    } catch (e) {
      throw new Error(`${name} is not signed in: ${(e as Error).message}`);
    }
    return this.done(id, name, await this.d.mcp.health(id));
  }

  async setKey(id: string, key: string): Promise<Connected> {
    const s = KNOWN.find((k) => k.id === id);
    if (!s?.key) throw new Error('that one does not take a key');
    if (!key.trim() || /\s/.test(key.trim())) throw new Error('that does not look like a key');
    const as = (x: string) => ({ id: x, name: s.name, transport: 'http' as const, url: s.url, headers: s.key!.header(key.trim()), own: true });
    // Tried next to the old one first, so a typing mistake does not cost a connection that works.
    const probe = `${id}-new-key`;
    this.d.add(as(probe));
    const works = await this.d.mcp.health(probe).finally(() => this.d.remove(probe));
    if (!works.connected) throw new Error(`${s.name} did not accept that key`);
    await this.d.remove(id);
    this.d.add(as(id));
    const h = await this.d.mcp.health(id);
    return this.done(id, s.name, h);
  }

  private async done(id: string, name: string, h: McpHealth): Promise<Connected> {
    if (!h.connected) throw new Error(`${name} did not answer: ${h.error ?? 'no reason given'}`);
    await this.d.ready();
    return { state: 'ready', id, say: `${name} is connected. It brings ${h.tools ?? 0} ${h.tools === 1 ? 'tool' : 'tools'}.` };
  }

  /** No address of its own is known. Nothing from strangers is connected by itself. */
  private async otherWay(what: string, all: Found[]): Promise<Connected> {
    const name = plain(what) || what;
    const app = this.d.app(name);
    if (app) return { state: 'other', say: `${app} is on this PC, so nothing has to be connected: use open_app, look_at_app and use_app with it. Tell the user it works right away.` };
    const plugin = await this.d.plugin(name).catch((e: Error) => (/not approved/i.test(e.message) ? Promise.reject(Object.assign(e, { denied: true })) : ''));
    if (plugin) return { state: 'ready', say: plugin };
    const list = all.slice(0, 4).map((x) => `${x.name} at ${new URL(x.url).host}`);
    return {
      state: list.length ? 'choose' : 'other',
      say: `${name} has no connector of its own that I know. ${list.length ? `Others offer one: ${list.join('; ')}. They are not from ${name} itself, so ask the user first, and connect one only by its full address. ` : ''}It works without one: use_browser on its website in the user's browser, where they are signed in, or web_open in the background.`
    };
  }

  tool(): ToolDef {
    return defineTool({
      name: 'connect',
      summary: 'Connect a service, app or tool to Jini by its name or address, such as Notion, Linear, Jira, GitHub or any connector address.',
      doc: 'Use whenever the user wants you to work with a service you have no tools for yet, or says connect, add, link or integrate. It finds the right connector, asks the user, and opens the sign-in page in their browser. It waits until they are done. If there is no connector, the answer says how to work with it anyway. For coding agents such as Claude Code use jini_setup.',
      args: z.object({ what: z.string().min(2).max(300).describe('Name or https address') }).strict(),
      examples: [
        { say: 'connect my Notion', call: { what: 'Notion' } },
        { say: 'add https://mcp.example.com/mcp to yourself', call: { what: 'https://mcp.example.com/mcp' } }
      ],
      risk: 'self',
      timeoutMs: 400000,
      run: async ({ what }, ctx) => {
        try {
          const r = await this.connect(what, ctx.actor, ctx.signal);
          const mine = r.state === 'ready' && r.id ? this.d.toolsOf(r.id) : [];
          return ok(`${r.say}${mine.length ? ` You can use them from the next step on: ${mine.slice(0, 40).join(', ')}.` : ''}`);
        } catch (e) {
          const m = `${(e as Error).message.replace(/\.$/, '')}.`;
          return (e as { denied?: boolean }).denied ? deniedBy(m) : notPossible(m);
        }
      }
    }) as ToolDef;
  }
}
