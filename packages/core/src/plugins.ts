/**
 * Plugins in the Claude Code plugin layout, so existing plugins work in Jini as they are.
 *
 *   my-plugin/
 *     .claude-plugin/plugin.json   name, version, description (also accepted at the root)
 *     skills/<skill>/SKILL.md      skills the model can load on demand
 *     commands/<name>.md           slash commands; $ARGUMENTS, $1..$9 are filled in
 *     agents/<name>.md             helper agents (frontmatter: name, description, tools)
 *     hooks/hooks.json             PreToolUse, PostToolUse, UserPromptSubmit, SessionStart
 *     .mcp.json                    MCP servers; ${CLAUDE_PLUGIN_ROOT} points at the plugin
 *
 * A marketplace is a repo with .claude-plugin/marketplace.json listing plugins and where
 * each one lives. Installing asks for approval and lists every command the plugin would run.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { McpManager, McpServerConfig } from './mcp.js';
import { parseFrontmatter } from './skills.js';

export interface PluginManifest {
  name: string;
  version?: string;
  description?: string;
  author?: { name?: string } | string;
}

export interface PluginCommand {
  name: string;
  plugin: string;
  description: string;
  argumentHint?: string;
  body: string;
}

export interface PluginAgent {
  name: string;
  plugin: string;
  description: string;
  tools?: string[];
  prompt: string;
}

export type HookEvent = 'PreToolUse' | 'PostToolUse' | 'UserPromptSubmit' | 'SessionStart' | 'Stop';
interface HookCommand {
  type: 'command';
  command: string;
  timeout?: number;
}
interface HookGroup {
  matcher?: string;
  hooks: HookCommand[];
}

export interface PluginInfo {
  name: string;
  version?: string;
  description?: string;
  enabled: boolean;
  source: string;
  dir: string;
  skills: string[];
  commands: string[];
  agents: string[];
  hooks: { event: HookEvent; matcher?: string; command: string }[];
  /** `needs`: values the user has to give before the server can start, such as an API key. */
  mcp: { id: string; summary: string; needs: string[] }[];
}

export interface HookResult {
  blocked: boolean;
  reason?: string;
  context?: string;
}

interface State {
  [name: string]: { enabled: boolean; source: string };
}

interface Deps {
  dir: string;
  mcp: McpManager;
  getState: () => State | undefined;
  setState: (s: State) => void;
  /** Values the user gave for a plugin's ${NAME} placeholders. */
  values?: (plugin: string) => Record<string, string>;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Ask the user before anything is installed. Gets a plain-language summary. */
  approve: (summary: string) => Promise<boolean>;
}

const HOOK_EVENTS: HookEvent[] = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SessionStart', 'Stop'];

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

function walk(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p, ext));
    else if (e.endsWith(ext)) out.push(p);
  }
  return out;
}

/** Fill $ARGUMENTS and $1..$9 the way Claude Code commands expect. */
export function renderCommand(body: string, args: string): string {
  const parts = args.trim() ? args.trim().split(/\s+/) : [];
  let out = body.replace(/\$ARGUMENTS/g, args.trim());
  for (let i = 9; i >= 1; i--) out = out.replace(new RegExp(`\\$${i}`, 'g'), parts[i - 1] ?? '');
  return out;
}

/** Claude Code matchers are tool names or a regex like "Edit|Write"; "*" or empty matches all. */
export function matches(matcher: string | undefined, tool: string): boolean {
  if (!matcher || matcher === '*') return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test(tool);
  } catch {
    return matcher === tool;
  }
}

/** Minimal reader for the .tar.gz archives GitHub serves (ustar, pax and GNU long names). */
export function untarGz(gz: Buffer, dest: string): void {
  const buf = gunzipSync(gz);
  let off = 0;
  let longName: string | undefined;
  const root = resolve(dest);
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, n: number) => h.subarray(a, a + n).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(345, 155);
    let name = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    longName = undefined;
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = data.toString('utf8').replace(/\0.*$/s, '');
      continue;
    }
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }
    if (type === 'g') continue;
    const target = resolve(root, name);
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`unsafe path in archive: ${name}`);
    if (type === '5') mkdirSync(target, { recursive: true });
    else if (type === '0' || type === '\0' || type === '7') {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
  }
}

