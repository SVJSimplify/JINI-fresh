// The free services behind "pull this up", asked for real. A service that is down says so here and stops no build.
import { readFileSync } from 'node:fs';
import { picturesOf, sayWeather, weatherAt } from '../../dist/cards.js';
import { findVideos } from '../../dist/web.js';

let bad = 0;
const look = async (what, f) => {
  try {
    console.log(`${what}: ${await f()}`);
  } catch (e) {
    bad++;
    console.log(`${what}: FAILED, ${e.message}`);
  }
};
const some = (l, name) => {
  if (!l?.length) throw new Error('nothing came back');
  return `${l.length}, first ${JSON.stringify(name(l[0]))}`;
};
await look('weather', async () => {
  const w = await weatherAt('Pune, India', fetch);
  if (!w || w.hours.length !== 24 || w.days.length !== 7 || Number.isNaN(w.now.temp)) throw new Error(JSON.stringify(w)?.slice(0, 300));
  return `${w.place}, from ${w.hours[0].at}. ${sayWeather(w)}`;
});
await look('weather in the US', async () => sayWeather(await weatherAt('Austin, Texas', fetch)));
await look('pictures', async () => {
  const p = await picturesOf('red panda', fetch);
  if (p.length < 6) throw new Error(`only ${p.length} came back`);
  // The window may load pictures from these places only.
  const may = JSON.parse(readFileSync(new URL('../../../../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8')).app.security.csp.match(/img-src [^;]*/)[0];
  const no = p.find((x) => !may.includes(new URL(x.src).origin));
  if (no) throw new Error(`the window may not show ${no.src}`);
  const all = await Promise.all(p.slice(0, 4).map((x) => fetch(x.src, { headers: { 'user-agent': 'Mozilla/5.0' } })));
  return `${some(p, (x) => x.title)}, they load with ${all.map((r) => r.status).join(' ')}`;
});
await look('videos', async () => some(await findVideos('sourdough bread', fetch), (v) => v));
process.exit(bad ? 1 : 0);
