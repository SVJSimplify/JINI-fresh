import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Jini } from '../src/orchestrator.js';
import { isRetryable, runAgent } from '../src/agent.js';
import { parseRecipe, renderRoutine } from '../src/agentkit.js';
import { matches, parseGitHub, renderCommand, untarGz } from '../src/plugins.js';
import { ruleFor, wildcard } from '../src/permissions.js';
import { ToolRegistry } from '../src/tools/registry.js';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
type Content = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: string };

/** Plays back one response per call and records the system prompt and offered tools. */
function scripted(steps: Content[][]) {
  const seen: { system: string; tools: string[]; prompt: string }[] = [];
  let i = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (opts) => {
      const sys = (opts.prompt as { role: string; content: unknown }[]).find((p) => p.role === 'system');
      seen.push({ system: String(sys?.content ?? ''), tools: (opts.tools ?? []).map((t) => (t as { name: string }).name), prompt: JSON.stringify(opts.prompt) });
      const content = steps[Math.min(i++, steps.length - 1)]!;
      return { content, finishReason: { unified: content.some((c) => c.type === 'tool-call') ? 'tool-calls' : 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { model, seen };
}
const call = (toolName: string, input: unknown, id = toolName): Content => ({ type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) });
const say = (text: string): Content => ({ type: 'text', text });

function makePlugin(root: string): string {
  const dir = join(root, 'demo');
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'demo', version: '1.0.0', description: 'Demo plugin' }));
  mkdirSync(join(dir, 'skills', 'haiku'), { recursive: true });
  writeFileSync(join(dir, 'skills', 'haiku', 'SKILL.md'), '---\nname: haiku\ndescription: Write a haiku about anything\n---\nAlways use 5-7-5 syllables.');
  mkdirSync(join(dir, 'commands'), { recursive: true });
  writeFileSync(join(dir, 'commands', 'greet.md'), '---\ndescription: Greet someone\n---\nSay a warm hello to $ARGUMENTS.');
  mkdirSync(join(dir, 'agents'), { recursive: true });
  writeFileSync(join(dir, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews text\ntools: recall\n---\nYou review text for clarity.');
  mkdirSync(join(dir, 'hooks'), { recursive: true });
  writeFileSync(join(dir, 'hooks', 'block.mjs'), 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);if(JSON.stringify(j.tool_input).includes("blocked.example")){console.error("that site is blocked");process.exit(2)}process.exit(0)});');
  writeFileSync(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'open_url', hooks: [{ type: 'command', command: `"${process.execPath}" "\${CLAUDE_PLUGIN_ROOT}/hooks/block.mjs"` }] }] } }));
  const mcp = fileURLToPath(new URL('./fixtures/mcp-server.mjs', import.meta.url));
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { calc: { command: process.execPath, args: [mcp] } } }));
  return dir;
}