/** "owner/repo", "owner/repo/sub/dir", "owner/repo@ref" or a github.com URL. */
export function parseGitHub(src: string): { owner: string; repo: string; ref?: string; path?: string } | undefined {
  const s = src.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/tree\/([^/]+)\/?/, '@$1/');
  const m = /^([\w.-]+)\/([\w.-]+)(?:@([\w./-]+?))?(?:\/(.+))?$/.exec(s.replace(/\/+$/, ''));
  if (!m) return undefined;
  const [, owner, repo, refAndPath, path] = m;
  if (refAndPath && refAndPath.includes('/') && !path) {
    const [ref, ...rest] = refAndPath.split('/');
    return { owner: owner!, repo: repo!, ref, path: rest.join('/') };
  }
  return { owner: owner!, repo: repo!, ref: refAndPath, path };
}

export class PluginManager {
  private plugins = new Map<string, PluginInfo>();
  private commandMap = new Map<string, PluginCommand>();
  private agentList: PluginAgent[] = [];
  private broken: { name: string; error: string }[] = [];
  private hookMap = new Map<HookEvent, { plugin: string; dir: string; group: HookGroup }[]>();

  constructor(private readonly deps: Deps) {
    mkdirSync(deps.dir, { recursive: true });
  }

  /** Read every plugin from disk and register its MCP servers. Returns the skill folders to load. */
  load(): string[] {
    const before = new Set([...this.plugins.values()].flatMap((p) => p.mcp.map((m) => m.id)));
    this.plugins.clear();
    this.commandMap.clear();
    this.agentList = [];
    this.hookMap.clear();
    this.broken = [];
    const state = this.deps.getState() ?? {};
    const skillDirs: string[] = [];
    for (const entry of readdirSync(this.deps.dir)) {
      const dir = join(this.deps.dir, entry);
      if (!statSync(dir).isDirectory()) continue;
      try {
        this.loadOne(dir, state[entry]?.source ?? 'local', state, skillDirs, before);
      } catch (e) {
        // One broken plugin must not stop Jini from starting.
        this.broken.push({ name: entry, error: (e as Error).message });
      }
    }
    // Servers from plugins that were removed or turned off.
    for (const id of before) void this.deps.mcp.remove(id);
    return skillDirs;
  }

  /** Plugins that could not be read at the last load, with the reason. */
  failures(): { name: string; error: string }[] {
    return [...this.broken];
  }

  private loadOne(dir: string, source: string, state: State, skillDirs: string[], before: Set<string>): void {
      const info = this.inspect(dir, source);
      if (!info) return;
      info.enabled = state[info.name]?.enabled !== false;
      this.plugins.set(info.name, info);
      if (!info.enabled) return;
      if (existsSync(join(dir, 'skills'))) skillDirs.push(join(dir, 'skills'));
      for (const f of walk(join(dir, 'commands'), '.md')) {
        const { meta, body } = parseFrontmatter(readFileSync(f, 'utf8'));
        const name = relative(join(dir, 'commands'), f).replace(/\.md$/, '').split(sep).join(':');
        const cmd: PluginCommand = { name, plugin: info.name, description: meta.description ?? body.split('\n').find((l) => l.trim())?.slice(0, 100) ?? '', argumentHint: meta['argument-hint'], body };
        this.commandMap.set(`${info.name}:${name}`, cmd);
        if (!this.commandMap.has(name)) this.commandMap.set(name, cmd);
      }
      for (const f of walk(join(dir, 'agents'), '.md')) {
        const { meta, body } = parseFrontmatter(readFileSync(f, 'utf8'));
        this.agentList.push({ name: meta.name || basename(f, '.md'), plugin: info.name, description: meta.description ?? '', tools: meta.tools?.split(',').map((t) => t.trim()).filter(Boolean), prompt: body });
      }
      const hooks = this.readHooks(dir);
      for (const ev of HOOK_EVENTS) for (const group of hooks[ev] ?? []) this.hookMap.set(ev, [...(this.hookMap.get(ev) ?? []), { plugin: info.name, dir, group }]);
      for (const { cfg, needs } of this.readMcp(dir, info.name)) {
        // Without its key a server cannot work, so it is not started until the user gives one.
        if (needs.length) continue;
        before.delete(cfg.id);
        if (!this.deps.mcp.list().some((m) => m.id === cfg.id)) this.deps.mcp.add(cfg);
      }
  }

