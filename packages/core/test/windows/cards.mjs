// The free services behind "pull this up", asked for real. A service that is down says so here and stops no build.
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
  const r = await fetch(p[0].src, { headers: { 'user-agent': 'Mozilla/5.0' } });
  return `${some(p, (x) => x)}, the first loads with ${r.status} ${r.headers.get('content-type')}`;
});
await look('videos', async () => some(await findVideos('sourdough bread', fetch), (v) => v));
process.exit(bad ? 1 : 0);
