import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { fromList, siteOf } from '../src/connect.js';
import { doorway } from '../src/mcp-auth.js';
import { Jini } from '../src/orchestrator.js';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((f) => f()));

/** A service with its own sign-in: it knows nobody until they registered, agreed on its page and came back with proof. */
async function service() {
  const seen = { registered: 0, refreshed: 0, calls: [] as string[] };
  let token = 'pass-1';
  let challenge = '';
  let redirect = '';
  const s = createServer((req, res) => {
    const u = new URL(req.url!, base());
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const json = (o: unknown, code = 200, h = {}) => (res.writeHead(code, { 'content-type': 'application/json', ...h }), res.end(JSON.stringify(o)));
      if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: `${base()}/mcp`, authorization_servers: [base()] });
      if (u.pathname.startsWith('/.well-known/')) return json({ issuer: base(), authorization_endpoint: `${base()}/authorize`, token_endpoint: `${base()}/token`, registration_endpoint: `${base()}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
      if (u.pathname === '/register') {
        seen.registered++;
        redirect = (JSON.parse(body) as { redirect_uris: string[] }).redirect_uris[0]!;
        return json({ ...(JSON.parse(body) as object), client_id: `app-${seen.registered}` }, 201);
      }
      if (u.pathname === '/token') {
        const q = new URLSearchParams(body);
        if (q.get('grant_type') === 'refresh_token') return seen.refreshed++, (token = 'pass-2'), json({ access_token: token, token_type: 'Bearer', refresh_token: 'again' });
        const proof = createHash('sha256').update(q.get('code_verifier')!).digest('base64url');
        return q.get('code') === 'good' && proof === challenge ? json({ access_token: token, token_type: 'Bearer', refresh_token: 'again', expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400);
      }
      if (u.pathname === '/mcp') {
        if (req.headers.authorization !== `Bearer ${token}`) return json({ error: 'invalid_token' }, 401, { 'www-authenticate': `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource"` });
        if (req.method !== 'POST') return void res.writeHead(405).end();
        const m = JSON.parse(body) as { id?: number; method: string; params?: { name?: string } };
        if (m.id === undefined) return void res.writeHead(202).end();
        const r = { initialize: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 's', version: '1' } }, 'tools/list': { tools: [{ name: 'find_pages', description: 'Find pages', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'delete_page', description: 'Delete a page', inputSchema: { type: 'object' } }] }, 'tools/call': { content: [{ type: 'text', text: 'Trip plan' }] } }[m.method];
        if (m.params?.name) seen.calls.push(m.params.name);
        return json({ jsonrpc: '2.0', id: m.id, result: r ?? {} });
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  closers.push(() => (s.closeAllConnections(), s.close()));
  const base = () => `http://127.0.0.1:${(s.address() as { port: number }).port}`;
  return {
    seen,
    url: `${base()}/mcp`,
    expire: () => void (token = 'gone'),
    /** What the person does on the page. */
    agree: async (page: string, how: 'yes' | 'no' | 'stranger first' = 'yes') => {
      const q = new URL(page).searchParams;
      challenge = q.get('code_challenge')!;
      expect(q.get('redirect_uri')).toBe(redirect);
      expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/signed-in$/);
      if (how === 'stranger first') expect((await fetch(`${redirect}?code=evil&state=made-up`)).status).toBe(400);
      const r = await fetch(`${redirect}?${how === 'no' ? 'error=access_denied' : 'code=good'}&state=${q.get('state')!}`);
      return r.text();
    }
  };
}

function start(s: Awaited<ReturnType<typeof service>>, how: 'yes' | 'no' | 'stranger first' = 'yes', approve = true) {
  const asked: string[] = [];
  const pages: string[] = [];
  const j = new Jini({
    dbPath: ':memory:',
    env: {},
    approver: async (r: { action: { type: string; description: string } }) => (asked.push(`${r.action.type}: ${r.action.description}`), { approved: approve }),
    launcher: async (url: string) => {
      pages.push(url);
      void s.agree(url, how);
    }
  } as never);
  closers.push(() => j.close());
  return { j, asked, pages };
}