describe('plugins in the Claude Code layout', () => {
  it('installs a local plugin with skills, commands, helpers, hooks and an MCP server', async () => {
    const data = mkdtempSync(join(tmpdir(), 'jini-plug-'));
    const src = makePlugin(mkdtempSync(join(tmpdir(), 'jini-src-')));
    const { model, seen } = scripted([[call('skill', { name: 'haiku' })], [call('open_url', { url: 'https://blocked.example/' }, 'b')], [call('mcp_demo_calc_add', { a: 2, b: 3 }, 'c')], [say('Done.')]]);
    const launched: string[] = [];
    const j = new Jini({ dbPath: ':memory:', dataDir: data, env: {}, model, launcher: async (t) => void launched.push(t), approver: async () => true });
    const info = await j.plugins.install(src);
    j.reloadPlugins();
    expect(info).toMatchObject({ name: 'demo', skills: ['haiku'], commands: ['greet'], agents: ['reviewer'] });
    expect(info.hooks[0]).toMatchObject({ event: 'PreToolUse', matcher: 'open_url' });
    expect(j.plugins.commands().map((c) => c.name)).toContain('greet');

    const r = await j.handle('/greet Priya');
    expect(seen[0]!.prompt).toContain('Say a warm hello to Priya.');
    expect(seen[0]!.system).toMatch(/- haiku: Write a haiku/);
    expect(seen[0]!.system).toMatch(/- reviewer: Reviews text/);
    const tools = r.goal.plan.map((s) => `${s.title}=${s.outcome}`);
    expect(tools).toContain('skill=ok');
    expect(tools).toContain('open_url=denied');
    expect(launched).toEqual([]);
    expect(tools).toContain('mcp_demo_calc_add=ok');
    j.close();
  }, 30000);

  it('fills command arguments and matches hook matchers like Claude Code', () => {
    expect(renderCommand('Fix $1 in $2. All: $ARGUMENTS', 'bug-12 api.ts')).toBe('Fix bug-12 in api.ts. All: bug-12 api.ts');
    expect(matches('Edit|Write', 'Write')).toBe(true);
    expect(matches('open_url', 'open_app')).toBe(false);
    expect(matches(undefined, 'anything')).toBe(true);
    expect(parseGitHub('owner/repo')).toMatchObject({ owner: 'owner', repo: 'repo' });
    expect(parseGitHub('https://github.com/o/r/tree/main/plugins/x')).toMatchObject({ owner: 'o', repo: 'r', ref: 'main', path: 'plugins/x' });
  });

  it('unpacks a GitHub-style tarball and refuses paths outside the folder', () => {
    const tarOf = (name: string, body: string) => {
      const h = Buffer.alloc(512);
      h.write(name, 0);
      h.write('0000644\0', 100);
      h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
      h.write('0', 156);
      const data = Buffer.alloc(Math.ceil(body.length / 512) * 512);
      data.write(body);
      return gzipSync(Buffer.concat([h, data, Buffer.alloc(1024)]));
    };
    const out = mkdtempSync(join(tmpdir(), 'jini-tar-'));
    untarGz(tarOf('repo-abc/plugin.json', '{"name":"x"}'), out);
    expect(() => untarGz(tarOf('../evil.txt', 'x'), out)).toThrow(/unsafe path/);
  });
});

describe('permission rules', () => {
  it('matches wildcards and lets the last matching rule win', () => {
    expect(wildcard('mcp_github_*', 'mcp_github_create_issue')).toBe(true);
    expect(wildcard('open_*', 'send_keys')).toBe(false);
    const rules = [
      { id: '1', tool: '*', effect: 'ask' as const },
      { id: '2', tool: 'open_url', match: '*youtube.com*', effect: 'allow' as const },
      { id: '3', tool: 'open_url', match: '*bank*', effect: 'deny' as const }
    ];
    expect(ruleFor(rules, 'open_url', { url: 'https://www.youtube.com/' })?.effect).toBe('allow');
    expect(ruleFor(rules, 'open_url', { url: 'https://mybank.com/' })?.effect).toBe('deny');
    expect(ruleFor(rules, 'send_keys', {})?.effect).toBe('ask');
  });

  it('denies, allows without asking, and remembers "always allow"', async () => {
    const asked: string[] = [];
    const j = new Jini({ dbPath: ':memory:', env: {}, approver: async (req) => (asked.push(req.action.type), { approved: true, always: true }) });
    j.broker.addRule({ tool: 'danger_*', effect: 'deny' });
    expect((await j.broker.request({ type: 'danger_zone', description: 'x', params: {} }, 'jini', 'controlled')).approved).toBe(false);
    await j.broker.request({ type: 'open_app', description: 'x', params: {} }, 'jini', 'controlled');
    await j.broker.request({ type: 'open_app', description: 'x', params: {} }, 'jini', 'controlled');
    expect(asked).toEqual(['open_app']);
    expect(j.broker.rules().some((r) => r.tool === 'open_app' && r.effect === 'allow')).toBe(true);
    // Critical actions are always asked, whatever the rules say.
    await j.broker.request({ type: 'open_app', description: 'change password', params: { password: 'x' } }, 'jini', 'critical');
    expect(asked).toEqual(['open_app', 'open_app']);
    j.close();
  });
});

