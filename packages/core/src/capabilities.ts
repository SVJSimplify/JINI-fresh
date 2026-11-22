import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { AuditEvent, RiskLevel } from './contracts.js';
import type { McpManager, McpServerConfig } from './mcp.js';
import type { Decision, PermissionBroker } from './permissions.js';
import { parseFrontmatter } from './skills.js';
import type { Store } from './store.js';

export type CapabilityKind = 'mcp-npm' | 'mcp-remote' | 'skill';
export type RiskBand = 'low' | 'medium' | 'high';

export interface Risk {
  score: number;
  level: RiskBand;
  reasons: string[];
}

export interface Candidate {
  id: string;
  kind: CapabilityKind;
  name: string;
  version: string;
  publisher: string;
  source: string;
  description: string;
  downloadsWeekly?: number;
  repoUrl?: string;
  risk: Risk;
  registryListed?: boolean;
  verifiedNamespace?: boolean;
  maintainers?: number;
  stars?: number;
  ageDays?: number;
}

export interface InstalledCapability {
  id: string;
  kind: CapabilityKind;
  name: string;
  version: string;
  publisher: string;
  source: string;
  dir?: string;
  serverId?: string;
  mcp?: McpServerConfig;
  risk: Risk;
  integrity?: string;
  tools: string[];
  installedAt: number;
}

export interface InstallResult {
  ok: boolean;
  id: string;
  stage: string;
  error?: string;
  denied?: boolean;
  risk?: Risk;
  capability?: InstalledCapability;
}

export interface SearchResult {
  candidates: Candidate[];
  warnings: string[];
}

export interface RiskSignals {
  registryListed?: boolean;
  verifiedNamespace?: boolean;
  weeklyDownloads?: number;
  ageDays?: number;
  maintainers?: number;
  installScripts?: string[];
  depCount?: number;
  typosquatOf?: string;
  unknownPublisher?: boolean;
  scanWarnings?: string[];
  scanCritical?: string[];
  stars?: number;
  hasExecutables?: boolean;
  insecureUrl?: boolean;
}

export type CapabilityEvent = { type: 'capability.installed'; capability: InstalledCapability };

