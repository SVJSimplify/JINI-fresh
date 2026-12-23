// Runs on Windows against the built core and the built helper: the real Start menu, real apps, real browsers.
//   node packages/core/test/windows/apps.mjs          (set JINI_FREEFALL_EXE)
//   JINI_NET=1 also searches the web and plays a video.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Jini } from '../../dist/index.js';

let failed = 0;
const ck = (name, ok, note) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || note === undefined ? '' : `   <- ${JSON.stringify(note).slice(0, 900)}`}`);
  if (!ok) failed++;
};
const until = async (f, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    const v = await f();
    if (v) return v;
  }
};
const home = mkdtempSync(join(tmpdir(), 'jini-'));
const jini = new Jini({ dbPath: ':memory:', dataDir: home, approver: async (r) => (console.log(`   asked: ${r.action.description.split('\n')[0]}`), true) });
await until(() => jini.freefall.getStatus().state === 'ready', 40000);
ck('app control is ready', jini.freefall.getStatus().state === 'ready', jini.freefall.getStatus());
const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user', sessionId: jini.newSession().id };
const call = async (tool, args) => {
  const t = Date.now();
  const o = await jini.tools.call(tool, args, ctx);
  console.log(`--- ${tool} ${JSON.stringify(args)} (${((Date.now() - t) / 1000).toFixed(1)} s) ${o.status}: ${o.message.slice(0, 700)}`);
  return o;
};

const t0 = Date.now();
const read = await jini.apps.refresh().catch((e) => ({ error: e.message }));
const apps = jini.apps.list();
console.log(`${apps.length} apps in ${Date.now() - t0} ms: ${apps.slice(0, 60).map((a) => a.name).join(', ')}`);
ck('reads the installed apps', apps.length > 10, read);
ck('every app can be started from the list', apps.every((a) => typeof a.data.launch === 'string' && a.data.launch), apps.find((a) => !a.data.launch));
ck('leaves out uninstallers and manuals', !apps.some((a) => /uninstall|module docs|website/i.test(a.name)), apps.map((a) => a.name));
const named = (q) => { const r = jini.apps.lookup(q); return 'app' in r ? r.app.name : r.close.map((a) => a.name); };
ck('"edge" is Microsoft Edge', named('edge') === 'Microsoft Edge', named('edge'));
ck('"chrome" is Google Chrome', named('chrome') === 'Google Chrome', named('chrome'));

const { APPDATA } = process.env;
const lnk = join(APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Jini Test Paint.lnk');
execFileSync('powershell', ['-NoProfile', '-Command', `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}'); $s.TargetPath='C:\\Windows\\System32\\charmap.exe'; $s.Save()`]);
const seen = Date.now();
ck('a new app shows up by itself', await until(() => jini.apps.list().some((a) => a.name === 'Jini Test Paint'), 30000), jini.apps.list().length);
console.log(`   after ${((Date.now() - seen) / 1000).toFixed(1)} s`);
let o = await call('open_app', { app: 'jini test paint' });
ck('opens it from the list and sees its window', o.status === 'ok' && /^Opened/.test(o.message), o);
o = await call('look_at_app', { app: 'charmap' });
ck('looks at it', o.status === 'ok', o);
rmSync(lnk);
ck('and goes away when it is removed', await until(() => !jini.apps.list().some((a) => a.name === 'Jini Test Paint'), 30000));
execFileSync('taskkill', ['/f', '/im', 'charmap.exe'], { stdio: 'ignore' });
o = await call('open_app', { app: 'Photoshop Ultra' });
ck('says when an app is not there', o.status === 'not_possible', o);
o = await call('find_app', { query: 'browser' });
ck('finds apps by purpose', /Edge/.test(o.message) && /Chrome/.test(o.message), o);
o = await call('take_photo', {});
ck('no camera: says so without asking', o.status === 'not_possible' && /no camera/i.test(o.message), o);