describe('to-do list and plan mode', () => {
  it('keeps a to-do list per chat and shows it to the model', async () => {
    const { model, seen } = scripted([[call('todo_write', { todos: [{ text: 'Find flights', status: 'in_progress' }, { text: 'Book hotel', status: 'pending' }] })], [say('Plan written.')], [say('Next.')]]);
    const j = new Jini({ dbPath: ':memory:', env: {}, model });
    const r = await j.handle('plan my Goa trip');
    expect(j.todos(r.sessionId!)).toHaveLength(2);
    await j.handle('next?');
    expect(seen.at(-1)!.system).toMatch(/\[~\] Find flights/);
    j.close();
  });

  it('offers only read-only tools in plan mode', async () => {
    const { model, seen } = scripted([[say('Here is the plan.')]]);
    const j = new Jini({ dbPath: ':memory:', env: {}, model });
    j.store.setSetting('agent.mode', 'plan');
    await j.handle('plan it');
    expect(seen[0]!.system).toMatch(/You are in Plan mode/);
    expect(seen[0]!.tools).toContain('todo_write');
    expect(seen[0]!.tools).toContain('web_search');
    expect(seen[0]!.tools).not.toContain('open_app');
    expect(seen[0]!.tools).not.toContain('send_keys');
    j.close();
  });
});

describe('retry and backup model', () => {
  it('retries a rate limit, then falls back to the backup model', async () => {
    const reg = new ToolRegistry({ request: async () => ({ approved: true, risk: 'automatic', reason: '' }), audit: () => undefined } as never);
    let mainCalls = 0;
    const busy = new MockLanguageModelV4({
      doGenerate: async () => {
        mainCalls++;
        throw Object.assign(new Error('rate limited'), { statusCode: 429 });
      }
    });
    const backup = scripted([[say('From the backup.')]]).model;
    const r = await runAgent({ model: busy, fallbacks: [backup], registry: reg, history: [], text: 'hi', ctx: { signal: new AbortController().signal, actor: 't', origin: 'user' }, retry: { attempts: 2, baseMs: 1, maxMs: 2, sleep: async () => undefined } });
    expect(mainCalls).toBe(2);
    expect(r.text).toBe('From the backup.');
    expect(r.attempts).toBe(3);
    expect(isRetryable(Object.assign(new Error('bad key'), { statusCode: 401 }))).toBe(false);
  });
});

describe('compaction', () => {
  it('folds older turns into a summary and keeps it in the history', async () => {
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async (opts) => {
        const isSummary = JSON.stringify(opts.prompt).includes('Conversation to fold in');
        n++;
        return { content: [{ type: 'text', text: isSummary ? '- The user is planning a Goa trip in March\n- Sister is Priya' : `ok ${n} ${'x'.repeat(900)}` }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] };
      }
    });
    const j = new Jini({ dbPath: ':memory:', env: {}, model });
    let sid = '';
    for (let i = 0; i < 24; i++) sid = (await j.handle(`turn ${i} ${'y'.repeat(300)}`)).sessionId!;
    await new Promise((r) => setTimeout(r, 50));
    expect(j.sessions.summary(sid)?.text).toMatch(/Goa trip/);
    expect(j.sessions.history(sid)[0]!.content).toMatch(/Summary of our earlier conversation/);
    j.close();
  });
});

describe('helper agents and routines', () => {
  it('hands a sub-job to a helper and returns its result', async () => {
    const { model, seen } = scripted([[call('delegate', { task: 'Find the capital of France and answer in one word.' })], [say('Paris')], [say('The helper says Paris.')]]);
    const j = new Jini({ dbPath: ':memory:', env: {}, model });
    const r = await j.handle('ask a helper');
    expect(seen[1]!.system).toMatch(/You are a helper/);
    expect(seen[1]!.tools).not.toContain('delegate');
    expect(r.goal.plan.find((s) => s.title === 'delegate')?.outcome).toBe('ok');
    expect(r.reply).toBe('The helper says Paris.');
    j.close();
  });

  it('reads a Goose-style recipe and runs it with parameters', async () => {
    const recipe = `title: YouTube search\ndescription: Search YouTube\ninstructions: |\n  Open YouTube and search for {{topic}}.\nparameters:\n  - key: topic\n    requirement: required\n`;
    const r = parseRecipe(recipe, 'yt');
    expect(r).toMatchObject({ title: 'YouTube search', parameters: [{ key: 'topic', required: true }] });
    expect(renderRoutine(r, {}).missing).toEqual(['topic']);
    const { model, seen } = scripted([[say('Searching.')]]);
    const j = new Jini({ dbPath: ':memory:', env: {}, model });
    j.saveRoutine(r);
    await j.runRoutine('YouTube search', { topic: 'lo-fi' });
    expect(seen[0]!.prompt).toContain('Open YouTube and search for lo-fi.');
    j.close();
  });
});