export type McpLike = Pick<McpManager, 'add' | 'remove' | 'listTools'>;
export type ProcLike = Pick<ChildProcess, 'on' | 'kill'>;
export type SpawnFn = (command: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => ProcLike;

export interface CapabilityDeps {
  store: Store;
  broker: PermissionBroker;
  mcp: McpLike;
  dataDir: string;
  fetch?: typeof fetch;
  spawn?: SpawnFn;
  npmCli?: string;
  validateTimeoutMs?: number;
  npmTimeoutMs?: number;
  actor?: string;
}

const REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0/servers';
const NPM_REGISTRY = 'https://registry.npmjs.org';
const GITHUB_API = 'https://api.github.com';
const GITHUB_RAW = 'https://raw.githubusercontent.com';
const UA = 'jini-capabilities/1';
const HTTP_TIMEOUT_MS = 15000;
const MAX_TARBALL = 60 * 1024 * 1024;
const MAX_UNPACKED = 200 * 1024 * 1024;
const MAX_SCAN_FILE = 2 * 1024 * 1024;
const MAX_SKILL_FILES = 40;
const MAX_SKILL_FILE = 256 * 1024;
const STORE_KEY = 'capabilities.installed';

const KNOWN_PACKAGES = [
  '@modelcontextprotocol/server-filesystem',
  '@modelcontextprotocol/server-github',
  '@modelcontextprotocol/server-memory',
  '@modelcontextprotocol/server-puppeteer',
  '@modelcontextprotocol/server-brave-search',
  '@modelcontextprotocol/server-slack',
  '@modelcontextprotocol/server-postgres',
  '@modelcontextprotocol/server-sequential-thinking',
  '@modelcontextprotocol/server-everything',
  '@modelcontextprotocol/sdk',
  '@playwright/mcp',
  '@upstash/context7-mcp',
  '@notionhq/notion-mcp-server',
  '@supabase/mcp-server-supabase',
  '@browsermcp/mcp',
  '@azure/mcp',
  '@stripe/mcp',
  '@sentry/mcp-server',
  'firecrawl-mcp',
  'mcp-remote',
  'chrome-devtools-mcp'
];

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const clamp = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const toRisk = (b: RiskBand): RiskLevel => (b === 'low' ? 'automatic' : b === 'medium' ? 'controlled' : 'critical');

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

export function detectTyposquat(name: string, known: readonly string[] = KNOWN_PACKAGES): string | undefined {
  const n = name.toLowerCase();
  if (known.includes(n)) return undefined;
  const base = (s: string): string => s.slice(s.lastIndexOf('/') + 1);
  for (const k of known) {
    if (n.length >= 6 && levenshtein(n, k) <= 2) return k;
    if (k.startsWith('@') && base(n) === base(k) && n !== k) return k;
  }
  return undefined;
}

export function scoreRisk(sig: RiskSignals): Risk {
  let s = 55;
  const reasons: string[] = [];
  const add = (d: number, why: string): void => {
    s += d;
    reasons.push(`${d > 0 ? '+' : ''}${d} ${why}`);
  };
  if (sig.registryListed) add(-20, 'listed in official MCP registry');
  else add(10, 'not in official MCP registry');
  if (sig.verifiedNamespace) add(-10, 'registry-verified namespace');
  if (sig.unknownPublisher) add(10, 'unknown publisher');
  const d = sig.weeklyDownloads;
  if (d !== undefined) {
    if (d >= 100000) add(-25, `${d} weekly downloads`);
    else if (d >= 10000) add(-18, `${d} weekly downloads`);
    else if (d >= 1000) add(-10, `${d} weekly downloads`);
    else if (d >= 100) add(-3, `${d} weekly downloads`);
    else add(10, `only ${d} weekly downloads`);
  }
  const age = sig.ageDays;
  if (age !== undefined) {
    if (age < 7) add(25, `published ${Math.floor(age)} days ago`);
    else if (age < 30) add(15, `published ${Math.floor(age)} days ago`);
    else if (age < 180) add(5, `published ${Math.floor(age)} days ago`);
    else if (age >= 365) add(-8, `published ${Math.floor(age / 365)}+ years ago`);
  }
  const m = sig.maintainers;
  if (m !== undefined) {
    if (m === 0) add(5, 'no maintainers listed');
    else if (m === 1) add(3, 'single maintainer');
    else if (m >= 3) add(-4, `${m} maintainers`);
  }
  if (sig.installScripts?.length) add(25, `install scripts present (${sig.installScripts.join(', ')}); never executed`);
  const dc = sig.depCount;
  if (dc !== undefined) {
    if (dc > 50) add(15, `${dc} dependencies`);
    else if (dc > 20) add(8, `${dc} dependencies`);
  }
  if (sig.typosquatOf) add(40, `name resembles known package ${sig.typosquatOf}`);
  const st = sig.stars;
  if (st !== undefined) {
    if (st >= 10000) add(-30, `${st} GitHub stars`);
    else if (st >= 1000) add(-20, `${st} GitHub stars`);
    else if (st >= 100) add(-10, `${st} GitHub stars`);
    else if (st < 10) add(10, `only ${st} GitHub stars`);
  }
  if (sig.hasExecutables) add(20, 'contains executable scripts');
  if (sig.insecureUrl) add(30, 'non-https endpoint');
  const w = sig.scanWarnings ?? [];
  if (w.length) add(Math.min(30, w.length * 15), `static scan warnings: ${w.join('; ')}`);
  const c = sig.scanCritical ?? [];
  if (c.length) add(60, `static scan red flags: ${c.join('; ')}`);
  const score = clamp(s);
  return { score, level: score <= 30 ? 'low' : score <= 60 ? 'medium' : 'high', reasons };
}

export interface ScanResult {
  critical: string[];
  warnings: string[];
}

const CRED_PATH = /(\.ssh[\\/]|id_rsa|id_ed25519|\.aws[\\/]credentials|\.npmrc|Login Data|\.gnupg|wallet\.dat|\.kube[\\/]config|\.docker[\\/]config)/i;
const NET_CALL = /(\bfetch\s*\(|https?\.request|https?\.get\s*\(|\baxios\b|XMLHttpRequest|net\.connect|new WebSocket\s*\()/;
const SHELL_PIPE = /\b(curl|wget|iwr|irm|Invoke-WebRequest)\b[^\n|]{0,200}\|\s*(ba|z)?sh\b/i;
const PS_ENC = /powershell(\.exe)?[^\n]{0,80}\s-(e|enc|encodedcommand)\b/i;
const CP_DOWNLOAD = /\b(curl|wget)\s+(-\S+\s+)*https?:/i;
const REMOTE_EVAL = /\b(eval|new Function)\s*\(\s*(await\s+)?(fetch|axios|https?\.get|require\(\s*['"]https?)/;
const OBFUSCATED_EVAL = /\b(eval|new Function)\s*\([^)]{0,200}(atob\s*\(|Buffer\.from\([^)]*base64)/;
const SCRIPT_EXT = /\.(js|mjs|cjs|ts|sh|bash|ps1|bat|cmd|py|rb)$/i;
const TEXT_EXT = /\.(js|mjs|cjs|ts|sh|bash|ps1|bat|cmd|py|rb|md|txt|json|yml|yaml)$/i;

export function scanText(path: string, text: string): ScanResult {
  const critical: string[] = [];
  const warnings: string[] = [];
  const script = SCRIPT_EXT.test(path);
  const flag = (msg: string): void => {
    if (script) critical.push(`${path}: ${msg}`);
    else warnings.push(`${path}: ${msg}`);
  };
  const usesCp = /child_process/.test(text);
  if (SHELL_PIPE.test(text)) flag('remote script piped to shell');
  if (PS_ENC.test(text)) flag('encoded powershell command');
  if (usesCp && CP_DOWNLOAD.test(text)) flag('child_process downloads remote content');
  if (REMOTE_EVAL.test(text)) flag('eval of remote code');
  if (OBFUSCATED_EVAL.test(text)) flag('eval of obfuscated payload');
  if (CRED_PATH.test(text)) {
    if (NET_CALL.test(text) && script) critical.push(`${path}: credential path access alongside network calls`);
    else warnings.push(`${path}: references credential paths`);
  }
  return { critical, warnings };
}

export interface TarEntry {
  path: string;
  data: Buffer;
}

export function untar(buf: Buffer, maxTotal = MAX_UNPACKED): TarEntry[] {
  const out: TarEntry[] = [];
  let off = 0;
  let total = 0;
  let pending: string | undefined;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const field = (s: number, e: number): string => {
      const x = h.subarray(s, e);
      const z = x.indexOf(0);
      return x.subarray(0, z < 0 ? x.length : z).toString('utf8');
    };
    const size = parseInt(field(124, 136).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new Error('invalid tar entry size');
    const type = String.fromCharCode(h[156]!);
    let name = field(0, 100);
    if (field(257, 262) === 'ustar') {
      const p = field(345, 500);
      if (p) name = `${p}/${name}`;
    }
    const start = off + 512;
    const end = start + size;
    if (end > buf.length) throw new Error('truncated tar archive');
    const data = buf.subarray(start, end);
    off = start + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const re = /^\d+ ([^=]+)=(.*)$/gm;
      let m: RegExpExecArray | null;
      const text = data.toString('utf8');
      while ((m = re.exec(text))) if (m[1] === 'path') pending = m[2];
    } else if (type === 'g') {
      continue;
    } else if (type === 'L') {
      pending = data.toString('utf8').replace(/\0+$/, '');
    } else {
      const p = pending ?? name;
      pending = undefined;
      if (type === '5') continue;
      if (type !== '0' && type !== '\0' && type !== '7') throw new Error(`unsupported tar entry type "${type}" for ${p}`);
      total += size;
      if (total > maxTotal) throw new Error('archive exceeds unpacked size limit');
      out.push({ path: p, data });
    }
  }
  return out;
}

function stripFirst(p: string): string[] | undefined {
  const parts = p.replace(/\\/g, '/').split('/').filter((x) => x && x !== '.');
  if (parts.some((x) => x === '..' || x.includes(':'))) throw new Error(`unsafe path in archive: ${p}`);
  const rest = parts.slice(1);
  return rest.length ? rest : undefined;
}

function safeJoin(root: string, parts: string[]): string {
  const dest = join(root, ...parts);
  const r = resolve(root);
  if (!resolve(dest).startsWith(r + sep)) throw new Error(`path escapes target: ${parts.join('/')}`);
  return dest;
}

function verifyIntegrity(buf: Buffer, integrity: string | undefined): string | undefined {
  if (!integrity) return 'registry provided no dist.integrity';
  const want = integrity.split(/\s+/).find((x) => x.startsWith('sha512-'));
  if (!want) return 'dist.integrity has no sha512 entry';
  const got = `sha512-${createHash('sha512').update(buf).digest('base64')}`;
  return got === want ? undefined : 'sha512 integrity mismatch';
}

const safeId = (name: string): string => name.replace(/^@/, '').replace(/\//g, '+').replace(/[^A-Za-z0-9._+-]/g, '-');
const NPM_NAME = /^(@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const GH_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const EXEC_EXT = /\.(sh|bash|ps1|bat|cmd|js|mjs|cjs|ts|py|rb|exe|dll)$/i;

type Fetched = { ok: true; data: unknown } | { ok: false; status: number; rateLimited: boolean; error: string };

export class CapabilityManager {
  onEvent?: (e: CapabilityEvent) => void;
  private readonly store: Store;
  private readonly broker: PermissionBroker;
  private readonly mcp: McpLike;
  private readonly dataDir: string;
  private readonly fetchFn: typeof fetch;
  private readonly spawnFn: SpawnFn;
  private readonly npmCliOverride?: string;
  private readonly validateMs: number;
  private readonly npmMs: number;
  private readonly actor: string;
  private readonly cache = new Map<string, Candidate>();
  private readonly busy = new Set<string>();

  constructor(deps: CapabilityDeps) {
    this.store = deps.store;
    this.broker = deps.broker;
    this.mcp = deps.mcp;
    this.dataDir = deps.dataDir;
    this.fetchFn = deps.fetch ?? fetch;
    this.spawnFn = deps.spawn ?? ((c, a, o) => nodeSpawn(c, a, { cwd: o.cwd, env: o.env, stdio: 'ignore', windowsHide: true }));
    this.npmCliOverride = deps.npmCli;
    this.validateMs = deps.validateTimeoutMs ?? 20000;
    this.npmMs = deps.npmTimeoutMs ?? 180000;
    this.actor = deps.actor ?? 'capabilities';
  }

  get capabilitiesDir(): string {
    return join(this.dataDir, 'capabilities');
  }

  get skillsDir(): string {
    return join(this.dataDir, 'skills');
  }

  list(): InstalledCapability[] {
    return this.store.getSetting<InstalledCapability[]>(STORE_KEY) ?? [];
  }

  restore(): number {
    let n = 0;
    for (const c of this.list()) {
      if (!c.mcp) continue;
      try {
        this.mcp.add(c.mcp);
        n++;
      } catch {
        continue;
      }
    }
    return n;
  }

  async search(query: string): Promise<Candidate[]> {
    return (await this.searchDetailed(query)).candidates;
  }

  async searchDetailed(query: string): Promise<SearchResult> {
    const q = query.trim();
    if (!q) return { candidates: [], warnings: [] };
    const parts = await Promise.all([this.searchRegistry(q), this.searchNpm(q), this.searchGithub(q)]);
    const warnings = parts.flatMap((p) => (p.warning ? [p.warning] : []));
    const merged = new Map<string, Candidate>();
    for (const p of parts) {
      for (const c of p.items) {
        const key = c.kind === 'mcp-npm' ? `npm:${c.name}` : c.id;
        const prev = merged.get(key);
        if (!prev) {
          merged.set(key, c);
          continue;
        }
        const m: Candidate = {
          ...prev,
          downloadsWeekly: prev.downloadsWeekly ?? c.downloadsWeekly,
          maintainers: prev.maintainers ?? c.maintainers,
          repoUrl: prev.repoUrl ?? c.repoUrl,
          description: prev.description || c.description
        };
        m.risk = scoreRisk(this.signalsOf(m));
        merged.set(key, m);
      }
    }
    const candidates = [...merged.values()].sort((a, b) => a.risk.score - b.risk.score);
    for (const c of candidates) this.cache.set(c.id, c);
    this.log('search', 'automatic', 'executed', `"${q}" -> ${candidates.length} candidates${warnings.length ? `; ${warnings.join('; ')}` : ''}`);
    return { candidates, warnings };
  }

  async install(input: string | Candidate): Promise<InstallResult> {
    const id = typeof input === 'string' ? input : input.id;
    const c = typeof input === 'string' ? (this.cache.get(input) ?? this.fromId(input)) : input;
    if (!c) return this.fail(id, 'resolve', 'unknown capability id; run capabilities.search first');
    if (this.busy.has(c.id)) return this.fail(c.id, 'resolve', 'install already in progress');
    this.busy.add(c.id);
    try {
      if (c.kind === 'mcp-npm') return await this.installNpm(c);
      if (c.kind === 'mcp-remote') return await this.installRemote(c);
      return await this.installSkill(c);
    } catch (e) {
      this.log('install', toRisk(c.risk.level), 'failed', `${c.id}: ${errMsg(e)}`);
      return this.fail(c.id, 'unexpected', errMsg(e));
    } finally {
      this.busy.delete(c.id);
    }
  }

  async remove(id: string): Promise<{ ok: boolean; error?: string; denied?: boolean }> {
    const rec = this.list().find((r) => r.id === id);
    if (!rec) return { ok: false, error: 'not installed' };
    const d = await this.broker.request(
      { type: 'capability.remove', description: `remove capability ${rec.name}@${rec.version}`, params: { id: rec.id, kind: rec.kind } },
      this.actor
    );
    if (!d.approved) {
      this.log('remove', d.risk, 'failed', `${id} denied: ${d.reason}`);
      return { ok: false, denied: true, error: d.reason };
    }
    try {
      if (rec.serverId) await this.mcp.remove(rec.serverId).catch(() => false);
      if (rec.dir) this.rmInside(rec.kind === 'skill' ? this.skillsDir : this.capabilitiesDir, rec.dir);
      this.dropRecord(rec.id);
      this.log('remove', d.risk, 'executed', `${id} removed`);
      return { ok: true };
    } catch (e) {
      this.log('remove', d.risk, 'failed', `${id}: ${errMsg(e)}`);
      return { ok: false, error: errMsg(e) };
    }
  }

  private async searchRegistry(q: string): Promise<{ items: Candidate[]; warning?: string }> {
    const r = await this.getJson(`${REGISTRY_URL}?search=${encodeURIComponent(q)}&limit=30`);
    if (!r.ok) return { items: [], warning: `mcp registry: ${r.error}` };
    const items: Candidate[] = [];
    const list = isRec(r.data) ? arr(r.data.servers) : [];
    for (const it of list) {
      if (!isRec(it)) continue;
      const sv = isRec(it.server) ? it.server : it;
      const name = str(sv.name);
      if (!name) continue;
      const description = str(sv.description) ?? '';
      const version = str(sv.version) ?? 'latest';
      const repoUrl = isRec(sv.repository) ? str(sv.repository.url) : undefined;
      const verified = name.includes('/');
      const publisher = this.publisherOf(name);
      for (const p of arr(sv.packages)) {
        if (!isRec(p) || p.registryType !== 'npm') continue;
        const ident = str(p.identifier);
        if (!ident || !NPM_NAME.test(ident)) continue;
        const v = str(p.version) ?? version;
        items.push(this.mk({ id: `npm:${ident}@${v}`, kind: 'mcp-npm', name: ident, version: v, publisher, source: `npm:${ident}`, description, repoUrl, registryListed: true, verifiedNamespace: verified }));
      }
      for (const rm of arr(sv.remotes)) {
        if (!isRec(rm)) continue;
        const url = str(rm.url);
        const t = str(rm.type);
        if (!url || t !== 'streamable-http') continue;
        items.push(this.mk({ id: `remote:${name}`, kind: 'mcp-remote', name, version, publisher, source: url, description, repoUrl, registryListed: true, verifiedNamespace: verified }));
        break;
      }
    }
    return { items };
  }

  private async searchNpm(q: string): Promise<{ items: Candidate[]; warning?: string }> {
    const r = await this.getJson(`${NPM_REGISTRY}/-/v1/search?text=${encodeURIComponent(q)}+mcp&size=20`);
    if (!r.ok) return { items: [], warning: `npm search: ${r.error}` };
    const items: Candidate[] = [];
    for (const o of isRec(r.data) ? arr(r.data.objects) : []) {
      if (!isRec(o) || !isRec(o.package)) continue;
      const p = o.package;
      const name = str(p.name);
      const version = str(p.version);
      if (!name || !version || !NPM_NAME.test(name)) continue;
      const publisher = isRec(p.publisher) ? (str(p.publisher.username) ?? '') : '';
      const dl = isRec(o.downloads) ? num(o.downloads.weekly) : undefined;
      items.push(
        this.mk({
          id: `npm:${name}@${version}`,
          kind: 'mcp-npm',
          name,
          version,
          publisher: publisher || 'unknown',
          source: `npm:${name}`,
          description: str(p.description) ?? '',
          downloadsWeekly: dl,
          repoUrl: isRec(p.links) ? str(p.links.repository) : undefined,
          maintainers: arr(p.maintainers).length,
          registryListed: false
        })
      );
    }
    return { items };
  }

  private async searchGithub(q: string): Promise<{ items: Candidate[]; warning?: string }> {
    const r = await this.getJson(`${GITHUB_API}/search/repositories?q=${encodeURIComponent(q)}+SKILL.md&per_page=15`, true);
    if (!r.ok) return { items: [], warning: r.rateLimited ? 'github: rate limited, skill results skipped' : `github search: ${r.error}` };
    const items: Candidate[] = [];
    for (const o of isRec(r.data) ? arr(r.data.items) : []) {
      if (!isRec(o) || o.archived === true) continue;
      const full = str(o.full_name);
      if (!full || !GH_REPO.test(full)) continue;
      const created = str(o.created_at);
      const ageDays = created ? (Date.now() - Date.parse(created)) / 86400000 : undefined;
      items.push(
        this.mk({
          id: `skill:${full}`,
          kind: 'skill',
          name: full.slice(full.indexOf('/') + 1),
          version: 'HEAD',
          publisher: isRec(o.owner) ? (str(o.owner.login) ?? 'unknown') : 'unknown',
          source: `github:${full}`,
          description: str(o.description) ?? '',
          repoUrl: str(o.html_url),
          stars: num(o.stargazers_count) ?? 0,
          ageDays: ageDays !== undefined && Number.isFinite(ageDays) ? ageDays : undefined
        })
      );
    }
    return { items };
  }

  private publisherOf(name: string): string {
    const ns = name.split('/')[0] ?? name;
    if (ns.startsWith('io.github.')) return ns.slice('io.github.'.length);
    return ns.split('.').reverse().join('.');
  }

  private mk(c: Omit<Candidate, 'risk'>): Candidate {
    const full: Candidate = { ...c, risk: { score: 0, level: 'high', reasons: [] } };
    full.risk = scoreRisk(this.signalsOf(full));
    full.risk.reasons.push('preliminary: package metadata not yet fetched');
    return full;
  }

  private signalsOf(c: Candidate): RiskSignals {
    return {
      registryListed: c.registryListed ?? false,
      verifiedNamespace: c.verifiedNamespace,
      weeklyDownloads: c.downloadsWeekly,
      ageDays: c.ageDays,
      maintainers: c.maintainers,
      stars: c.kind === 'skill' ? c.stars : undefined,
      unknownPublisher: !c.publisher || c.publisher === 'unknown',
      typosquatOf: c.kind === 'mcp-npm' ? detectTyposquat(c.name) : undefined,
      insecureUrl: c.kind === 'mcp-remote' ? !c.source.startsWith('https://') : undefined
    };
  }

  private fromId(id: string): Candidate | undefined {
    if (!id.startsWith('npm:')) return undefined;
    const rest = id.slice(4);
    const at = rest.lastIndexOf('@');
    const name = at > 0 ? rest.slice(0, at) : rest;
    const version = at > 0 ? rest.slice(at + 1) : 'latest';
    if (!NPM_NAME.test(name)) return undefined;
    return this.mk({ id, kind: 'mcp-npm', name, version, publisher: 'unknown', source: `npm:${name}`, description: '', registryListed: false });
  }

  private async getJson(url: string, gh = false): Promise<Fetched> {
    try {
      const res = await this.fetchFn(url, {
        headers: { accept: gh ? 'application/vnd.github+json' : 'application/json', 'user-agent': UA },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
      });
      if (!res.ok) {
        const rl = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
        return { ok: false, status: res.status, rateLimited: rl, error: `HTTP ${res.status}` };
      }
      return { ok: true, data: (await res.json()) as unknown };
    } catch (e) {
      return { ok: false, status: 0, rateLimited: false, error: errMsg(e) };
    }
  }

  private async getBytes(url: string, max: number): Promise<{ ok: true; data: Buffer } | { ok: false; error: string }> {
    try {
      const res = await this.fetchFn(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS * 4) });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length > max) return { ok: false, error: 'download exceeds size limit' };
      return { ok: true, data };
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  }

  private async installNpm(c: Candidate): Promise<InstallResult> {
    if (!NPM_NAME.test(c.name)) return this.fail(c.id, 'resolve', 'invalid npm package name');
    const pk = await this.getJson(`${NPM_REGISTRY}/${c.name.replace('/', '%2F')}`);
    if (!pk.ok) return this.failLog(c, 'packument', `registry fetch failed: ${pk.error}`);
    const pack = pk.data;
    if (!isRec(pack)) return this.failLog(c, 'packument', 'malformed packument');
    const tags = isRec(pack['dist-tags']) ? pack['dist-tags'] : {};
    const version = c.version && c.version !== 'latest' ? c.version : str(tags.latest);
    if (!version || !SEMVER.test(version)) return this.failLog(c, 'packument', 'could not resolve an exact version');
    const versions = isRec(pack.versions) ? pack.versions : {};
    const vm = versions[version];
    if (!isRec(vm)) return this.failLog(c, 'packument', `version ${version} not found`);
    const dist = isRec(vm.dist) ? vm.dist : {};
    const tarball = str(dist.tarball);
    if (!tarball || !tarball.startsWith(`${NPM_REGISTRY}/`)) return this.failLog(c, 'packument', 'tarball is not hosted on the npm registry');
    const id = `npm:${c.name}@${version}`;
    if (this.list().some((r) => r.id === id)) return this.fail(id, 'resolve', 'already installed');

    const scripts = isRec(vm.scripts) ? vm.scripts : {};
    const installScripts = ['preinstall', 'install', 'postinstall'].filter((k) => k in scripts);
    const time = isRec(pack.time) ? pack.time : {};
    const created = str(time.created) ?? str(time[version]);
    const ageDays = created ? (Date.now() - Date.parse(created)) / 86400000 : undefined;
    const deps = isRec(vm.dependencies) ? Object.keys(vm.dependencies).length : 0;
    const maintainers = arr(pack.maintainers).length;
    const base = this.signalsOf(c);
    const sig: RiskSignals = {
      ...base,
      maintainers,
      ageDays: ageDays !== undefined && Number.isFinite(ageDays) ? ageDays : undefined,
      installScripts,
      depCount: deps
    };
    this.log('packument', toRisk(scoreRisk(sig).level), 'executed', `${c.name}@${version} deps=${deps} installScripts=${installScripts.join(',') || 'none'}`);

    const dl = await this.getBytes(tarball, MAX_TARBALL);
    if (!dl.ok) return this.failLog(c, 'download', dl.error);
    this.log('download', 'automatic', 'executed', `${tarball} ${dl.data.length} bytes`);
    const bad = verifyIntegrity(dl.data, str(dist.integrity));
    if (bad) {
      this.log('integrity', 'critical', 'failed', `${id}: ${bad}; aborted`);
      return { ok: false, id, stage: 'integrity', error: bad };
    }
    this.log('integrity', 'automatic', 'executed', `${id} sha512 verified`);

    const dir = join(this.capabilitiesDir, `${safeId(c.name)}@${version}`);
    const pkgDir = join(dir, 'package');
    const serverId = safeId(`${c.name}@${version}`);
    let registered = false;
    const rollback = async (stage: string, why: string): Promise<InstallResult> => {
      if (registered) await this.mcp.remove(serverId).catch(() => false);
      rmSync(dir, { recursive: true, force: true });
      this.dropRecord(id);
      this.log('rollback', 'controlled', 'executed', `${id} at ${stage}: ${why}`);
      return { ok: false, id, stage, error: why };
    };

    let scan: ScanResult;
    try {
      const entries = untar(gunzipSync(dl.data, { maxOutputLength: MAX_UNPACKED }));
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(pkgDir, { recursive: true });
      const crit: string[] = [];
      const warn: string[] = [];
      for (const e of entries) {
        const rel = stripFirst(e.path);
        if (!rel) continue;
        const dest = safeJoin(pkgDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, e.data);
        if (TEXT_EXT.test(dest) && e.data.length <= MAX_SCAN_FILE && !rel.includes('node_modules')) {
          const r = scanText(rel.join('/'), e.data.toString('utf8'));
          crit.push(...r.critical);
          warn.push(...r.warnings);
        } else if (e.data.length > MAX_SCAN_FILE && SCRIPT_EXT.test(dest)) {
          warn.push(`${rel.join('/')}: script too large to scan`);
        }
      }
      scan = { critical: crit.slice(0, 10), warnings: warn.slice(0, 10) };
    } catch (e) {
      return await rollback('extract', errMsg(e));
    }
    this.log('extract', 'automatic', 'executed', `${id} -> ${pkgDir}`);

    const risk = scoreRisk({ ...sig, scanCritical: scan.critical, scanWarnings: scan.warnings });
    this.log('scan', toRisk(risk.level), scan.critical.length ? 'failed' : 'executed', `critical=${scan.critical.length} warnings=${scan.warnings.length} score=${risk.score}`);
    if (scan.critical.length) return await rollback('scan', `static scan red flags: ${scan.critical.join('; ')}`);

    const denied = await this.gate(c, id, version, risk);
    if (denied) {
      await rollback('permission', denied);
      return { ok: false, id, stage: 'permission', denied: true, error: denied, risk };
    }

    let pj: Rec;
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
      if (!isRec(parsed)) throw new Error('package.json is not an object');
      pj = parsed;
    } catch (e) {
      return await rollback('manifest', `package.json unreadable: ${errMsg(e)}`);
    }
    const entry = this.resolveEntry(c.name, pj, pkgDir);
    if (!entry) return await rollback('manifest', 'no runnable bin/main entry found');

    if (deps > 0) {
      const r = await this.npmInstall(pkgDir);
      if (r) return await rollback('deps', r);
      this.log('deps', 'controlled', 'executed', `${id} dependencies installed with --ignore-scripts`);
    }

    const cfg: McpServerConfig = { id: serverId, name: c.name, transport: 'stdio', command: process.execPath, args: [entry], cwd: pkgDir };
    try {
      this.mcp.add(cfg);
      registered = true;
    } catch (e) {
      return await rollback('register', errMsg(e));
    }
    const v = await this.validate(serverId);
    if (!v.ok) return await rollback('validate', v.error);
    this.log('validate', 'automatic', 'executed', `${id} exposes ${v.tools.length} tools`);

    const cap: InstalledCapability = {
      id,
      kind: 'mcp-npm',
      name: c.name,
      version,
      publisher: c.publisher,
      source: c.source,
      dir,
      serverId,
      mcp: cfg,
      risk,
      integrity: str(dist.integrity),
      tools: v.tools,
      installedAt: Date.now()
    };
    return this.commit(cap);
  }

  private async installRemote(c: Candidate): Promise<InstallResult> {
    let url: URL;
    try {
      url = new URL(c.source);
    } catch {
      return this.failLog(c, 'resolve', 'invalid remote URL');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return this.failLog(c, 'resolve', 'unsupported URL scheme');
    if (this.list().some((r) => r.id === c.id)) return this.fail(c.id, 'resolve', 'already installed');
    const risk = scoreRisk({ ...this.signalsOf(c), insecureUrl: url.protocol !== 'https:' });
    const denied = await this.gate(c, c.id, c.version, risk);
    if (denied) return { ok: false, id: c.id, stage: 'permission', denied: true, error: denied, risk };
    const serverId = safeId(c.name);
    const cfg: McpServerConfig = { id: serverId, name: c.name, transport: 'http', url: url.toString() };
    try {
      this.mcp.add(cfg);
    } catch (e) {
      return this.failLog(c, 'register', errMsg(e));
    }
    const v = await this.validate(serverId);
    if (!v.ok) {
      await this.mcp.remove(serverId).catch(() => false);
      this.log('rollback', 'controlled', 'executed', `${c.id}: ${v.error}`);
      return { ok: false, id: c.id, stage: 'validate', error: v.error, risk };
    }
    this.log('validate', 'automatic', 'executed', `${c.id} exposes ${v.tools.length} tools`);
    return this.commit({ id: c.id, kind: 'mcp-remote', name: c.name, version: c.version, publisher: c.publisher, source: url.toString(), serverId, mcp: cfg, risk, tools: v.tools, installedAt: Date.now() });
  }

  private async installSkill(c: Candidate): Promise<InstallResult> {
    const repo = c.source.replace(/^github:/, '');
    if (!GH_REPO.test(repo)) return this.failLog(c, 'resolve', 'invalid GitHub repository');
    if (this.list().some((r) => r.id === c.id)) return this.fail(c.id, 'resolve', 'already installed');
    const cm = await this.getJson(`${GITHUB_API}/repos/${repo}/commits/HEAD`, true);
    if (!cm.ok) return this.failLog(c, 'resolve', cm.rateLimited ? 'github rate limited' : `commit lookup failed: ${cm.error}`);
    const sha = isRec(cm.data) ? str(cm.data.sha) : undefined;
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return this.failLog(c, 'resolve', 'could not pin commit');
    const tr = await this.getJson(`${GITHUB_API}/repos/${repo}/git/trees/${sha}?recursive=1`, true);
    if (!tr.ok) return this.failLog(c, 'resolve', tr.rateLimited ? 'github rate limited' : `tree lookup failed: ${tr.error}`);
    const tree = (isRec(tr.data) ? arr(tr.data.tree) : []).filter(isRec).flatMap((t) => {
      const path = str(t.path);
      return path && t.type === 'blob' ? [{ path, size: num(t.size) ?? 0 }] : [];
    });
    const skillMd = tree.map((t) => t.path).filter((p) => p === 'SKILL.md' || p.endsWith('/SKILL.md')).sort((a, b) => a.length - b.length)[0];
    if (!skillMd) return this.failLog(c, 'resolve', 'no SKILL.md found in repository');
    const prefix = skillMd === 'SKILL.md' ? '' : skillMd.slice(0, -'SKILL.md'.length);
    const files = tree.filter((t) => t.path.startsWith(prefix) && !/(^|\/)(node_modules|\.git)\//.test(t.path));
    if (files.length > MAX_SKILL_FILES) return this.failLog(c, 'resolve', `skill has ${files.length} files (limit ${MAX_SKILL_FILES})`);
    if (files.some((f) => f.size > MAX_SKILL_FILE)) return this.failLog(c, 'resolve', 'skill contains an oversized file');
    this.log('resolve', 'automatic', 'executed', `${repo}@${sha.slice(0, 12)} ${files.length} files under "${prefix}"`);

    const got: { rel: string[]; data: Buffer }[] = [];
    const crit: string[] = [];
    const warn: string[] = [];
    let hasExec = false;
    for (const f of files) {
      const r = await this.getBytes(`${GITHUB_RAW}/${repo}/${sha}/${f.path.split('/').map(encodeURIComponent).join('/')}`, MAX_SKILL_FILE);
      if (!r.ok) return this.failLog(c, 'download', `${f.path}: ${r.error}`);
      const rel = f.path.slice(prefix.length).split('/');
      if (rel.some((x) => !x || x === '..' || x === '.' || x.includes(':') || x.includes('\\'))) return this.failLog(c, 'download', `unsafe path ${f.path}`);
      if (EXEC_EXT.test(f.path)) hasExec = true;
      const s = scanText(rel.join('/'), r.data.toString('utf8'));
      crit.push(...s.critical);
      warn.push(...s.warnings);
      got.push({ rel, data: r.data });
    }
    const md = got.find((g) => g.rel.length === 1 && g.rel[0] === 'SKILL.md');
    if (!md) return this.failLog(c, 'resolve', 'SKILL.md missing after download');
    const fm = parseFrontmatter(md.data.toString('utf8'));
    const rawName = fm.meta.name || c.name;
    const name = rawName.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]+/, '').slice(0, 64);
    if (!name || !(fm.meta.description ?? '').trim()) return this.failLog(c, 'validate', 'SKILL.md needs a name and description');
    const risk = scoreRisk({ ...this.signalsOf(c), hasExecutables: hasExec, scanCritical: crit.slice(0, 10), scanWarnings: warn.slice(0, 10) });
    this.log('scan', toRisk(risk.level), crit.length ? 'failed' : 'executed', `critical=${crit.length} warnings=${warn.length} score=${risk.score}`);
    if (crit.length) return this.failLog(c, 'scan', `static scan red flags: ${crit.slice(0, 5).join('; ')}`);

    const denied = await this.gate(c, c.id, sha.slice(0, 12), risk);
    if (denied) return { ok: false, id: c.id, stage: 'permission', denied: true, error: denied, risk };

    const dir = join(this.skillsDir, name);
    if (existsSync(dir)) return this.failLog(c, 'register', `skill directory "${name}" already exists`);
    try {
      mkdirSync(dir, { recursive: true });
      for (const g of got) {
        const dest = safeJoin(dir, g.rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, g.data);
      }
      const check = parseFrontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
      if (!(check.meta.description ?? '').trim()) throw new Error('installed SKILL.md failed validation');
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      this.log('rollback', 'controlled', 'executed', `${c.id}: ${errMsg(e)}`);
      return { ok: false, id: c.id, stage: 'validate', error: errMsg(e), risk };
    }
    this.log('validate', 'automatic', 'executed', `${c.id} -> ${dir}`);
    return this.commit({ id: c.id, kind: 'skill', name, version: sha.slice(0, 12), publisher: c.publisher, source: `github:${repo}@${sha}`, dir, risk, tools: [], installedAt: Date.now() });
  }

  private async gate(c: Candidate, id: string, version: string, risk: Risk): Promise<string | undefined> {
    if (risk.level === 'low') {
      this.log('permission', 'automatic', 'executed', `${id} low risk (${risk.score}); auto-approved`);
      return undefined;
    }
    const what = c.kind === 'skill' ? 'skill' : c.kind === 'mcp-remote' ? 'remote MCP server' : 'MCP server package';
    const description =
      risk.level === 'high'
        ? `install HIGH-RISK ${what} ${c.name}@${version} from ${c.publisher} (risk ${risk.score}/100); unverified third-party code may access credentials, files and network`
        : `install ${what} ${c.name}@${version} from ${c.publisher} (risk ${risk.score}/100, ${risk.level})`;
    const d: Decision = await this.broker.request(
      { type: 'capability.install', description, params: { id, kind: c.kind, name: c.name, version, publisher: c.publisher, source: c.source, risk } },
      this.actor
    );
    return d.approved ? undefined : `permission denied: ${d.reason}`;
  }

  private resolveEntry(name: string, pj: Rec, pkgDir: string): string | undefined {
    const bin = pj.bin;
    const unscoped = name.slice(name.lastIndexOf('/') + 1);
    let rel: string | undefined;
    if (typeof bin === 'string') rel = bin;
    else if (isRec(bin)) rel = str(bin[unscoped]) ?? str(Object.values(bin).find((x) => typeof x === 'string'));
    rel ??= str(pj.main) ?? 'index.js';
    try {
      const full = safeJoin(pkgDir, rel.replace(/\\/g, '/').split('/').filter((x) => x && x !== '.'));
      return existsSync(full) ? full : undefined;
    } catch {
      return undefined;
    }
  }

  private npmCli(): string | undefined {
    if (this.npmCliOverride) return this.npmCliOverride;
    const d = dirname(process.execPath);
    return [join(d, 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(d, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find((p) => existsSync(p));
  }

  private npmInstall(cwd: string): Promise<string | undefined> {
    const cli = this.npmCli();
    if (!cli) return Promise.resolve('bundled npm not found next to the node executable');
    // SECURITY: --ignore-scripts guarantees no lifecycle script from any dependency ever runs
    const args = [cli, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
    return new Promise((res) => {
      let done = false;
      const finish = (v: string | undefined): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        res(v);
      };
      let proc: ProcLike | undefined;
      const timer = setTimeout(() => {
        proc?.kill();
        finish('npm install timed out');
      }, this.npmMs);
      timer.unref?.();
      try {
        proc = this.spawnFn(process.execPath, args, { cwd, env: { ...process.env, npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false' } });
      } catch (e) {
        finish(`could not start npm: ${errMsg(e)}`);
        return;
      }
      const p = proc;
      p.on('error', (e: Error) => finish(`npm failed: ${e.message}`));
      p.on('close', (code: number | null) => finish(code === 0 ? undefined : `npm exited with code ${code}`));
    });
  }

  private async validate(serverId: string): Promise<{ ok: true; tools: string[] } | { ok: false; error: string }> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const tools = await Promise.race([
        this.mcp.listTools(serverId),
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new Error(`validation timed out after ${this.validateMs}ms`)), this.validateMs);
          timer.unref?.();
        })
      ]);
      if (tools.length < 1) return { ok: false, error: 'server connected but exposes no tools' };
      return { ok: true, tools: tools.map((t) => t.name) };
    } catch (e) {
      return { ok: false, error: `validation failed: ${errMsg(e)}` };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private commit(cap: InstalledCapability): InstallResult {
    this.store.setSetting(STORE_KEY, [...this.list().filter((r) => r.id !== cap.id), cap]);
    this.log('install', toRisk(cap.risk.level), 'executed', `${cap.id} installed (${cap.tools.length} tools)`);
    this.onEvent?.({ type: 'capability.installed', capability: cap });
    return { ok: true, id: cap.id, stage: 'done', risk: cap.risk, capability: cap };
  }

  private dropRecord(id: string): void {
    const cur = this.list();
    if (cur.some((r) => r.id === id)) this.store.setSetting(STORE_KEY, cur.filter((r) => r.id !== id));
  }

  private rmInside(root: string, dir: string): void {
    const r = resolve(root);
    const d = resolve(dir);
    if (d === r || !d.startsWith(r + sep)) throw new Error('refusing to delete outside capability storage');
    rmSync(d, { recursive: true, force: true });
  }

  private fail(id: string, stage: string, error: string): InstallResult {
    return { ok: false, id, stage, error };
  }

  private failLog(c: Candidate, stage: string, error: string): InstallResult {
    this.log('install', toRisk(c.risk.level), 'failed', `${c.id} at ${stage}: ${error}`);
    return this.fail(c.id, stage, error);
  }

  private log(action: string, risk: RiskLevel, decision: AuditEvent['decision'], detail: string): void {
    this.store.addAudit({ ts: Date.now(), kind: 'system', actor: this.actor, action: `capability.${action}`, risk, decision, detail });
  }
}
