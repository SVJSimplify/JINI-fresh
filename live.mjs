import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { Jini } from './packages/core/dist/index.js';
let calls = 0; const real = globalThis.fetch; globalThis.fetch = (u, o) => { if (String(u?.url ?? u).includes('kilo.ai') && String(u?.url ?? u).includes('chat')) calls++; return real(u, o); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const jini = new Jini({ dbPath: ':memory:', dataDir: mkdtempSync(join(tmpdir(), 'j-')), learnAfterMs: 1e9, background: true, approver: async (r) => (console.log('   ASKED:', r.actor, r.action.type, r.action.description.split('\n')[0]), true) });
await jini.setProviderConfig({ kind: 'openai-compatible', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', apiKey: 'anonymous', model: process.env.MODEL }, 'user', true);
jini.workforce.create({ name: 'Scout', role: 'Researches products and prices on the web' });
const REQ = ['Find three good laptops for college under 60,000 rupees and compare them in a short table', 'Research how solar panels work and then save a one page explanation for a 10 year old as a file',
  'Find the latest news about ISRO, summarise it in five lines and save it as a note', 'Make a birthday plan for my sister Meera: three gift ideas under 2000 rupees and a short message, and save it as a file',
  'Compare HDFC and ICICI savings interest rates and then explain in simple words which is better', 'Make a 5 day revision timetable for my maths exam, save it as a csv file and set a reminder for tomorrow at 9'];
const run = async (q) => { const c0 = calls, t = Date.now(); const s = jini.newSession().id; const r = await jini.handle(q, { sessionId: s }); if (!r.job) return { q, state: 'answered directly', calls: calls - c0, sec: (Date.now() - t) / 1000, steps: 0, actions: r.goal.plan.length, answer: r.reply };
  const id = jini.jobs.list(s)[0].id; let j; for (let i = 0; i < 300; i++) { j = jini.jobs.get(id); if (!['working', 'waiting'].includes(j.state) || j.asks) break; await wait(2000); } jini.jobs.stop(id);
  return { q, state: j.asks ? `asks: ${j.waits}` : j.state, calls: calls - c0, sec: (Date.now() - t) / 1000, steps: j.steps.filter((x) => !x.check).length, actions: j.steps.reduce((n, x) => n + x.tools.length, 0), used: j.used?.length ?? 0, plan: j.steps.map((x) => `${x.text} [${x.who}] ${x.state}`), answer: j.answer }; };
for (const pass of ['NOTHING LEARNED', 'AFTER LEARNING']) { const all = []; console.log(`##### ${pass}`);
  for (const q of REQ) { const r = await run(q); all.push(r); console.log(`${r.state} | ${r.steps} steps, ${r.actions} actions, ${r.calls} model calls, ${r.sec.toFixed(0)} s, notes used ${r.used} | ${q}\n     ${(r.plan ?? []).join('\n     ')}\n     = ${r.answer.replace(/\n/g, ' / ').slice(0, 260)}`); await wait(2500); }
  const sum = (k) => all.reduce((n, x) => n + x[k], 0); console.log(`SUM ${pass}: ${all.filter((x) => x.state === 'done').length} of 6 done, ${sum('steps')} steps, ${sum('actions')} actions, ${sum('calls')} model calls, ${sum('sec').toFixed(0)} s`); console.log('NOTES', jini.fabric.list('howto').length); }
jini.close(); process.exit(0);
