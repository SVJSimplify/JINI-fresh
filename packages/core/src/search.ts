import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * Web search and page reading. Exa and Parallel offer search made for assistants, free to use without
 * a key up to a daily limit; DuckDuckGo's page is the last resort. The first one that answers wins,
 * and every answer says who it came from.
 */

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export interface SearchAnswer {
  by: string;
  results: SearchHit[];
}

export interface SearchKeys {
  exa?: string;
  parallel?: string;
}

type PageFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface SearchOptions {
  webFetch: PageFetch;
  keys?: () => SearchKeys;
  /** Off in tests that bring their own web. */
  services?: boolean;
  /** For tests. */
  serviceFetch?: typeof fetch;
}

export const EXA_URL = 'https://mcp.exa.ai/mcp';
export const PARALLEL_URL = 'https://search.parallel.ai/mcp';
const AGENT = { 'user-agent': 'Mozilla/5.0 (compatible; Jini/0.2)' };
const SERVICE_MS = 15000;
/** A service that just refused is left alone for a while, so every search is not slowed by it. */
const REST_MS = 5 * 60000;

/** Every way to search was tried and none gave an answer. The message says who refused and why. */
export class SearchRefused extends Error {}

export class WebSearch {
  private readonly resting = new Map<string, number>();

  constructor(private readonly opts: SearchOptions) {}

  private services(): { name: string; call: (tool: 'search' | 'read', input: string, limit: number, signal?: AbortSignal) => Promise<string> }[] {
    if (this.opts.services === false) return [];
    const k = this.opts.keys?.() ?? {};
    return [
      {
        name: 'Exa',
        call: (tool, input, limit, signal) => this.ask(EXA_URL, k.exa ? { 'x-api-key': k.exa } : {}, tool === 'search' ? 'web_search_exa' : 'web_fetch_exa', tool === 'search' ? { query: input, numResults: limit } : { urls: [input], maxCharacters: 40000 }, signal)
      },
      {
        name: 'Parallel',
        call: (tool, input, _limit, signal) => this.ask(PARALLEL_URL, k.parallel ? { authorization: `Bearer ${k.parallel}` } : {}, tool === 'search' ? 'web_search' : 'web_fetch', tool === 'search' ? { objective: input, search_queries: [input.slice(0, 200)] } : { urls: [input], full_content: true }, signal)
      }
    ];
  }

  private async ask(url: string, headers: Record<string, string>, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const client = new Client({ name: 'jini', version: '0.1.0' });
    const limit = AbortSignal.any([AbortSignal.timeout(SERVICE_MS), ...(signal ? [signal] : [])]);
    const stop = () => void client.close().catch(() => undefined);
    limit.addEventListener('abort', stop, { once: true });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers }, fetch: this.opts.serviceFetch }));
      const r = (await client.callTool({ name, arguments: args }, undefined, { signal: limit, timeout: SERVICE_MS })) as { isError?: boolean; content?: { type: string; text?: string }[] };
      const text = (r.content ?? []).flatMap((c) => (c.type === 'text' && c.text ? [c.text] : [])).join('\n');
      if (r.isError) throw new Error(text.slice(0, 160) || 'it answered with an error');
      return text;
    } catch (e) {
      if (signal?.aborted) throw e;
      if (limit.aborted) throw new Error('it did not answer in time');
      throw e;
    } finally {
      limit.removeEventListener('abort', stop);
      stop();
    }
  }

  async search(query: string, limit = 5, signal?: AbortSignal): Promise<SearchAnswer> {
    const why: string[] = [];
    let empty: string | undefined;
    for (const s of this.services()) {
      if ((this.resting.get(s.name) ?? 0) > Date.now()) continue;
      try {
        const results = readHits(await s.call('search', query, limit, signal)).slice(0, limit);
        if (results.length) return { by: s.name, results };
        empty = s.name;
      } catch (e) {
        if (signal?.aborted) throw e;
        this.resting.set(s.name, Date.now() + REST_MS);
        why.push(`${s.name}: ${plainReason(e)}`);
      }
    }
    try {
      const results = (await this.duckduckgo(query, signal)).slice(0, limit);
      if (results.length) return { by: 'DuckDuckGo', results };
      empty ??= 'DuckDuckGo';
    } catch (e) {
      if (signal?.aborted) throw e;
      why.push(`DuckDuckGo: ${plainReason(e)}`);
    }
    if (empty) return { by: empty, results: [] };
    throw new SearchRefused(`Web search did not work: ${why.join('; ') || 'no search service answered'}. This is not about the words used, so other words will not help. Adding a free search key in Settings raises the limit.`);
  }

  private async duckduckgo(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
    const res = await this.opts.webFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: AGENT, signal });
    if (!res.ok) throw new Error(`it answered with error ${res.status}`);
    const html = await res.text();
    const hits = parseSearchResults(html);
    // When it takes Jini for a robot it still answers "ok", with a puzzle in place of results.
    if (!hits.length && (res.status === 202 || /anomaly|challenge|bots use DuckDuckGo/i.test(html))) throw new Error('it refused because it took me for a robot');
    return hits;
  }

  /** The text of a page: read directly, and through a service when the page gives nothing that way. */
  async read(url: string, isPrivate: boolean, signal?: AbortSignal): Promise<{ by: string; text: string }> {
    let why = '';
    let thin = '';
    try {
      const res = await this.opts.webFetch(url, { headers: AGENT, signal });
      if (res.ok) {
        const text = pageText(await res.text());
        if (text.length >= 400) return { by: '', text };
        thin = text;
        why = 'the page has no readable text';
      } else why = `the page answered with error ${res.status}`;
    } catch (e) {
      if (signal?.aborted) throw e;
      why = plainReason(e);
      if (/private network/.test(why)) throw e;
    }
    // An address on this PC or the home network is nobody else's business.
    if (!isPrivate) {
      for (const s of this.services()) {
        if ((this.resting.get(s.name) ?? 0) > Date.now()) continue;
        try {
          const text = readPage(await s.call('read', url, 1, signal));
          if (text.length > thin.length) return { by: s.name, text };
        } catch (e) {
          if (signal?.aborted) throw e;
        }
      }
    }
    if (thin) return { by: '', text: thin };
    throw new Error(why);
  }
}

