import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { Jini } from './packages/core/dist/index.js';
import { makePlan, mayNeedPlan } from './packages/core/dist/plan.js';
const model = process.env.MODEL; let bad = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const jini = new Jini({ dbPath: ':memory:', dataDir: mkdtempSync(join(tmpdir(), 'j-')), learnAfterMs: 1e9, background: true, approver: async (r) => (console.log('   ASKED:', r.actor, r.action.type, '|', r.action.description.split('\n')[0]), true) });
await jini.setProviderConfig({ kind: 'openai-compatible', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', apiKey: 'anonymous', model }, 'user', true);
for (let i = 0; i < 80 && jini.freefall.getStatus().state !== 'ready'; i++) await wait(500);
await jini.apps.refresh(); console.log('LIVE', model);
const m = await jini.agentModel();
jini.workforce.create({ name: 'Scout', role: 'Researches products and prices on the web' });
const ck = (n, ok, note) => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : JSON.stringify(note)?.slice(0, 600)); };
console.log('##### PLANS');
const REQ = ['open Spotify', "what's the weather in Pune tomorrow?", 'sure', 'Play Billie Jean by Michael Jackson and turn it up',
  'Find three good laptops for college under 60,000 rupees and compare them in a short table', 'Plan a weekend in Goa from Pune: trains or flights, a hotel near the beach and what to do on Sunday',
  'Organise my exam revision: I have physics on 5 January and maths on 9 January, make a day by day timetable and set reminders for each day', 'Research how solar panels work, then write a one page explanation a 10 year old would understand',
  'Look up the latest news about ISRO, summarise it, and open the best article in my browser', 'Make a birthday plan for my sister Meera: gift ideas under 2000, a cake shop in Chennai and a message for her',
  'Fix the login bug in D:\\shop, run the tests and tell me what was wrong', 'Find out which of HDFC and ICICI gives a better savings rate and explain the difference'];
for (const q of REQ) { const t = Date.now(); if (!mayNeedPlan(q)) { console.log(`\n[${q}] -> no plan asked for`); continue; }
  let d; for (let k = 0; k < 3; k++) try { d = await makePlan(m, q, jini.planContext()); break; } catch (e) { d = 'ERROR ' + e.message; await wait(20000); }
  console.log(`\n[${q}] (${((Date.now() - t) / 1000).toFixed(1)} s) ->`, d === null ? 'simple' : typeof d === 'string' ? d : `GOAL ${d.goal}`); if (d?.steps) for (const s of d.steps) console.log(`   ${s.id} ${s.text} [${s.who}${s.why ? ': ' + s.why : ''}] needs ${s.needs.join(',') || '-'}`); }
console.log('\n##### TALKING WHILE A JOB RUNS');
const s = jini.newSession().id; const said = () => jini.sessions.messages(s).filter((x) => x.role === 'assistant').map((x) => x.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' '));
const chat = ['What is the capital of Kenya?', 'Tell me a one line joke.', 'What is 17 times 23?', 'Say good morning in Tamil.', 'Name three primary colours.'];
const talk = async () => { const out = []; for (const c of chat) { const t = Date.now(); const r = await jini.handle(c, { sessionId: s }); out.push((Date.now() - t) / 1000); console.log(`   ${out.at(-1).toFixed(1)} s  ${c} -> ${r.reply.replace(/\n/g, ' / ').slice(0, 140)}`); } return out; };
const before = await talk();
const t0 = Date.now(); const r = await jini.handle('Find three good budget mechanical keyboards and compare them in a short table with prices', { sessionId: s });
console.log('   job answer:', r.reply, `${((Date.now() - t0) / 1000).toFixed(1)} s, job`, r.job); ck('a bigger request becomes a job at once', !!r.job && Date.now() - t0 < 12000, r.reply);
const during = await talk(); const open = jini.jobs.open().length; const avg = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
console.log(`TIMES without a job ${avg(before)} s, with a job ${avg(during)} s (job still running at the end: ${!!open})`);
const how = await jini.handle('How is the keyboard thing going?', { sessionId: s }); console.log('   HOW:', how.reply.slice(0, 400).replace(/\n/g, ' / '));
if (jini.jobs.open().length) { const c = await jini.handle('Make it only wireless keyboards please', { sessionId: s }); console.log('   CHANGE:', c.reply.slice(0, 300), '| notes', JSON.stringify(jini.jobs.list(s)[0].notes)); ck('a change reaches the running job', jini.jobs.list(s)[0].notes.length > 0 || !jini.jobs.open().length, jini.jobs.list(s)[0].notes); }
const show = (j) => { console.log(`   JOB #${j.no} ${j.goal} [${j.state}] ${j.waits ?? ''}`); for (const x of j.steps) console.log(`     - ${x.text} (${x.who}) ${x.state}${x.replaced ? ' replaced' : ''}: ${x.tools.map((y) => `${y.tool}=${y.status}`).join(' ')} | ${(x.result ?? '').replace(/\n/g, ' / ').slice(0, 260)}`); console.log('     EVIDENCE', j.evidence, '\n     ANSWER', j.answer.replace(/\n/g, ' / ').slice(0, 900)); };
for (let i = 0; i < 200 && jini.jobs.open().some((j) => !j.asks); i++) await wait(3000);
jini.jobs.list(s).forEach(show); ck('the job ends with a result', ['done', 'partly'].includes(jini.jobs.list(s)[0].state), jini.jobs.list(s)[0].state);
await wait(4000); ck('the result was told in the chat by itself', jini.jobs.list(s)[0].asks || said().some((x) => x.includes('Done') || x.includes('done')), said().slice(-2)); console.log('   LAST', said().at(-1).slice(0, 300).replace(/\n/g, ' / '));
console.log('\n##### ON THE SCREEN');
const s2 = jini.newSession().id; const q = await jini.handle('Open Notepad, then write a shopping list with milk, eggs and bread in it, and after that open Paint', { sessionId: s2 }); console.log('   ', q.reply.slice(0, 300), 'job', q.job);
for (let i = 0; i < 120 && jini.jobs.open().some((j) => !j.asks); i++) await wait(3000); jini.jobs.list(s2).forEach(show);
const w = await jini.freefall.call('windows', {}); const names = w.map((x) => `${x.app}: ${x.title}`); const np = await jini.freefall.call('look', { app: 'Notepad' }).catch((e) => ({ text: e.message }));
ck('Notepad has the list and Paint is open', /milk/i.test(np.text) && /bread/i.test(np.text) && names.some((n) => /paint/i.test(n)), { names, np: np.text?.slice(0, 300) });
console.log(`LIVE done, ${bad} failed`); jini.close(); process.exit(0);