// A browser nobody has ever opened keeps its first window to itself for a while, so it is started once.
const edgeExe = jini.browsers.exe('edge');
spawn(edgeExe, ['--no-first-run', '--no-default-browser-check', 'about:blank'], { detached: true, stdio: 'ignore' }).unref();
ck('Edge comes up', await until(async () => (await jini.page.windows()).some((w) => w.exe === 'msedge'), 60000), await jini.desktop.windows());
o = await call('open_url', { url: 'https://example.com', browser: 'edge' });
ck('opens a page in Edge and says what it shows', o.status === 'ok' && /in Edge/.test(o.message) && (!process.env.JINI_NET || /The window shows "Example Domain"/.test(o.message)), o);
o = await call('open_url', { url: 'https://example.com', browser: 'edge', profile: 'Nobody' });
ck('an unknown profile is not guessed', o.status === 'not_possible' && /profile/.test(o.message), o);
o = await call('open_url', { url: 'https://example.com', browser: 'brave' });
ck('a browser that is not here is named as such', o.status === 'not_possible' && /not installed/.test(o.message), o);

// A page with a player like YouTube's: it is paused, and only its button says so.
writeFileSync(join(home, 'player.html'), '<title>Jini Test Song</title><h1>Player</h1><button aria-label="Play keyboard shortcut k" onclick="this.ariaLabel=this.ariaLabel[1]===\'l\'?\'Pause keyboard shortcut k\':\'Play keyboard shortcut k\'">o</button>');
spawn(edgeExe, [pathToFileURL(join(home, 'player.html')).href], { detached: true, stdio: 'ignore' }).unref();
const song = await until(async () => (await jini.page.windows()).find((w) => /Jini Test Song/.test(w.title)), 20000);
ck('sees that nothing plays when it may not press', song && (await jini.page.plays(song, 'Jini Test Song', false, undefined, 4000)) === 'paused', song);
ck('presses Play once and sees that it plays', song && (await jini.page.plays(song, 'Jini Test Song', true)) === 'playing');

if (process.env.JINI_NET) {
  for (const [name, only] of [['Exa', 'Exa'], ['Parallel', 'Parallel'], ['DuckDuckGo', 'DuckDuckGo']]) {
    jini.search.resting.clear();
    for (const s of ['Exa', 'Parallel']) if (s !== only) jini.search.resting.set(s, Date.now() + 1e6);
    const r = await jini.search.search('who won the 2022 FIFA world cup final', 5).catch((e) => ({ error: e.message }));
    console.log(`--- search by ${name}: ${JSON.stringify(r).slice(0, 700)}`);
    if (only !== 'DuckDuckGo') ck(`${name} answers with 3 or more results`, r.by === only && r.results.length >= 3 && r.results.every((x) => x.snippet), r);
  }
  jini.search.resting.clear();
  o = await call('web_search', { query: 'latest stable Node.js LTS version' });
  ck('all results reach the model', (o.message.match(/^\d\. /gm) ?? []).length >= 3 && o.message.length < 6000, o);
  o = await call('read_webpage', { url: 'https://en.wikipedia.org/wiki/Billie_Jean' });
  ck('reads a page', o.status === 'ok' && /Michael Jackson/.test(o.message), o);
  o = await call('play_video', { query: 'Billie Jean Michael Jackson', browser: 'edge' });
  console.log(`   media: ${JSON.stringify(await jini.page.media().catch((e) => e.message))}`);
  const w = await jini.page.windows();
  console.log(`   windows: ${JSON.stringify(w)}`);
  if (w[0]) console.log((await jini.freefall.call('look', { pid: w[0].pid, }).catch((e) => ({ text: e.message }))).text.slice(0, 5000));
  ck('finds the right video', o.status === 'ok' && /Billie Jean/.test(o.message), o);
  ck('sees its window', /Billie Jean/.test(w.map((x) => x.title).join()) , w);
  o = await call('open_url', { url: 'https://www.youtube.com/watch?v=9bZkp7q19f0' });
  ck('does not open a made-up video link', o.status === 'not_possible' && /GANGNAM/i.test(o.message), o);
}
// Jini's own browser: the Edge that is already here, without a window, in a profile of its own.
if (process.env.JINI_NET) {
  const wins = (await jini.page.windows()).length;
  o = await call('web_open', { url: 'https://en.wikipedia.org/wiki/Tea' });
  ck('reads a page in its own Edge', o.status === 'ok' && /Camellia sinensis/.test(o.message), o);
  o = await call('web_use', { steps: [{ do: 'type', on: 'Search Wikipedia', text: 'Billie Jean' }, { do: 'keys', keys: 'enter' }] });
  ck('types and searches there', o.status === 'ok' && /Michael Jackson/.test(o.message), o);
  ck('and shows no window for it', (await jini.page.windows()).length === wins, await jini.page.windows());
}

