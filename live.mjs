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
await say('How much free space is on my C drive? Use the terminal.', s1, (r) => steps(r).includes('run_command') && /\d/.test(r.reply));
await say('Make a folder called jini-test in my Documents folder and put a file hello.txt with the word tea in it', s1, (r) => steps(r).some((t) => ['run_command', 'save_file'].includes(t)) && !/couldn|failed/i.test(r.reply));
await say('Open Notepad and write "one" in it. Then switch to Edge and open example.com there. Then go back to Notepad and add "two".', s1, async () => { const t = (await jini.tools.call('look_at_app', { app: 'notepad' }, { signal: new AbortController().signal, actor: 'jini', origin: 'user' })).message; console.log('   NOTEPAD', t.slice(0, 300).replace(/\n/g, ' / ')); return /one[\s\S]{0,20}two/i.test(t); });
await say('Put Notepad on the left and Edge on the right', s1, (r) => steps(r).includes('switch_app'));
await say('Which Node version is installed here?', s1, (r) => /v?\d\d\.\d/.test(r.reply));
{ const m = jini.sessions.messages(s1).filter((x) => x.role === 'assistant'); const p = m.flatMap((x) => x.parts); const n = (k) => p.filter((x) => x.type === 'aside' && x.kind === k); console.log(`   TRANSCRIPT ${p.filter((x) => x.type === 'tool').length} steps, ${p.filter((x) => x.type === 'tool' && x.ms !== undefined).length} timed, ${n('think').length} thoughts, ${n('say').length} remarks`); for (const x of [...n('think').slice(0, 2), ...n('say').slice(0, 5)]) console.log(`   ${x.kind.toUpperCase()} ${x.text.slice(0, 220).replace(/\n/g, ' ')}`); const g = p.some((x) => x.type === 'tool') && p.filter((x) => x.type === 'tool').every((x) => x.status !== 'running'); if (!g) bad++; console.log(g ? 'PASS' : 'FAIL', 'every step is recorded'); }
const live = async (text, ok) => { const r = await jini.liveDo(text); console.log(`\n>>> LIVE ${text} (${(r.ms / 1000).toFixed(1)} s, by ${r.by}): ${r.say.replace(/\n/g, ' / ')}`); const g = await ok(r); if (!g) bad++; console.log(g ? 'PASS' : 'FAIL', `live: ${text}`); };
const front = async () => (await jini.page.all()).find((w) => w.front)?.exe;
await live('switch to Notepad', async (r) => r.by === 'jini' && (await front()) === 'notepad');
await live('switch back', async (r) => r.by === 'jini' && (await front()) === 'msedge');
await live('scroll down', (r) => r.by === 'jini' && r.ok);
await live('what is this page about?', (r) => /example|domain/i.test(r.say));
console.log(`LIVE done, ${bad} failed`); jini.close(); process.exit(0);
