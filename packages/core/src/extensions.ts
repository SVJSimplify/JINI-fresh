import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PermissionBroker } from './permissions.js';
import type { LLMProvider } from './llm.js';

export interface ExtensionManifest {
  id: string;
  title: string;
  icon: string;
  version: number;
  createdAt: number;
  description: string;
}

interface StoredManifest extends ExtensionManifest {
  versions: number[];
}

export interface ExtensionChangedEvent {
  type: 'extension.changed';
  id: string;
  action: 'created' | 'updated' | 'rollback' | 'removed';
}

export interface ExtensionManagerOptions {
  dataDir: string;
  provider: LLMProvider;
  broker?: PermissionBroker;
  emit?: (e: ExtensionChangedEvent) => void;
}

export const MAX_EXTENSION_BYTES = 300 * 1024;
export const EXTENSION_METHODS = ['goals.list', 'employees.list', 'automations.list', 'audit.list', 'mindmap'] as const;

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const DENY: { re: RegExp; why: string }[] = [
  { re: /<script\b[^>]*\bsrc\s*=/i, why: 'external script' },
  { re: /<link\b/i, why: '<link>' },
  { re: /<iframe\b/i, why: '<iframe>' },
  { re: /<(object|embed|base|frame|frameset)\b/i, why: 'embedded content' },
  { re: /<meta\b[^>]*http-equiv/i, why: 'meta http-equiv' },
  { re: /\bfetch\s*\(/i, why: 'fetch' },
  { re: /\bXMLHttpRequest\b/, why: 'XMLHttpRequest' },
  { re: /\bWebSocket\b/, why: 'WebSocket' },
  { re: /\bEventSource\b/, why: 'EventSource' },
  { re: /\bsendBeacon\b/, why: 'sendBeacon' },
  { re: /\b(Shared)?Worker\s*\(/, why: 'Worker' },
  { re: /\bimportScripts\b/, why: 'importScripts' },
  { re: /\beval\s*\(/, why: 'eval' },
  { re: /\bnew\s+Function\b/, why: 'new Function' },
  { re: /\bFunction\s*\(/, why: 'Function constructor' },
  { re: /(^|[^\w$.])import\s*\(/, why: 'dynamic import' },
  { re: /@import\b/i, why: 'css @import' },
  { re: /url\(\s*['"]?\s*(https?:|\/\/)/i, why: 'external url()' },
  { re: /\b(?:src|href|action|formaction|srcset|poster)\s*=\s*['"]?\s*(https?:|\/\/)/i, why: 'external reference' },
  { re: /\b(?:location\s*(?:=(?!=)|\.(?:href|assign|replace|reload|search|hash|pathname|host|hostname|protocol)\b)|(?:window|self|top|parent|document|globalThis)\s*(?:\.\s*location|\[))/, why: 'page navigation' },
  { re: /\bwindow\.open\b|\bdocument\.(cookie|domain)\b|\b(localStorage|sessionStorage|indexedDB)\b/, why: 'forbidden browser api' }
];

// SECURITY: extensions run sandboxed without network; static denylist is defense in depth, the iframe sandbox + CSP are the real boundary.
export function validateExtensionHtml(html: string): string | undefined {
  if (typeof html !== 'string' || !html.trim()) return 'empty document';
  if (Buffer.byteLength(html, 'utf8') > MAX_EXTENSION_BYTES) return 'document exceeds 300KB';
  if (!/<html[\s>]|<!doctype html/i.test(html)) return 'not an html document';
  for (const d of DENY) if (d.re.test(html)) return `forbidden: ${d.why}`;
  for (const m of html.matchAll(/\b(parent|top|opener|frames)\s*(\.\s*([A-Za-z_$][\w$]*)|\[)/g)) {
    if (!(m[1] === 'parent' && m[3] === 'postMessage')) return `forbidden: ${m[1]} access (only window.parent.postMessage allowed)`;
  }
  return undefined;
}

export function slugify(s: string): string {
  const t = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return t || 'tab';
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function titleFromPrompt(p: string): string {
  const t = p
    .replace(/^\s*(please\s+)?(jini[, ]+)?(add|create|make|build)\s+(me\s+)?(a|an|the)?\s*(new\s+)?(tab|page|panel|view|screen)?\s*(for|to show|that shows|about|of)?\s*/i, '')
    .trim();
  const base = (t || p).trim().replace(/[.!?]+$/, '');
  return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 40) || 'Extension';
}

export function pickMethod(p: string): (typeof EXTENSION_METHODS)[number] {
  const s = p.toLowerCase();
  if (/\b(employee|agent|worker|team|staff)/.test(s)) return 'employees.list';
  if (/\b(automation|schedule|cron|routine)/.test(s)) return 'automations.list';
  if (/\b(audit|activity|log|history|permission)/.test(s)) return 'audit.list';
  if (/\b(mind\s?map|graph|map)\b/.test(s)) return 'mindmap';
  return 'goals.list';
}

export function templateHtml(prompt: string, title: string): string {
  const method = pickMethod(prompt);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
:root{--bg:#04090c;--panel:#071318;--line:#1f4a55;--accent:#27e6ff;--text:#cfeaf0;--dim:#6f98a3;--err:#ff5a5a}
*{box-sizing:border-box}
body{margin:0;padding:16px;background:var(--bg);color:var(--text);font:13px "Segoe UI",system-ui,sans-serif}
h1{margin:0 0 4px;font:600 14px Consolas,monospace;letter-spacing:.18em;color:var(--accent);text-transform:uppercase}
p{margin:0 0 12px;color:var(--dim)}
button{background:none;border:1px solid var(--line);color:var(--text);padding:6px 12px;font:12px Consolas,monospace;cursor:pointer}
button:hover{border-color:var(--accent);color:var(--accent)}
table{width:100%;border-collapse:collapse;margin-top:12px}
th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top;font-size:12px}
th{color:var(--accent);background:var(--panel)}
.err{color:var(--err);margin-top:12px}
</style></head><body>
<h1>${esc(title)}</h1>
<p>${esc(prompt.slice(0, 240))}</p>
<button id="r">REFRESH</button> <span id="s" style="color:var(--dim)"></span>
<div id="o"></div>
<script>
(function(){
var M=${JSON.stringify(method)},n=0,pending={};
var o=document.getElementById('o'),s=document.getElementById('s');
function cell(v){if(v===null||v===undefined)return '';if(typeof v==='object')return JSON.stringify(v);return String(v)}
function render(d){
o.textContent='';
var rows=Array.isArray(d)?d:(d&&Array.isArray(d.nodes)?d.nodes:(d?[d]:[]));
if(!rows.length){o.textContent='No data.';return}
var keys=[];rows.forEach(function(r){if(r&&typeof r==='object')Object.keys(r).forEach(function(k){if(keys.indexOf(k)<0&&keys.length<8)keys.push(k)})});
var t=document.createElement('table'),h=t.createTHead().insertRow();
keys.forEach(function(k){var c=document.createElement('th');c.textContent=k;h.appendChild(c)});
var b=t.createTBody();
rows.slice(0,200).forEach(function(r){var tr=b.insertRow();keys.forEach(function(k){tr.insertCell().textContent=cell(r&&r[k])})});
o.appendChild(t)}
window.addEventListener('message',function(e){
var d=e.data;if(!d||d.type!=='jini.response'||!pending[d.id])return;
var f=pending[d.id];delete pending[d.id];f(d)});
function load(){
var id='t'+(++n);s.textContent='loading';
pending[id]=function(d){
if(d.error){s.textContent='';o.textContent='';var x=document.createElement('div');x.className='err';x.textContent=String(d.error);o.appendChild(x);return}
s.textContent=M;render(d.result)};
window.parent.postMessage({type:'jini.call',id:id,method:M},'*')}
document.getElementById('r').addEventListener('click',load);
load()})();
</script></body></html>`;
}

interface Generated {
  title: string;
  icon: string;
  description: string;
  html: string;
}

const SYSTEM = `You generate ONE self-contained HTML document for a sandboxed UI tab in the Jini desktop app.
Rules: inline <style> and <script> only; no external resources; no <link>, <iframe>, <script src>; never use fetch, XMLHttpRequest, WebSocket, eval, new Function, import(), localStorage, window.open.
Jini data API: window.parent.postMessage({type:'jini.call',id:'<unique>',method:'<m>'},'*') where m is one of ${EXTENSION_METHODS.join(', ')}. The reply arrives via window.addEventListener('message') as {type:'jini.response',id,result?,error?}. Access nothing else on parent.
Style: dark JARVIS look, background #04090c, accent #27e6ff, text #cfeaf0, border #1f4a55, monospace headings. Under 100KB.
Reply with JSON only: {"title":"<=40 chars","icon":"one symbol","description":"one sentence","html":"<!doctype html>..."}`;

function parseGenerated(raw: string): Generated {
  const t = raw.trim();
  const fenced = /^```(?:json|html)?\s*([\s\S]*?)```$/.exec(t);
  const body = fenced ? fenced[1]!.trim() : t;
  if (/^<!doctype html|^<html/i.test(body)) return { title: '', icon: '', description: '', html: body };
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('LLM did not return a document');
  const o = JSON.parse(body.slice(start, end + 1)) as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  return { title: str('title'), icon: str('icon'), description: str('description'), html: str('html') };
}

export class ExtensionManager {
  private readonly root: string;

  constructor(private readonly opts: ExtensionManagerOptions) {
    this.root = join(opts.dataDir, 'extensions');
    mkdirSync(this.root, { recursive: true });
  }

  private dir(id: string): string {
    if (!ID_RE.test(id)) throw new Error('invalid extension id');
    return join(this.root, id);
  }

  private readStored(id: string): StoredManifest | undefined {
    const f = join(this.dir(id), 'manifest.json');
    if (!existsSync(f)) return undefined;
    try {
      const m = JSON.parse(readFileSync(f, 'utf8')) as StoredManifest;
      return Array.isArray(m.versions) && typeof m.version === 'number' ? m : undefined;
    } catch {
      return undefined;
    }
  }

  private writeStored(m: StoredManifest): void {
    writeFileSync(join(this.dir(m.id), 'manifest.json'), JSON.stringify(m, null, 2), 'utf8');
  }

  private pub(m: StoredManifest): ExtensionManifest {
    return { id: m.id, title: m.title, icon: m.icon, version: m.version, createdAt: m.createdAt, description: m.description };
  }

  list(): ExtensionManifest[] {
    const out: ExtensionManifest[] = [];
    for (const e of readdirSync(this.root, { withFileTypes: true })) {
      if (!e.isDirectory() || !ID_RE.test(e.name)) continue;
      const m = this.readStored(e.name);
      if (m) out.push(this.pub(m));
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): ExtensionManifest | undefined {
    const m = this.readStored(id);
    return m ? this.pub(m) : undefined;
  }

  source(id: string, version?: number): { html: string } {
    const m = this.readStored(id);
    if (!m) throw new Error(`unknown extension: ${id}`);
    const v = version ?? m.version;
    if (!m.versions.includes(v)) throw new Error(`unknown version: ${v}`);
    return { html: readFileSync(join(this.dir(id), `v${v}.html`), 'utf8') };
  }

  private async produce(prompt: string): Promise<Generated> {
    const title = titleFromPrompt(prompt);
    if (this.opts.provider.kind === 'rule') return { title, icon: '◇', description: prompt.slice(0, 160), html: templateHtml(prompt, title) };
    let feedback = '';
    let lastErr = 'invalid output';
    for (let i = 0; i < 2; i++) {
      const raw = await this.opts.provider.complete({
        system: SYSTEM,
        messages: [{ role: 'user', content: `Tab request: ${prompt}${feedback}` }],
        json: true,
        maxTokens: 8000
      });
      try {
        const g = parseGenerated(raw);
        const bad = validateExtensionHtml(g.html);
        if (!bad) {
          return {
            html: g.html,
            title: g.title.trim().slice(0, 40) || title,
            icon: g.icon.trim().slice(0, 4) || '◇',
            description: g.description.trim().slice(0, 200) || prompt.slice(0, 160)
          };
        }
        lastErr = bad;
      } catch (e) {
        lastErr = (e as Error).message;
      }
      feedback = `\n\nPrevious output was rejected (${lastErr}). Fix it and obey every rule.`;
    }
    throw new Error(`extension rejected: ${lastErr}`);
  }

  async generate(prompt: string, existingId?: string): Promise<ExtensionManifest> {
    const p = prompt.trim();
    if (!p) throw new Error('prompt required');
    if (p.length > 2000) throw new Error('prompt too long');
    const existing = existingId ? this.readStored(existingId) : undefined;
    if (existingId && !existing) throw new Error(`unknown extension: ${existingId}`);
    if (this.opts.broker) {
      const d = await this.opts.broker.request({ type: 'ui.extension', description: `Generate UI extension: ${p.slice(0, 120)}`, params: { prompt: p } });
      if (!d.approved) throw new Error(`denied: ${d.reason}`);
    }
    const g = await this.produce(p);
    const bad = validateExtensionHtml(g.html);
    if (bad) throw new Error(`extension rejected: ${bad}`);
    let m: StoredManifest;
    if (existing) {
      const v = Math.max(...existing.versions) + 1;
      m = { ...existing, version: v, versions: [...existing.versions, v], description: g.description };
    } else {
      let id = `${slugify(g.title)}-${randomBytes(2).toString('hex')}`;
      while (existsSync(join(this.root, id))) id = `${slugify(g.title)}-${randomBytes(3).toString('hex')}`;
      m = { id, title: g.title, icon: g.icon, version: 1, createdAt: Date.now(), description: g.description, versions: [1] };
      mkdirSync(this.dir(id), { recursive: true });
    }
    writeFileSync(join(this.dir(m.id), `v${m.version}.html`), g.html, 'utf8');
    this.writeStored(m);
    this.opts.emit?.({ type: 'extension.changed', id: m.id, action: existing ? 'updated' : 'created' });
    return this.pub(m);
  }

  rollback(id: string): ExtensionManifest {
    const m = this.readStored(id);
    if (!m) throw new Error(`unknown extension: ${id}`);
    if (m.versions.length < 2) throw new Error('no previous version');
    const versions = m.versions.slice(0, -1);
    const dropped = m.versions[m.versions.length - 1]!;
    const next: StoredManifest = { ...m, versions, version: versions[versions.length - 1]! };
    this.writeStored(next);
    rmSync(join(this.dir(id), `v${dropped}.html`), { force: true });
    this.opts.emit?.({ type: 'extension.changed', id, action: 'rollback' });
    return this.pub(next);
  }

  remove(id: string): boolean {
    const d = this.dir(id);
    if (!existsSync(d)) return false;
    rmSync(d, { recursive: true, force: true });
    this.opts.emit?.({ type: 'extension.changed', id, action: 'removed' });
    return true;
  }
}