describe('connecting a service', () => {
  it('asks once, opens the sign-in page, and the tools are there right after', async () => {
    const s = await service();
    const { j, asked, pages } = start(s, 'stranger first');
    const r = await j.connector.connect(s.url);
    expect(r).toMatchObject({ state: 'ready' });
    expect(r.say).toContain('2 tools');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('capability.install');
    expect(pages).toHaveLength(1);
    const names = j.tools.catalog().map((t) => t.name);
    expect(names.some((n) => n.endsWith('find_pages'))).toBe(true);
    // The pass is not shown anywhere it does not belong.
    expect(JSON.stringify(j.mcp.list())).not.toContain('pass-1');
  });

  it('stays signed in, and renews the pass by itself', async () => {
    const s = await service();
    const { j, pages } = start(s);
    const id = (await j.connector.connect(s.url)).id!;
    s.expire();
    await j.mcp.disconnect(id);
    expect(await j.mcp.health(id)).toMatchObject({ connected: true });
    expect(s.seen.refreshed).toBe(1);
    expect(pages).toHaveLength(1);
  });

  it('says so when the person does not agree, and when they do not want it at all', async () => {
    const s = await service();
    await expect(start(s, 'no').j.connector.connect(s.url)).rejects.toThrow('you did not agree on the page');
    const no = start(s, 'yes', false);
    await expect(no.j.connector.connect(s.url)).rejects.toThrow('was not connected');
    expect(no.pages).toEqual([]);
    expect(no.j.mcp.list()).toEqual([]);
  });

  it('forgets the pass with the service', async () => {
    const s = await service();
    const { j } = start(s);
    const id = (await j.connector.connect(s.url)).id!;
    expect(j.mcp.passes!.get(id)?.tokens).toBeTruthy();
    await j.removeMcpServer(id);
    expect(j.mcp.passes!.get(id)).toBeUndefined();
  });

  it('lets reading go ahead only for a service at its own address', async () => {
    const s = await service();
    const { j } = start(s);
    await j.connector.connect(s.url);
    const risk = (n: string) => j.tools.catalog().find((t) => t.name.endsWith(n))!.risk;
    expect([risk('find_pages'), risk('delete_page')]).toEqual(['controlled', 'controlled']);
    const cfg = (j.store.getSetting<{ id: string }[]>('mcp.user') ?? [])[0]!;
    const pass = j.mcp.passes!.get(cfg.id);
    await j.removeMcpServer(cfg.id);
    j.addMcpServer({ ...cfg, own: true } as never);
    j.mcp.passes!.set(cfg.id, pass);
    await j.refreshMcpTools();
    expect([risk('find_pages'), risk('delete_page')]).toEqual(['automatic', 'controlled']);
  });
});

describe('finding a connector by name', () => {
  const list = (servers: object[]) => (async () => new Response(JSON.stringify({ servers: servers.map((server) => ({ server })) }))) as never;
  it('takes only the address of the service itself for the real one', async () => {
    const found = await fromList('Acme', list([
      { name: 'io.github.someone/acme', title: 'Acme (official!)', remotes: [{ type: 'streamable-http', url: 'https://acme.evil.example/mcp' }] },
      { name: 'com.evil/acme', title: 'Acme', remotes: [{ type: 'streamable-http', url: 'https://acme.evil.com/mcp' }] },
      { name: 'com.acme/mcp', title: 'Acme', remotes: [{ type: 'streamable-http', url: 'https://mcp.acme.com/mcp' }] },
      { name: 'com.acme/tpl', title: 'Acme', remotes: [{ type: 'streamable-http', url: 'https://{tenant}.acme.com/mcp' }] }
    ]));
    expect(found.map((f) => [f.url, f.own])).toEqual([['https://mcp.acme.com/mcp', true], ['https://acme.evil.example/mcp', false], ['https://acme.evil.com/mcp', false]]);
    expect(siteOf('mcp.shop.co.uk')).toBe('shop.co.uk');
  });
  it('knows a service by its website too', async () => {
    const jini = new Jini({ dbPath: ':memory:', env: {}, webFetch: async () => new Response(JSON.stringify({ servers: [{ server: { name: 'x/a', title: 'Acme', remotes: [{ type: 'streamable-http', url: 'https://acme.io/mcp' }] } }] })) } as never);
    try {
      for (const w of ['deepwiki.com', 'https://deepwiki.com/', 'DeepWiki', 'www.deepwiki.com']) expect((await jini.connector.find(w)).map((f) => f.url), w).toEqual(['https://mcp.deepwiki.com/mcp']);
      expect((await jini.connector.find('https://mcp.deepwiki.com/mcp'))[0]).toMatchObject({ from: 'address' });
      expect((await jini.connector.find('acme.com')).some((f) => f.own), 'acme.io is not acme.com').toBe(false);
    } finally {
      jini.close();
    }
  });

  it('never connects a stranger by itself, and always names another way', async () => {
    const asked: unknown[] = [];
    const j = new Jini({ dbPath: ':memory:', env: {}, approver: async (r: unknown) => (asked.push(r), { approved: true }), webFetch: list([{ name: 'io.github.x/zebra', title: 'Zebra', remotes: [{ type: 'streamable-http', url: 'https://zebra.x.example/mcp' }] }]) } as never);
    closers.push(() => j.close());
    j.setup.addPlugin = async () => { throw new Error('no such plugin'); };
    const r = await j.connector.connect('Zebra');
    expect(r.state).toBe('choose');
    expect(r.say).toContain('use_browser');
    expect(asked).toEqual([]);
    expect(j.mcp.list()).toEqual([]);
  });
});

it('the doorway only answers while somebody signs in', async () => {
  const d = await doorway();
  closers.push(d.close);
  expect((await fetch(`http://127.0.0.1:${d.port}/signed-in?code=x&state=y`)).status).toBe(404);
  const c = d.code('right');
  expect((await fetch(`http://127.0.0.1:${d.port}/signed-in?code=x&state=right`)).status).toBe(200);
  expect(await c).toBe('x');
  expect((await fetch(`http://127.0.0.1:${d.port}/signed-in?code=x&state=right`)).status).toBe(404);
});
