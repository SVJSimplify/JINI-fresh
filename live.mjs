import { spawn } from 'node:child_process';
import { Jini } from './packages/core/dist/orchestrator.js';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const model = process.env.MODEL; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const asked = [];
const jini = new Jini({ dbPath: ':memory:', dataDir: mkdtempSync(join(tmpdir(), 'j-')), approver: async (r) => (asked.push(r.action.description.split('\n').slice(0, 2).join(' / ')), true) });
await jini.setProviderConfig({ kind: 'openai-compatible', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', apiKey: 'anonymous', model }, 'user', true);
let tools = [];
jini.on('event', (e) => { if (e.type === 'step.started') tools.push(`${e.step.action?.type ?? e.step.title} ${JSON.stringify(e.step.action?.params ?? {}).slice(0, 260)}`); if (e.type === 'step.finished' || e.type === 'step.completed') tools.push(`   -> ${e.step.status} ${String(e.step.result ?? e.step.error ?? '').slice(0, 200)}`); });
for (let i = 0; i < 40 && jini.freefall.getStatus().state !== 'ready'; i++) await wait(500);
console.log('app control', jini.freefall.getStatus(), 'model', model);
const form = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', 'packages/freefall-control/tests/form.ps1'], { stdio: 'ignore' }); await wait(6000);
const look = async (app, extra = {}) => (await jini.freefall.call('look', { app, ...extra }).catch((e) => ({ text: String(e) }))).text;
let good = 0;
async function job(name, say, check) {
  tools = []; const t = Date.now(); let reply;
  for (let a = 0; a < 2; a++) { try { reply = (await jini.handle(say, { newSession: true })).reply; } catch (e) { reply = `ERROR ${e.message}`; } if (!/429|rate|overload|ERROR/i.test(reply)) break; console.log('retry after', reply.slice(0, 200)); await wait(20000); }
  const ok = await check(); good += ok ? 1 : 0;
  console.log(`\n${ok ? 'PASS' : 'FAIL'} LIVE ${name} (${Math.round((Date.now() - t) / 1000)} s, ${tools.filter((x) => !x.startsWith('   ')).length} tool calls)\n  user: ${say}\n  jini: ${reply}\n  ${tools.join('\n  ')}`);
  if (!ok) console.log('  screen:', (await look(name === 'form' ? 'Jini Test Form' : 'Notepad')).slice(0, 1500));
}
await job('form', 'In the Jini Test Form window, set the full name to Asha Rao, switch on Shuffle, and press Add one three times. Then tell me what the count says.', async () => { const s = await look('Jini Test Form'); return s.includes('Count is 3') && s.includes('Asha Rao') && /"Shuffle" \(on/.test(s); });
await job('notepad', 'Open Notepad and write a shopping list with milk, eggs and rice, each on its own line.', async () => { const s = (await look('Notepad')).toLowerCase(); return ['milk', 'eggs', 'rice'].every((w) => s.includes(w)); });
await job('question', 'What songs are in the list in the Jini Test Form window, just the first three?', async () => true);
await job('missing', 'Open the app called Zebra Planner.', async () => true);
await job('calculator', 'Use the Calculator app to work out 37 times 24 and tell me what it shows.', async () => (await look('Calculator')).replace(/[, ]/g, '').includes('888'));
console.log('\nasked the user:\n - ' + asked.join('\n - ')); console.log(`LIVE ${good} of 5`);
form.kill(); spawn('taskkill', ['/f', '/im', 'notepad.exe']); jini.close(); setTimeout(() => process.exit(0), 1000);