// The user's own Edge, with no extension: read it, change tabs, click and type.
const rows = Array.from({ length: 120 }, (_, i) => `<p>Line ${i + 1}</p>`).join('');
writeFileSync(join(home, 'work.html'), `<title>Jini Work Page</title><h1 id=h>Not saved</h1><button onclick="h.textContent='Saved draft '+n.value">Save draft</button><label>Note <input id=n></label>${rows}`);
spawn(edgeExe, [pathToFileURL(join(home, 'work.html')).href], { detached: true, stdio: 'ignore' }).unref();
ck('the work page comes up', await until(async () => (await jini.page.windows()).some((w) => /Jini Work Page/.test(w.title)), 20000), await jini.page.windows());
o = await call('use_browser', { do: 'read' });
ck('reads the page and the tabs in Edge itself', o.status === 'ok' && /Not saved/.test(o.message) && /Jini Test Song/.test(o.message), o);
o = await call('use_browser', { do: 'switch_tab', tab: 'test song' });
ck('switches the tab', o.status === 'ok' && !!(await until(async () => (await jini.page.windows()).some((w) => /^Jini Test Song/.test(w.title)), 5000)), o);
o = await call('use_browser', { do: 'switch_tab', tab: 'work page' });
o = await call('use_browser', { do: 'act', steps: [{ do: 'type', on: 'Note', text: 'tea' }, { do: 'click', on: 'Save draft' }] });
ck('types and clicks on the page', o.status === 'ok' && /Saved draft tea/.test(o.message), o);

// The live bar: plain commands in the app in front, with no language model.
const live = async (text) => {
  const r = await jini.liveDo(text);
  console.log(`--- live "${text}" ${r.ms} ms by ${r.by}: ${r.say}`);
  return r;
};
const page = async () => (await call('use_browser', { do: 'read' })).message;
let l = await live('scroll down');
ck('live: scrolls', l.by === 'jini' && l.ok, l);
l = await live('go to the top');
ck('live: goes to the top', l.by === 'jini' && l.ok, l);
l = await live('click the Note field');
l = await live('press ctrl a');
l = await live('type live words');
ck('live: types where the cursor is', l.by === 'jini' && l.ok, l);
l = await live('click Save draft');
ck('live: clicks by name', l.by === 'jini' && l.ok && /Saved draft live words/.test(await page()), l);
l = await live('new tab');
ck('live: opens a tab', l.ok && !!(await until(async () => (await jini.page.windows()).some((w) => /^New tab/i.test(w.title)), 5000)), await jini.page.windows());
l = await live('close this tab');
ck('live: closes it again', l.ok && !!(await until(async () => (await jini.page.windows()).some((w) => /^Jini Work Page/.test(w.title)), 5000)), await jini.page.windows());
l = await live('open notepad, then type hello from the live bar');
ck('live: two things in a row', l.by === 'jini' && l.ok && /hello from the live bar/.test((await call('look_at_app', { app: 'notepad' })).message), l);
o = await call('open_app', { app: 'Notepad' });
ck('an open app comes up instead of a second one', o.status === 'ok' && /already open/.test(o.message) && (await jini.page.all()).filter((w) => w.exe === 'notepad').length === 1, o);
const front = async () => (await jini.page.all()).find((w) => w.front)?.exe;
l = await live('switch to Edge');
ck('live: switches to another app', l.by === 'jini' && l.ok && (await front()) === 'msedge', [l, await front()]);
l = await live('switch back');
ck('live: and back', l.by === 'jini' && l.ok && (await front()) === 'notepad', [l, await front()]);
l = await live('put Edge and Notepad side by side');
ck('live: side by side', l.by === 'jini' && l.ok, l);
l = await live('minimize Notepad');
ck('live: minimizes', l.by === 'jini' && l.ok && (await jini.page.all()).some((w) => w.exe === 'notepad' && w.minimized), await jini.page.all());
execFileSync('taskkill', ['/f', '/im', 'notepad.exe'], { stdio: 'ignore' });

