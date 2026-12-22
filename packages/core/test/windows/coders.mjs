// Real coding agents on Windows, as far as that goes without an account.
//   npm i -g @anthropic-ai/claude-code @openai/codex opencode-ai
//   node packages/core/test/windows/coders.mjs
// OpenCode gets a stand-in for its language model, so a whole task runs: start, question, file, result.
import http from 'node:http';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Coders, PermissionBroker, RunLog, Store } from '../../dist/index.js';

let failed = 0;
const ck = (name, ok, note) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `   <- ${JSON.stringify(note)}`}`);
  if (!ok) failed++;
};
const llm = http.createServer((q, r) => {
  let b = '';
  q.on('data', (c) => (b += c)).on('end', () => {
    const j = b ? JSON.parse(b) : {};
    const did = (j.messages ?? []).some((m) => m.role === 'tool');
    const shell = (j.tools ?? []).map((t) => t.function.name).find((n) => /^(bash|shell)$/.test(n));
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (delta, end = null) => r.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: end }] })}\n\n`);
    if (!did && shell) {
      chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: shell, arguments: JSON.stringify({ command: 'echo hi > made.txt', description: 'Makes a file' }) } }] });
      chunk({}, 'tool_calls');
    } else {
      chunk({ role: 'assistant', content: did ? 'I made made.txt.' : 'A title' });
      chunk({}, 'stop');
    }
    r.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => llm.listen(0, '127.0.0.1', r));
const home = mkdtempSync(join(tmpdir(), 'coders-'));
const store = new Store(':memory:');
const asked = [];
const broker = new PermissionBroker(store, async (r) => (asked.push(r.action.type), console.log(`   asked: ${JSON.stringify(r.action.description)}`), true));
let signed = {};
const { npmCliNextTo } = await import('../../dist/coders.js');
const coders = new Coders({
  dataDir: home,
  runs: new RunLog(store.db),
  broker,
  npmCli: npmCliNextTo(),
  env: { ...process.env, OPENCODE_CONFIG_CONTENT: JSON.stringify({ provider: { fake: { npm: '@ai-sdk/openai-compatible', options: { baseURL: `http://127.0.0.1:${llm.address().port}/v1`, apiKey: 'k' }, models: { m: { name: 'm' } } } }, model: 'fake/m' }) },
  getSigned: () => signed,
  setSigned: (v) => (signed = v)
});
for (const c of coders.list()) console.log(`   ${c.name}: ${c.installed ? c.path : 'not here'}`);
ck('finds Claude Code, Codex and OpenCode', ['claude', 'codex', 'opencode'].every((id) => coders.path(id)), coders.list());
for (const id of ['claude', 'codex', 'opencode']) {
  const t = Date.now();
  const r = await coders.check(id);
  console.log(`--- ${id} (${((Date.now() - t) / 1000).toFixed(1)} s): ${r.say} ${JSON.stringify(r.init?.agentInfo ?? null)} sign-in ways: ${JSON.stringify((r.init?.authMethods ?? []).map((m) => m.name))}`);
  ck(`${id} starts and shakes hands`, r.init?.protocolVersion === 1, r);
  ck(`${id} is either ready or says it needs a sign-in`, r.ok || /not signed in/.test(r.say), r.say);
}
const folder = mkdtempSync(join(tmpdir(), 'project-'));
const r = await coders.work({ id: 'opencode', folder, task: 'Make a file called made.txt' }).catch((e) => ({ status: 'error', result: e.message }));
console.log(`--- opencode task: ${JSON.stringify(r).slice(0, 700)}`);
ck('OpenCode does a whole task through Jini', r.status === 'done' && existsSync(join(folder, 'made.txt')), r);
ck('and asked before it ran a command', asked.includes('coder.permission'), asked);
llm.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
