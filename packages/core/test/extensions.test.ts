import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ExtensionManager, templateHtml, validateExtensionHtml, type ExtensionChangedEvent } from '../src/extensions.js';
import { RuleProvider, type LLMProvider, type LLMRequest } from '../src/llm.js';
import { PermissionBroker } from '../src/permissions.js';
import { Store } from '../src/store.js';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'jini-ext-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const doc = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const good = doc('<h1>ok</h1><script>window.parent.postMessage({type:"jini.call",id:"1",method:"goals.list"},"*")</script>');

function fake(replies: string[], seen: LLMRequest[] = []): LLMProvider {
  let i = 0;
  return {
    kind: 'llm',
    async complete(req) {
      seen.push(req);
      return replies[Math.min(i++, replies.length - 1)]!;
    }
  };
}

describe('validateExtensionHtml', () => {
  it('accepts a clean document', () => {
    expect(validateExtensionHtml(good)).toBeUndefined();
    expect(validateExtensionHtml(templateHtml('show my goals', 'Goals'))).toBeUndefined();
  });

  it.each([
    ['<script src="x.js"></script>'],
    ['<link rel="stylesheet" href="a.css">'],
    ['<iframe src="a"></iframe>'],
    ['<script>fetch("/x")</script>'],
    ['<script>new XMLHttpRequest()</script>'],
    ['<script>new WebSocket("ws://a")</script>'],
    ['<script>eval("1")</script>'],
    ['<script>new Function("return 1")()</script>'],
    ['<script>import("./a.js")</script>'],
    ['<script>window.parent.location="x"</script>'],
    ['<script>window.top.document</script>'],
    ['<img src="https://evil/x.png">'],
    ['<style>@import url(a.css)</style>']
  ])('rejects %s', (b) => {
    expect(validateExtensionHtml(doc(b))).toBeTruthy();
  });

  it('rejects oversize and non-html', () => {
    expect(validateExtensionHtml(doc('x'.repeat(301 * 1024)))).toMatch(/300KB/);
    expect(validateExtensionHtml('hello')).toBeTruthy();
    expect(validateExtensionHtml('')).toBeTruthy();
  });
});

describe('ExtensionManager', () => {
  it('rule provider yields deterministic template and emits', async () => {
    const dir = tmp();
    const ev: ExtensionChangedEvent[] = [];
    const m = new ExtensionManager({ dataDir: dir, provider: new RuleProvider(), emit: (e) => ev.push(e) });
    const a = await m.generate('add a tab for my employees');
    expect(a.version).toBe(1);
    expect(a.id).toMatch(/^[a-z0-9-]+$/);
    const html = m.source(a.id).html;
    expect(html).toContain('employees.list');
    expect(validateExtensionHtml(html)).toBeUndefined();
    expect(m.list()).toHaveLength(1);
    expect(ev).toEqual([{ type: 'extension.changed', id: a.id, action: 'created' }]);
  });

  it('uses llm output, versions, rolls back, removes', async () => {
    const dir = tmp();
    const reply = (t: string) => JSON.stringify({ title: t, icon: '$', description: 'd', html: good });
    const ev: ExtensionChangedEvent[] = [];
    const m = new ExtensionManager({ dataDir: dir, provider: fake([reply('Finance'), reply('Finance2')]), emit: (e) => ev.push(e) });
    const a = await m.generate('financial research');
    expect(a.title).toBe('Finance');
    const b = await m.generate('more charts', a.id);
    expect(b.version).toBe(2);
    expect(existsSync(join(dir, 'extensions', a.id, 'v2.html'))).toBe(true);
    const r = m.rollback(a.id);
    expect(r.version).toBe(1);
    expect(existsSync(join(dir, 'extensions', a.id, 'v2.html'))).toBe(false);
    expect(() => m.rollback(a.id)).toThrow(/no previous/);
    expect(m.remove(a.id)).toBe(true);
    expect(m.list()).toHaveLength(0);
    expect(m.remove(a.id)).toBe(false);
    expect(ev.map((e) => e.action)).toEqual(['created', 'updated', 'rollback', 'removed']);
  });

  it('retries once on invalid output then succeeds', async () => {
    const seen: LLMRequest[] = [];
    const bad = JSON.stringify({ title: 'x', icon: 'x', description: 'x', html: doc('<script>fetch("a")</script>') });
    const ok = JSON.stringify({ title: 'Fine', icon: 'x', description: 'x', html: good });
    const m = new ExtensionManager({ dataDir: tmp(), provider: fake([bad, ok], seen) });
    const a = await m.generate('x');
    expect(a.title).toBe('Fine');
    expect(seen).toHaveLength(2);
    expect(seen[1]!.messages[0]!.content).toContain('rejected');
  });

  it('throws when llm keeps producing invalid output', async () => {
    const bad = JSON.stringify({ title: 'x', icon: 'x', description: 'x', html: doc('<iframe src=a></iframe>') });
    const m = new ExtensionManager({ dataDir: tmp(), provider: fake([bad]) });
    await expect(m.generate('x')).rejects.toThrow(/rejected/);
    expect(m.list()).toHaveLength(0);
  });

  it('accepts raw html replies', async () => {
    const m = new ExtensionManager({ dataDir: tmp(), provider: fake([good]) });
    expect((await m.generate('raw page')).version).toBe(1);
  });

  it('blocks path traversal ids', () => {
    const m = new ExtensionManager({ dataDir: tmp(), provider: new RuleProvider() });
    expect(() => m.source('../x')).toThrow();
    expect(() => m.remove('..')).toThrow();
    expect(() => m.rollback('a/b')).toThrow();
  });

  it('creation is automatic risk via broker and audited', async () => {
    const store = new Store(':memory:');
    const broker = new PermissionBroker(store);
    const m = new ExtensionManager({ dataDir: tmp(), provider: new RuleProvider(), broker });
    await m.generate('add a tab for audit log');
    expect(broker.classify({ type: 'ui.extension' })).toBe('automatic');
    expect(store.listAudit().some((a) => a.action === 'ui.extension' && a.risk === 'automatic')).toBe(true);
  });
});
