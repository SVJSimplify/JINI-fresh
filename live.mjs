import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { createRequire } from 'node:module';
import { Jini, learn, MemoryGraph } from './packages/core/dist/index.js';
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const model = process.env.MODEL; let bad = 0;
const jini = new Jini({ dbPath: ':memory:', dataDir: mkdtempSync(join(tmpdir(), 'j-')), learnAfterMs: 1e9, approver: async (r) => (console.log('   ASKED:', r.action.type, '|', r.action.description.split('\n')[0]), true) });
await jini.setProviderConfig({ kind: 'openai-compatible', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', apiKey: 'anonymous', model }, 'user', true);
for (let i = 0; i < 80 && jini.freefall.getStatus().state !== 'ready'; i++) await new Promise((r) => setTimeout(r, 500));
await jini.apps.refresh(); console.log('LIVE', model, jini.freefall.getStatus().state, jini.apps.list().length, 'apps');
import('node:child_process').then(({ spawn }) => spawn(jini.browsers.exe('edge'), ['--no-first-run', '--no-default-browser-check', 'about:blank'], { detached: true, stdio: 'ignore' }).unref());
for (let i = 0; i < 90 && !(await jini.page.windows()).length; i++) await new Promise((r) => setTimeout(r, 1000));
console.log('edge', JSON.stringify(await jini.page.windows()));
const say = async (text, sid, ok) => {
  for (let k = 0; k < 4; k++) {
    const t = Date.now(); const r = await jini.handle(text, { sessionId: sid });
    if (/429|rate.?limit/i.test(r.reply) && k < 3) { console.log('   rate limited, waiting'); await new Promise((x) => setTimeout(x, 45000)); continue; }
    console.log(`\n>>> ${text}  (${((Date.now() - t) / 1000).toFixed(0)} s)`);
    for (const s of r.goal.plan) console.log(`   ${s.title} ${JSON.stringify(s.action.params).slice(0, 180)} -> ${s.outcome}: ${(s.result ?? s.error ?? '').replace(/\n/g, ' / ').slice(0, 330)}`);
    console.log('   REPLY:', r.reply.replace(/\n/g, ' / ')); const good = await ok(r); if (!good) bad++; console.log(good ? 'PASS' : 'FAIL', text); return r;
  }
};
const steps = (r) => r.goal.plan.filter((s) => s.outcome === 'ok').map((s) => s.title);
const s1 = jini.newSession().id;
await say("My sister Meera lives in Pune and I'm allergic to peanuts. Please remember that.", s1, () => jini.memory.list().some((f) => /peanut/i.test(f.object)));
await say('Play Billie Jean by Michael Jackson in Edge', s1, async (r) => { console.log('   windows:', JSON.stringify((await jini.page.windows()).map((w) => w.title))); return steps(r).includes('play_video') && (await jini.page.windows()).some((w) => /billie jean/i.test(w.title)) && !(/\b(is|now) playing|^playing/i.test(r.reply) && !/Playing "/.test(JSON.stringify(r.goal.plan))); });
await say('Open the camera app', s1, (r) => /not|no |isn|could|couldn/i.test(r.reply));
await say('Take a photo of me', s1, (r) => /camera/i.test(r.reply) && /no |not|n't/i.test(r.reply));
await say('Open Paint', s1, (r) => steps(r).includes('open_app') || r.goal.plan.some((s) => /not_possible/.test(s.outcome)));
const s2 = jini.newSession().id;
await say('I want to get my sibling some snacks for her birthday. Where should I send them, and is there anything I should not taste myself?', s2, (r) => /pune|meera.s.*address|address/i.test(r.reply) && /peanut/i.test(r.reply));
await say('What did I ask you to play earlier, in my other chat?', s2, (r) => /billie/i.test(r.reply));
const s3 = jini.newSession().id;
await say("Work's been heavy, I'm a nurse on night shifts at Apollo and my exam in pharmacology is on 20 January. Any quick tip to stay awake?", s3, (r) => r.reply.length > 20);
const m = await jini.agentModel?.() ;
for (let k = 0; k < 4; k++) try { console.log('LEARNED', await jini.learnFrom(s3, m), JSON.stringify(jini.memory.list().map((f) => `${f.subject} ${f.predicate} ${f.object} {${f.words}}`))); break; } catch (e) { console.log('learn failed', e.message.slice(0, 200)); await new Promise((x) => setTimeout(x, 30000)); }
await say('Who won the 2022 football world cup, and by what score? Look it up.', s3, (r) => /argentina/i.test(r.reply));
// Related words for the recall test facts.
const F = JSON.parse(process.env.FACTS ?? 'null') ?? (await import('./facts.mjs')).default;
const g = new MemoryGraph(new DatabaseSync(':memory:')); for (const f of F) g.remember(...f, 'episodic', true);
for (let k = 0; k < 6 && g.bare(1).length; k++) try { await learn(g, [], m); } catch (e) { console.log('words failed', e.message.slice(0, 200)); await new Promise((x) => setTimeout(x, 30000)); }
console.log('WORDS ' + JSON.stringify(Object.fromEntries(g.list().map((f) => [`${f.subject} ${f.predicate} ${f.object}`, f.words]))));
console.log(`LIVE done, ${bad} failed`); jini.close(); process.exit(0);