  list(): PluginInfo[] {
    return [...this.plugins.values()];
  }

  commands(): PluginCommand[] {
    const seen = new Set<PluginCommand>();
    return [...this.commandMap.entries()].filter(([k, c]) => k === c.name && !seen.has(c) && seen.add(c)).map(([, c]) => c);
  }

  agents(): PluginAgent[] {
    return this.agentList;
  }

  /** "/name args" becomes the command's prompt. Anything else is returned unchanged. */
  expand(text: string): { text: string; command?: string } {
    const m = /^\/([\w:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
    if (!m) return { text };
    const cmd = this.commandMap.get(m[1]!);
    if (!cmd) return { text };
    return { text: renderCommand(cmd.body, m[2] ?? ''), command: `${cmd.plugin}:${cmd.name}` };
  }

  /** Run every hook for an event. Exit code 2, or {"decision":"block"} on stdout, blocks. */
  async runHooks(event: HookEvent, payload: Record<string, unknown>, tool?: string): Promise<HookResult> {
    const groups = (this.hookMap.get(event) ?? []).filter((g) => tool === undefined || matches(g.group.matcher, tool));
    const context: string[] = [];
    for (const { dir, group } of groups) {
      for (const h of group.hooks) {
        if (h.type !== 'command') continue;
        const r = await runHookCommand(h.command, dir, { hook_event_name: event, ...payload }, (h.timeout ?? 60) * 1000);
        let parsed: { decision?: string; reason?: string; additionalContext?: string } | undefined;
        try {
          parsed = r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : undefined;
        } catch {
          parsed = undefined;
        }
        if (r.code === 2 || parsed?.decision === 'block' || parsed?.decision === 'deny') return { blocked: true, reason: (parsed?.reason ?? r.stderr.trim()) || 'blocked by a plugin hook' };
        const extra = parsed?.additionalContext ?? (event === 'UserPromptSubmit' || event === 'SessionStart' ? (parsed ? undefined : r.stdout.trim()) : undefined);
        if (extra) context.push(extra.slice(0, 4000));
      }
    }
    return { blocked: false, context: context.join('\n') || undefined };
  }

  hasHooks(event: HookEvent): boolean {
    return (this.hookMap.get(event)?.length ?? 0) > 0;
  }

  setEnabled(name: string, enabled: boolean): void {
    const state = this.deps.getState() ?? {};
    const p = this.plugins.get(name);
    if (!p) throw new Error(`no plugin "${name}"`);
    state[name] = { enabled, source: p.source };
    this.deps.setState(state);
  }

  remove(name: string): boolean {
    const p = this.plugins.get(name);
    if (!p) return false;
    rmSync(p.dir, { recursive: true, force: true });
    const state = this.deps.getState() ?? {};
    delete state[name];
    this.deps.setState(state);
    return true;
  }

  /**
   * Install from a local folder, a GitHub repo ("owner/repo", "owner/repo/path", a URL),
   * or a marketplace entry ("plugin@owner/repo").
   */
  async install(source: string): Promise<PluginInfo> {
    const tmp = mkdtempSync(join(tmpdir(), 'jini-plugin-'));
    try {
      let dir: string;
      const at = /^([\w.-]+)@(.+)$/.exec(source.trim());
      if (existsSync(source)) dir = resolve(source);
      else if (at && !existsSync(at[2]!) && parseGitHub(at[2]!)) dir = await this.fromMarketplace(at[1]!, at[2]!, tmp);
      else {
        const gh = parseGitHub(source);
        if (!gh) throw new Error('Give a folder path, owner/repo, or plugin@owner/repo');
        const root = await this.download(gh, tmp);
        dir = gh.path ? join(root, gh.path) : root;
      }
      const info = this.inspect(dir, source);
      if (!info) throw new Error('No plugin here: expected .claude-plugin/plugin.json, skills/, commands/ or .mcp.json');
      const nothing = this.useless(dir, info);
      if (nothing) throw new Error(nothing);
      const ok = await this.deps.approve(describe(info));
      if (!ok) throw new Error('Install was not approved');
      const dest = this.folderFor(info.name);
      for (const m of this.plugins.get(info.name)?.mcp ?? []) await this.deps.mcp.remove(m.id);
      rmSync(dest, { recursive: true, force: true });
      cpSync(dir, dest, { recursive: true });
      const state = this.deps.getState() ?? {};
      state[info.name] = { enabled: true, source };
      this.deps.setState(state);
      this.load();
      return this.plugins.get(info.name)!;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  /** Why a plugin would do nothing here. Some only serve code editors. */
  private useless(dir: string, p: PluginInfo): string | undefined {
    if (p.skills.length || p.commands.length || p.agents.length || p.hooks.length || p.mcp.length) return undefined;
    const m = readJson<{ lspServers?: unknown }>(join(dir, '.claude-plugin', 'plugin.json'));
    const what = m?.lspServers || existsSync(join(dir, '.lsp.json')) || /-lsp$/.test(p.name) ? 'only adds a language server for code editors' : existsSync(join(dir, 'themes')) || existsSync(join(dir, 'output-styles')) ? 'only changes how Claude Code looks or writes' : 'has no skills, commands, helpers or servers';
    return `"${p.name}" ${what}, so there is nothing in it Jini can use. Nothing was installed`;
  }

  /** Where a plugin lives. Refuses names that would point outside the plugins folder. */
  private folderFor(name: string): string {
    const root = resolve(this.deps.dir);
    const dest = resolve(root, name);
    if (dirname(dest) !== root) throw new Error(`"${name}" is not a valid plugin name`);
    return dest;
  }

  private async fromMarketplace(name: string, repo: string, tmp: string): Promise<string> {
    const gh = parseGitHub(repo)!;
    const root = await this.download(gh, tmp);
    const base = gh.path ? join(root, gh.path) : root;
    const mk = readJson<{ plugins?: { name: string; source: string | { source: string; repo?: string; url?: string; path?: string; ref?: string; sha?: string } }[] }>(join(base, '.claude-plugin', 'marketplace.json'));
    const entry = mk?.plugins?.find((p) => p.name === name);
    if (!entry) throw new Error(`"${name}" is not in that marketplace`);
    const src = entry.source;
    if (typeof src === 'string') return resolve(base, src);
    if (src.source === 'github' && src.repo) {
      const sub = await this.download({ ...parseGitHub(src.repo)!, path: src.path }, mkdtempSync(join(tmp, 'sub-')));
      return src.path ? join(sub, src.path) : sub;
    }
    const git = src.url ? parseGitHub(src.url) : undefined;
    if (git) {
      const sub = await this.download({ owner: git.owner, repo: git.repo, ref: src.sha ?? src.ref ?? git.ref, path: src.path ?? git.path }, mkdtempSync(join(tmp, 'sub-')));
      const dir = resolve(sub, src.path ?? git.path ?? '.');
      if (dir !== sub && !dir.startsWith(sub + sep)) throw new Error('That marketplace entry points outside its own repository');
      return dir;
    }
    throw new Error(`Marketplace source type "${src.source}" is not supported yet`);
  }

  private async download(gh: { owner: string; repo: string; ref?: string; path?: string }, into: string): Promise<string> {
    const f = this.deps.fetchImpl ?? fetch;
    const url = `https://codeload.github.com/${gh.owner}/${gh.repo}/tar.gz/${gh.ref ?? 'HEAD'}`;
    const res = await f(url);
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${gh.owner}/${gh.repo}`);
    untarGz(Buffer.from(await res.arrayBuffer()), into);
    const top = readdirSync(into).find((e) => statSync(join(into, e)).isDirectory() && !e.startsWith('sub-'));
    if (!top) throw new Error('Empty archive');
    return join(into, top);
  }

  private inspect(dir: string, source: string): PluginInfo | undefined {
    const manifest = readJson<PluginManifest & { mcpServers?: unknown }>(join(dir, '.claude-plugin', 'plugin.json')) ?? readJson<PluginManifest>(join(dir, 'plugin.json'));
    const has = (p: string) => existsSync(join(dir, p));
    if (!manifest && !has('skills') && !has('commands') && !has('agents') && !has('.mcp.json')) return undefined;
    const name = String(manifest?.name ?? basename(dir)).replace(/[^\w.-]/g, '-').replace(/^[.-]+/, '').slice(0, 80);
    if (!name) throw new Error('The plugin has no usable name');
    const skills = has('skills') ? readdirSync(join(dir, 'skills')).filter((s) => existsSync(join(dir, 'skills', s, 'SKILL.md'))) : [];
    const commands = walk(join(dir, 'commands'), '.md').map((f) => relative(join(dir, 'commands'), f).replace(/\.md$/, '').split(sep).join(':'));
    const agents = walk(join(dir, 'agents'), '.md').map((f) => basename(f, '.md'));
    const hookCfg = this.readHooks(dir);
    const hooks = HOOK_EVENTS.flatMap((event) => (hookCfg[event] ?? []).flatMap((g) => g.hooks.map((h) => ({ event, matcher: g.matcher, command: h.command }))));
    // The summary shows the placeholders, never a key that was filled in.
    const mcp = this.readMcp(dir, name).map(({ cfg, raw, needs }) => ({ id: cfg.id, summary: raw, needs }));
    return { name, version: manifest?.version, description: manifest?.description, enabled: true, source, dir, skills, commands, agents, hooks, mcp };
  }

  private readHooks(dir: string): Partial<Record<HookEvent, HookGroup[]>> {
    const j = readJson<{ hooks?: Partial<Record<HookEvent, HookGroup[]>> }>(join(dir, 'hooks', 'hooks.json'));
    const out: Partial<Record<HookEvent, HookGroup[]>> = {};
    for (const ev of HOOK_EVENTS) {
      const groups = j?.hooks?.[ev];
      if (Array.isArray(groups)) out[ev] = groups.filter((g) => g && Array.isArray(g.hooks)).map((g) => ({ ...g, hooks: g.hooks.filter((h) => h && typeof h.command === 'string') }));
    }
    return out;
  }

  private readMcp(dir: string, plugin: string): { cfg: McpServerConfig; raw: string; needs: string[] }[] {
    // Both ways of writing it are in use: {"mcpServers": {"x": {...}}} and just {"x": {...}}.
    const servers = (j: unknown): Record<string, RawMcp> => {
      const o = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>;
      const inner = (o.mcpServers && typeof o.mcpServers === 'object' ? o.mcpServers : o) as Record<string, RawMcp>;
      return Object.fromEntries(Object.entries(inner).filter(([, m]) => m && typeof m === 'object' && (typeof m.command === 'string' || typeof m.url === 'string')));
    };
    const manifest = readJson<{ mcpServers?: unknown }>(join(dir, '.claude-plugin', 'plugin.json')) ?? readJson<{ mcpServers?: unknown }>(join(dir, 'plugin.json'));
    const named = manifest?.mcpServers;
    const inside = (p: string) => {
      const f = resolve(dir, p);
      return f.startsWith(resolve(dir) + sep) ? readJson(f) : undefined;
    };
    const fromManifest = typeof named === 'string' ? servers(inside(named)) : Array.isArray(named) ? Object.assign({}, ...named.map((n) => (typeof n === 'string' ? servers(inside(n)) : servers(n)))) : named ? servers({ mcpServers: named }) : {};
    const all: Record<string, RawMcp> = { ...fromManifest, ...servers(readJson(join(dir, '.mcp.json'))) };
    const given = this.deps.values?.(plugin) ?? {};
    const env = this.deps.env ?? process.env;
    return Object.entries(all).map(([key, m]) => {
      const needs = new Set<string>();
      const fill = (s: unknown) =>
        String(s ?? '').replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (whole, name: string, dflt?: string) => {
          if (name === 'CLAUDE_PLUGIN_ROOT' || name === 'JINI_PLUGIN_ROOT') return dir;
          if (name === 'CLAUDE_PLUGIN_DATA') return join(dir, '.data');
          const v = given[name] || env[name] || dflt;
          if (v !== undefined && v !== '') return v;
          needs.add(name);
          return whole;
        });
      const each = (o: Record<string, string> | undefined) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fill(v)]));
      const id = `plugin_${plugin}_${key}`.replace(/[^\w]/g, '_');
      const base = { id, name: `${plugin}: ${key}`, authorized: ['jini'] };
      const cfg: McpServerConfig = m.url
        ? { ...base, transport: 'http', url: fill(m.url), headers: each(m.headers) }
        : { ...base, transport: 'stdio', command: fill(m.command), args: (m.args ?? []).map(fill), env: each(m.env) ?? {}, cwd: m.cwd ? fill(m.cwd) : dir };
      const raw = m.url ?? [m.command, ...(m.args ?? [])].join(' ');
      return { cfg, raw, needs: [...needs] };
    });
  }
}

interface RawMcp {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  type?: string;
  headers?: Record<string, string>;
}

function describe(p: PluginInfo): string {
  const lines = [`Install plugin "${p.name}"${p.version ? ` v${p.version}` : ''} from ${p.source}.`];
  if (p.description) lines.push(p.description);
  if (p.skills.length) lines.push(`Skills: ${p.skills.join(', ')}`);
  if (p.commands.length) lines.push(`Commands: ${p.commands.map((c) => `/${c}`).join(', ')}`);
  if (p.agents.length) lines.push(`Helper agents: ${p.agents.join(', ')}`);
  for (const h of p.hooks) lines.push(`Runs on ${h.event}${h.matcher ? ` (${h.matcher})` : ''}: ${h.command}`);
  for (const m of p.mcp) lines.push(`${/^https?:/.test(m.summary) ? 'Connects to' : 'Starts MCP server'}: ${m.summary}${m.needs.length ? ` (you will be asked for ${m.needs.join(', ')})` : ''}`);
  return lines.join('\n');
}

/** Stop a shell and everything it started. Killing only the shell leaves the real work running. */
function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function runHookCommand(command: string, cwd: string, input: unknown, timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(command.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, cwd), { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', env: { ...process.env, CLAUDE_PLUGIN_ROOT: cwd, JINI_PLUGIN_ROOT: cwd } });
    let stdout = '';
    let stderr = '';
    let over = false;
    const finish = (r: { code: number; stdout: string; stderr: string }) => {
      if (over) return;
      over = true;
      clearTimeout(t);
      done(r);
    };
    const t = setTimeout(() => {
      killTree(child);
      finish({ code: 1, stdout: '', stderr: `hook timed out after ${Math.round(timeoutMs / 1000)}s` });
    }, timeoutMs);
    // A hook that exits without reading its input closes the pipe. That is fine.
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => {
      finish({ code: 1, stdout, stderr: e.message });
    });
    child.on('close', (code) => {
      finish({ code: code ?? 1, stdout: stdout.slice(0, 20000), stderr: stderr.slice(0, 4000) });
    });
    child.stdin.end(JSON.stringify(input));
  });
}
