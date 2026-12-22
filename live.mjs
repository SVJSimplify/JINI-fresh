import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { Jini } from './packages/core/dist/index.js';
const model = process.env.MODEL; let bad = 0;
const jini = new Jini({ dbPath: ':memory:', dataDir: mkdtempSync(join(tmpdir(), 'j-')), learnAfterMs: 1e9, approver: async (r) => (console.log('   ASKED:', r.action.type, '|', r.action.description.split('\n')[0]), true) });
await jini.setProviderConfig({ kind: 'openai-compatible', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', apiKey: 'anonymous', model }, 'user', true);
for (let i = 0; i < 80 && jini.freefall.getStatus().state !== 'ready'; i++) await new Promise((r) => setTimeout(r, 500));
await jini.apps.refresh(); console.log('LIVE', model, 'context', await jini.contextOf(await jini.agentModel()));
const say = async (text, sid, ok) => { for (let k = 0; k < 4; k++) { const t = Date.now(); const r = await jini.handle(text, { sessionId: sid });
  if (/429|rate.?limit/i.test(r.reply) && k < 3) { console.log('   rate limited, waiting'); await new Promise((x) => setTimeout(x, 45000)); continue; }
  console.log(`\n>>> ${text.slice(0, 200)}  (${((Date.now() - t) / 1000).toFixed(0)} s)`); for (const s of r.goal.plan) console.log(`   ${s.title} ${JSON.stringify(s.action.params).slice(0, 200)} -> ${s.outcome}: ${(s.result ?? s.error ?? '').replace(/\n/g, ' / ').slice(0, 400)}`);
  console.log('   REPLY:', r.reply.replace(/\n/g, ' / ').slice(0, 900)); const good = await ok(r); if (!good) bad++; console.log(good ? 'PASS' : 'FAIL', text.slice(0, 80)); return r; } };
const s = jini.newSession().id;
await say('Make an agent called Scout that researches products and answers with a short list and links.', s, () => !!jini.workforce.findByName('Scout'));
await say('Ask Scout to find three good budget mechanical keyboards.', s, () => { const a = jini.workforce.findByName('Scout'); console.log('   RUNS', JSON.stringify(jini.runs.of(a.id).map((x) => ({ st: x.status, steps: x.steps.map((y) => `${y.what}:${y.status}`), r: x.result.slice(0, 200) })))); return a.stats.done >= 1; });
await say('What agents do I have, and what did they do?', s, (r) => /scout/i.test(r.reply) && /keyboard/i.test(r.reply));
await say('Which coding agents are on this PC?', s, (r) => /claude|codex|opencode/i.test(r.reply));
const s2 = jini.newSession().id; jini.sessions.append(s2, 'user', [{ type: 'text', text: 'My locker number at work is 318 and the wedding is on 9 May.' }]); jini.sessions.append(s2, 'assistant', [{ type: 'text', text: 'Noted.' }]);
const filler = 'Here is another paragraph of my diary about the garden, the weather and the neighbours. '.repeat(60);
for (let i = 0; i < 30; i++) { jini.sessions.append(s2, 'user', [{ type: 'text', text: `Part ${i}. ${filler}` }]); jini.sessions.append(s2, 'assistant', [{ type: 'text', text: 'OK, next part.' }]); }
await say('Going back to the start of this chat: what is my locker number?', s2, (r) => { console.log('   SUMMARY', (jini.sessions.summary(s2)?.text ?? 'none').slice(0, 500).replace(/\n/g, ' / ')); return /318/.test(r.reply); });
console.log(`LIVE done, ${bad} failed`); jini.close(); process.exit(0);