// The terminal. What it refuses is checked in terminal.test.ts, where nothing can run.
o = await call('run_command', { command: 'Get-ChildItem C:\\Windows | Select-Object -First 3 Name', why: 'Look' });
ck('terminal: lists a folder', o.status === 'ok' && /Name/.test(o.message), o);
writeFileSync(join(home, 'näme ✓.txt'), 'x');
o = await call('run_command', { command: 'dir', folder: home });
ck('terminal: keeps to the folder and reads any letters', o.status === 'ok' && /näme ✓\.txt/.test(o.message), o);
o = await call('run_command', { command: "New-Item -ItemType Directory made | Out-Null && Set-Content made\\a.txt 'tea' && Get-Content made\\a.txt" });
ck('terminal: does several things in a row', o.status === 'ok' && /tea/.test(o.message) && existsSync(join(home, 'made', 'a.txt')), o);
o = await call('run_command', { command: 'cmd /c exit 3' });
ck('terminal: tells the code of a failure', o.status === 'not_possible' && /code 3/.test(o.message), o);
o = await call('run_command', { command: 'Get-Item C:\\nope-nope' });
ck('terminal: a failed PowerShell command is a failure', o.status === 'not_possible' && /nope-nope/.test(o.message), o);
o = await call('run_command', { command: 'ver & echo %OS%', shell: 'cmd' });
ck('terminal: the old command prompt works too', o.status === 'ok' && /Windows_NT/.test(o.message), o);
o = await call('run_command', { command: 'ping -n 60 127.0.0.1', background: true });
const id = /as (c\d+)/.exec(o.message)?.[1];
ck('terminal: runs in the background', !!id && jini.terminal.running().length === 1, o);
o = await call('command_output', { id, stop: true });
ck('terminal: and stops', o.status === 'ok' && (await until(() => !/ping/i.test(execFileSync('tasklist', ['/fi', 'imagename eq ping.exe']).toString()), 5000)), o);

// Files land in Documents, and what was there before can be put back.
o = await call('save_file', { name: 'Jini check.txt', text: 'one' });
const saved = /([A-Z]:\\[^\n"]*Jini check[^\n"]*?\.txt)/.exec(o.message)?.[1];
ck('saves a file in Documents', o.status === 'ok' && !!saved && existsSync(saved) && readFileSync(saved, 'utf8') === 'one', o);
if (saved) {
  o = await call('undo', {});
  ck('and can take it back', o.status === 'ok' && !existsSync(saved), o);
}

if (process.env.JINI_NET) {
  for (const id of ['Anthropic.ClaudeCode', 'OpenAI.Codex', 'SST.opencode']) {
    let out = '';
    try {
      out = execFileSync('winget', ['show', '--id', id, '--exact', '--source', 'winget', '--accept-source-agreements', '--disable-interactivity'], { encoding: 'utf8', timeout: 90000 });
    } catch (e) {
      out = `${e.stdout ?? ''}${e.message}`;
    }
    if (/ENOENT/.test(out)) console.log('   no winget here, so the package names are not checked');
    else ck(`${id} is on Microsoft's package list`, out.includes(id), out.slice(-300));
  }
}
jini.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
