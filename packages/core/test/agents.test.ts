import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { McpManager } from '../src/mcp.js';
import { Jini, shortList } from '../src/orchestrator.js';
import { PluginManager } from '../src/plugins.js';
import { RunLog } from '../src/runs.js';
import { Store } from '../src/store.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
type C = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: string };
const call = (toolName: string, input: unknown, id = toolName): C[] => [{ type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) }];
function scripted(steps: (C[] | string)[]) {
  const seen: string[] = [];
  let i = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (o) => {
      seen.push(JSON.stringify(o.prompt));
      const s = steps[Math.min(i++, steps.length - 1)]!;
      const content: C[] = typeof s === 'string' ? [{ type: 'text', text: s }] : s;
      return { content, finishReason: { unified: content.some((c) => c.type === 'tool-call') ? 'tool-calls' : 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { model, seen };
}
const web = { launcher: async () => undefined, webFetch: async () => ({ ok: true, status: 200, text: async () => '' }) };

describe("the user's own agents", () => {
  it('are known to the model, do the work they are given, and it is kept', async () => {
    const { model, seen } = scripted([
      call('delegate', { task: 'Find three competitors of Acme and list them.', helper: 'Scout' }),
      call('recall', { query: 'acme' }, 'inner'),
      'Acme competes with Bolt, Crux and Dyna.',
      'Scout found Bolt, Crux and Dyna.'
    ]);
    const j = new Jini({ dbPath: ':memory:', env: {}, model, ...web });
    const scout = j.workforce.create({ name: 'Scout', role: 'Research competitors', instructions: 'Answer with a short list.' });
    const s = j.newSession();
    const r = await j.handle('ask Scout who competes with Acme', { sessionId: s.id });
    expect(seen[0]).toContain('- Scout: Research competitors (free)');
    expect(seen[1]).toContain('Your name is Scout');
    expect(seen[1]).toContain('Answer with a short list.');
    expect(r.reply).toBe('Scout found Bolt, Crux and Dyna.');
    expect(j.workforce.get(scout.id)).toMatchObject({ status: 'idle', stats: { done: 1, failed: 0 } });
    expect(j.runs.of(scout.id)).toEqual([expect.objectContaining({ status: 'done', result: expect.stringContaining('Bolt'), sessionId: s.id, steps: [expect.objectContaining({ tool: 'recall', status: 'ok' })] })]);
    expect(j.fabric.about(`agent:${scout.id}`)!.ties).toContainEqual(expect.objectContaining({ rel: 'gave work to', id: `chat:${s.id}` }));
    expect(j.fabric.recall('scout').join()).toContain('Bolt, Crux');
    const list = await j.tools.call('list_agents', {}, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
    expect(list.message).toMatch(/Scout: Research competitors\. Free, 1 done, 0 failed\. Last: Find three/);
    j.close();
  });

  it('count a failure as one, and are found by part of the name', async () => {
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        n++;
        if (n === 2) throw Object.assign(new Error('bad key'), { statusCode: 401 });
        const content: C[] = n === 1 ? call('delegate', { task: 'Track the open invoices.', helper: 'the invoice agent' }) : [{ type: 'text', text: 'It did not work.' }];
        return { content, finishReason: { unified: n === 1 ? 'tool-calls' : 'stop', raw: undefined }, usage, warnings: [] };
      }
    });
    const j = new Jini({ dbPath: ':memory:', env: {}, model, ...web });
    const a = j.workforce.create({ name: 'Invoice Agent', role: 'Invoices' });
    await j.handle('invoices please');
    expect(j.workforce.get(a.id)!.stats).toEqual({ done: 0, failed: 1 });
    expect(j.runs.of(a.id)[0]).toMatchObject({ status: 'failed', result: expect.stringContaining('bad key') });
    j.close();
  });

  it('can be changed and removed, with their work', async () => {
    const j = new Jini({ dbPath: ':memory:', env: {}, ...web });
    const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user' as const };
    await j.tools.call('create_agent', { name: 'Scout', role: 'Research' }, ctx);
    expect((await j.tools.call('create_agent', { name: 'scout', role: 'Other' }, ctx)).status).toBe('not_possible');
    expect((await j.tools.call('update_agent', { name: 'Scout', new_name: 'Penny', role: 'Prices' }, ctx)).message).toContain('now called Penny: Prices');
    const id = j.workforce.findByName('Penny')!.id;
    j.runs.end(j.runs.start(id, 'Penny', 'x').id, 'done', 'y');
    expect(j.removeAgent(id)).toBe(true);
    expect(j.runs.of(id)).toEqual([]);
    j.close();
  });

  it('work that was cut off by closing Jini is not shown as running', () => {
    const db = new Store(':memory:').db;
    const a = new RunLog(db);
    const r = a.start('x', 'X', 'task');
    a.step(r.id, '1', { what: 'recall', status: 'running' });
    expect(new RunLog(db).get(r.id)).toMatchObject({ status: 'stopped', steps: [{ status: 'cancelled' }] });
  });
});

describe('plugins in the wild', () => {
  const plug = (files: Record<string, unknown>) => {
    const dir = mkdtempSync(join(tmpdir(), 'plug-'));
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(join(dir, f, '..'), { recursive: true });
      writeFileSync(join(dir, f), typeof body === 'string' ? body : JSON.stringify(body));
    }
    return dir;
  };
  const manager = (values: Record<string, string> = {}) => {
    const mcp = new McpManager();
    const said: string[] = [];
    let state = {};
    const m = new PluginManager({ dir: mkdtempSync(join(tmpdir(), 'plugs-')), mcp, getState: () => state, setState: (s) => void (state = s), values: () => values, env: {}, approve: async (s) => (said.push(s), true) });
    return { m, mcp, said };
  };

  it('reads servers written flat, and waits for the key they need', async () => {
    const dir = plug({ '.claude-plugin/plugin.json': { name: 'github' }, '.mcp.json': { github: { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${GH_TOKEN}' } }, local: { command: 'npx', args: ['-y', 'x', '--port=${PORT:-81}'] } } });
    const a = manager();
    const info = await a.m.install(dir);
    expect(info.mcp.map((x) => [x.id, x.needs])).toEqual([['plugin_github_github', ['GH_TOKEN']], ['plugin_github_local', []]]);
    expect(a.said[0]).toContain('you will be asked for GH_TOKEN');
    expect(a.mcp.list().map((x) => x.id)).toEqual(['plugin_github_local']);
    const b = manager({ GH_TOKEN: 'secret1' });
    const i2 = await b.m.install(dir);
    expect(b.mcp.list()).toHaveLength(2);
    expect(JSON.stringify(i2) + b.said.join()).not.toContain('secret1');
  });

  it('reads the file named in plugin.json, but not one outside the plugin', async () => {
    const ok = await manager().m.install(plug({ '.claude-plugin/plugin.json': { name: 'a', mcpServers: './conf/servers.json' }, 'conf/servers.json': { linear: { url: 'https://mcp.linear.app/mcp' } } }));
    expect(ok.mcp.map((x) => x.id)).toEqual(['plugin_a_linear']);
    await expect(manager().m.install(plug({ '.claude-plugin/plugin.json': { name: 'b', mcpServers: '../../../etc/passwd' } }))).rejects.toThrow('nothing in it Jini can use');
  });

  it('says why a language server plugin is no use here, before asking anything', async () => {
    const a = manager();
    await expect(a.m.install(plug({ '.claude-plugin/plugin.json': { name: 'gopls-lsp', lspServers: {} } }))).rejects.toThrow('language server for code editors');
    expect(a.said).toEqual([]);
  });

  it('keeps long lists in a fixed amount of room, with every name', () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ name: `skill-${i}`, about: 'does a thing with many words '.repeat(10) }));
    const t = shortList(items, 3000);
    expect(t.length).toBeLessThan(3300);
    expect(t).toContain('skill-59');
    expect(shortList(items.slice(0, 3), 3000)).toContain('many words');
  });

  it('a service that wants a sign-in is never shown as connected', async () => {
    const { createServer } = await import('node:http');
    const s = createServer((_q, r) => void r.writeHead(401, { 'www-authenticate': 'Bearer' }).end('unauthorized'));
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const mcp = new McpManager();
    mcp.add({ id: 'x', transport: 'http', url: `http://127.0.0.1:${(s.address() as { port: number }).port}/mcp`, authorized: ['jini'] });
    expect(await mcp.health('x')).toMatchObject({ connected: false, needsSignIn: true, error: 'needs sign-in, not supported yet' });
    expect(mcp.list()[0]!.connected).toBe(false);
    s.close();
  });
});
