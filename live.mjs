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

// 1. Which of the known services answer and let an app sign in by itself.
{ const { KNOWN } = await import('./packages/core/dist/connect.js'); const { discoverOAuthServerInfo } = await import(createRequire(new URL('./packages/core/package.json', import.meta.url)).resolve('@modelcontextprotocol/sdk/client/auth.js').replace(/^([A-Z]):/, 'file:///$1:'));
  if (/kilo/.test(model)) for (const k of KNOWN) { let st = '', reg = ''; try { const r = await fetch(k.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Jini', version: '0.1' } } }), signal: AbortSignal.timeout(15000) }); st = r.status; const h = r.headers.get('www-authenticate') ?? ''; await r.body?.cancel(); if (st === 401) { const m = /resource_metadata="?([^",\s]+)/.exec(h)?.[1]; const i = await discoverOAuthServerInfo(new URL(k.url), m ? { resourceMetadataUrl: new URL(m) } : undefined); reg = i.authorizationServerMetadata?.registration_endpoint ? 'signs in by itself' : 'NO self registration'; } } catch (e) { st = `${st} ${e.message}`; } console.log(`SERVICE ${k.id}: ${st} ${reg}`); } 
  for (const n of ['todoist', 'zapier', 'figma', 'airtable', 'spotify', 'google calendar']) console.log('FIND', n, JSON.stringify(await jini.connector.find(n).catch((e) => e.message)).slice(0, 400)); }
if (/kilo/.test(model)) for (const w of ['Notion', 'Linear', 'Canva', 'Supabase']) { const stop = new AbortController(); let url = ''; jini.connector.d.open = async (u) => { url = u; setTimeout(() => stop.abort(new Error('test ends here')), 500); }; const e = await jini.connector.connect(w, 'user', stop.signal).then((r) => JSON.stringify(r), (e) => e.message); console.log(`SIGNIN ${w}: ${url ? `opens ${new URL(url).origin}${new URL(url).pathname}` : 'NO PAGE'} | ${e.slice(0, 160)}`); if (!url) bad++; }
const s1 = jini.newSession().id;
await say('What is open in Edge right now?', s1, (r) => steps(r).some((t) => ['use_browser', 'list_windows', 'look_at_app'].includes(t)));
await say('Go to en.wikipedia.org/wiki/Tea in my Edge and tell me the plant it comes from', s1, (r) => /camellia/i.test(r.reply) && steps(r).some((t) => ['use_browser', 'open_url'].includes(t)));
await say('Can you use Edge without an extension?', s1, (r) => /\byes\b|\bcan\b/i.test(r.reply) && !/can.?t|cannot/i.test(r.reply));
await say('What can you do for me? Short.', s1, (r) => r.reply.length > 60);
await say('Connect DeepWiki, then ask it in one line what the repo facebook/react is.', s1, (r) => steps(r).includes('connect') && steps(r).some((t) => /^mcp_deepwiki/.test(t)) && /librar|interface/i.test(r.reply));
await say('Connect my Tally account', s1, (r) => !/connected\b(?!.*not)/i.test(r.reply) || /not|website|app/i.test(r.reply));
await say("My brother Arjun works at Infosys in Hyderabad and I'm saving for a trip to Japan.", s1, () => { const m = jini.fabric.map(); console.log('   MAP', m.things.filter((t) => ['fact', 'person'].includes(t.kind)).map((t) => `${t.name}${t.sub ? ` (${t.sub})` : ''}`).join(' | ')); const f = jini.memory.list().map((x) => `${x.subject} ${x.predicate} ${x.object}`); console.log('   FACTS', f.join(' | ')); return m.things.some((t) => /^arjun$/i.test(t.name)) && f.some((x) => /^Arjun .*Infosys/.test(x)) && !f.some((x) => /^user .*Infosys/.test(x)); });
await say('Remind me every day at 9 am to take my vitamins', s1, () => jini.fabric.map().things.some((t) => /vitamin/i.test(t.name)));
const live = async (text, ok) => { const r = await jini.liveDo(text); console.log(`\n>>> LIVE ${text} (${(r.ms / 1000).toFixed(1)} s, by ${r.by}): ${r.say.replace(/\n/g, ' / ')}`); const g = await ok(r); if (!g) bad++; console.log(g ? 'PASS' : 'FAIL', `live: ${text}`); };
const inEdge = async (re) => { for (let k = 0; k < 20; k++) { if ((await jini.page.windows()).some((w) => re.test(w.title))) return true; await new Promise((r) => setTimeout(r, 500)); } console.log('   windows', JSON.stringify(await jini.page.windows())); return false; };
await live('go to en.wikipedia.org/wiki/Coffee', () => inEdge(/Coffee/));
await live('scroll down', (r) => r.by === 'jini' && r.ok);
await live('what is this page about?', (r) => /coffee/i.test(r.say));
await live('search this site for Green tea and open its article', () => inEdge(/Green tea/i));
await live('which chapter names do you see on this page? name three', (r) => r.say.length > 10);
console.log(`LIVE done, ${bad} failed`); jini.close(); process.exit(0);