function plainReason(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  if (/\b429\b|rate.?limit|quota|too many/i.test(m)) return 'the free limit is used up for now';
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden/i.test(m)) return 'it refused the request';
  if (/fetch failed|ENOTFOUND|ECONN|network/i.test(m)) return 'it could not be reached';
  return m.replace(/\s+/g, ' ').slice(0, 160);
}

const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Results as the services write them: JSON, or blocks that start with "Title:". */
export function readHits(text: string): SearchHit[] {
  try {
    const j = JSON.parse(text) as { results?: Record<string, unknown>[] };
    if (Array.isArray(j.results))
      return j.results.flatMap((r) => {
        const url = String(r.url ?? '');
        const body = Array.isArray(r.excerpts) ? r.excerpts.join(' ') : Array.isArray(r.highlights) ? r.highlights.join(' ') : (r.text ?? r.snippet ?? r.summary);
        return /^https?:/.test(url) ? [{ title: oneLine(r.title) || url, url, snippet: oneLine(body) }] : [];
      });
  } catch {
    // Not JSON.
  }
  return text
    .split(/^(?=Title:)/m)
    .flatMap((block) => {
      const url = /^(?:URL|Link):\s*(https?:\S+)/m.exec(block)?.[1];
      if (!url) return [];
      const title = /^Title:\s*(.+)$/m.exec(block)?.[1] ?? url;
      const body = block.replace(/^(Title|URL|Link|Published( Date)?|Author|ID|Score|Image|Favicon):.*$/gm, '').replace(/^(Text|Highlights|Summary|Content):/gm, '');
      return [{ title: oneLine(title), url, snippet: oneLine(body.replace(/^-{3,}$/gm, '')) }];
    });
}

function readPage(text: string): string {
  try {
    const j = JSON.parse(text) as { results?: Record<string, unknown>[] };
    const r = j.results?.[0];
    if (r) return oneLine(r.full_content ?? r.text ?? (Array.isArray(r.excerpts) ? r.excerpts.join('\n') : ''));
  } catch {
    // Not JSON.
  }
  return text.trim();
}

const ENTITY: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const entities = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d: string, h: string, n: string) => (d || h ? String.fromCodePoint(Math.min(0x10ffff, parseInt(d ?? h, d ? 10 : 16))) : (ENTITY[n?.toLowerCase()] ?? m)));

export function htmlToText(html: string): string {
  return entities(html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Like htmlToText, without the menus and footers that would fill the first part a model reads. */
export function pageText(html: string): string {
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(html)?.[2] ?? '';
  for (const part of [main, html]) {
    const text = part
      .replace(/<(script|style|noscript|nav|header|footer|aside|svg|form|button)\b[\s\S]*?<\/\1>/gi, ' ')
      .split(/<\/?(?:p|div|li|ul|ol|table|tr|h[1-6]|section|br|dd|dt|blockquote|pre)\b[^>]*>/i)
      .flatMap((b) => {
        const all = htmlToText(b);
        const links = [...b.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].reduce((n, m) => n + htmlToText(m[1]!).length, 0);
        // A line that is nothing but a link is a menu.
        return all && links < all.length * 0.8 ? [all] : [];
      })
      .join('\n');
    if (text.length > 400) return text;
  }
  return htmlToText(html);
}

export function parseSearchResults(html: string): SearchHit[] {
  const out: SearchHit[] = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>(?:(?:(?!class="result__a")[\s\S])*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 8) {
    let url = m[1]!.replace(/&amp;/g, '&');
    const u = /[?&]uddg=([^&]+)/.exec(url);
    if (u) url = decodeURIComponent(u[1]!);
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    out.push({ title: htmlToText(m[2]!), url, snippet: htmlToText(m[3] ?? '') });
  }
  return out;
}

/** What the model gets: every result, each short enough that all of them fit. */
export function hitList(a: SearchAnswer, each = 420): string {
  return a.results.map((r, i) => `${i + 1}. ${r.title.slice(0, 140)}\n   ${r.url}\n   ${r.snippet.length > each ? `${r.snippet.slice(0, each)}…` : r.snippet}`).join('\n');
}
