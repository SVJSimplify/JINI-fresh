import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Cards, picturesOf, sayWeather, wantsAct, wantsCard, weatherAt, type Card } from '../src/cards.js';
import { Jini } from '../src/orchestrator.js';
import type { PageNow } from '../src/own-browser.js';

const hours = Array.from({ length: 48 }, (_, i) => `2026-12-${25 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
const forecast = {
  current: { time: '2026-12-25T14:15', temperature_2m: 30.6, apparent_temperature: 32.2, relative_humidity_2m: 41, is_day: 1, weather_code: 2, wind_speed_10m: 9.4 },
  hourly: { time: hours, temperature_2m: hours.map((_, i) => 20 + (i % 24) / 2), precipitation_probability: hours.map(() => 10), weather_code: hours.map(() => 0) },
  daily: { time: ['2026-12-25', '2026-12-26'], weather_code: [2, 61], temperature_2m_max: [31.4, 29], temperature_2m_min: [16.1, 17], precipitation_probability_max: [5, 60] }
};
const commons = { query: { pages: { 2: { title: 'File:Second_one.png', index: 2, imageinfo: [{ thumburl: 'https://thumb.wikimedia.org/b.png', mime: 'image/png' }] }, 1: { title: 'File:Red_panda.jpg', index: 1, imageinfo: [{ thumburl: 'https://upload.wikimedia.org/a.jpg', descriptionurl: 'https://commons.wikimedia.org/x', mime: 'image/jpeg', extmetadata: { Artist: { value: '<a href="x">Jo &amp; Co</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] }, 3: { title: 'File:x.jpg', index: 3, imageinfo: [{ thumburl: 'https://evil.example/a.jpg', mime: 'image/jpeg' }] } } } };
let asked: string[] = [];
const fetchIt = async (url: string) => {
  asked.push(url);
  const u = new URL(url);
  const q = u.searchParams.get('name');
  const body =
    u.hostname === 'geocoding-api.open-meteo.com' ? (q === 'Nowhereville' ? {} : { results: [{ name: q, latitude: 1, longitude: 2, country: 'France', country_code: 'FR', admin1: 'Somewhere' }, { name: q, latitude: 18.5, longitude: 73.8, country: 'India', country_code: 'IN', admin1: 'Maharashtra' }] })
    : u.hostname === 'api.open-meteo.com' ? forecast
    : commons;
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};

describe('what is said', () => {
  it.each([
    ['pull up the weather', 'weather', undefined], ['Pull the weather up', 'weather', undefined], ['hey Jini, pull up the weather in New Delhi please', 'weather', 'New Delhi'], ["What's the weather like in Pune?", 'weather', 'Pune'], ['how is the weather today', 'weather', undefined],
    ['show me the forecast for this week', 'weather', undefined], ['bring up my reminders', 'reminders', undefined], ['pull up what my agents are doing', 'agents', undefined], ['pull up pictures of red pandas', 'pictures', 'red pandas'], ['show me some videos about sourdough', 'videos', 'sourdough'], ['pull up results for electric scooters', 'web', 'electric scooters']
  ])('%s', (s, what, about) => expect(wantsCard(s)).toEqual({ what, about }));
  it.each(['pull up the invoice from March', 'open spotify', 'show me my pictures of Goa', 'pull up a picture', 'open the weather app', 'what is the weather station on the roof called', 'pull up my slides', 'remind me to pull up the weather'])('%s is left to the model', (s) => expect(wantsCard(s)).toBeUndefined());
  it.each([
    ['bigger', 'bigger'], ['make it bigger', 'bigger'], ['Make that full screen please', 'bigger'], ['full screen', 'bigger'], ['make the picture bigger', 'bigger'], ['smaller', 'smaller'], ['next', 'next'], ['next one', 'next'], ['show me the next picture', 'next'], ['previous', 'back'], ['the one before', 'back'], ['go back one', 'back'],
    ['close it', 'close'], ['close the weather', 'close'], ['take it down', 'close'], ['put that away', 'close'], ['close everything', 'close_all'], ['put them away', 'close_all'], ['clear the screen', 'close_all']
  ])('%s: %s', (s, act) => expect(wantsAct(s)?.act).toBe(act));
  it.each([['open the second one', 2], ['play the third video', 3], ['show me number 4', 4], ['open result two', 2], ['open the first', 1]])('%s', (s, n) => expect(wantsAct(s)).toMatchObject({ act: 'pick', n }));
  it.each(['close Spotify', 'close the window', 'next week is fine', 'open the first email from Anna', 'make the logo bigger', 'close the door', 'back up my files', 'put it in a file', 'remove the second line', 'play something'])('%s is no word for a card', (s) => expect(wantsAct(s)).toBeUndefined());
});

describe('where it comes from', () => {
  it('weather: the right one of two places, hours from now on, and a sentence', async () => {
    const w = (await weatherAt('Pune, India', fetchIt))!;
    expect(w).toMatchObject({ place: 'Pune, Maharashtra', unit: 'C', now: { temp: 31, day: true } });
    expect(w.hours[0]!.at).toBe('2026-12-25T14:00');
    expect(w.hours).toHaveLength(24);
    expect(sayWeather(w)).toBe('It is 31 degrees and partly cloudy in Pune. Today between 16 and 31. No rain in sight today.');
    expect(await weatherAt('Nowhereville', fetchIt)).toBeUndefined();
  });
  it('pictures: in order, with who made them, and only from Wikimedia', async () => {
    expect(await picturesOf('red panda', fetchIt)).toEqual([
      { title: 'Red panda', src: 'https://upload.wikimedia.org/a.jpg', by: 'Jo & Co, CC BY-SA 4.0', link: 'https://commons.wikimedia.org/x' },
      { title: 'Second one', src: 'https://thumb.wikimedia.org/b.png', by: '', link: undefined }
    ]);
  });
});

it('asks again when the picture service is busy, and does not call that "nothing found"', async () => {
  let n = 0;
  const busy = (until: number, other = '{}') => async (u: string) => (u.includes('openverse') ? { ok: true, status: 200, text: async () => other } : ++n < until ? { ok: true, status: 200, text: async () => '{"error":{"code":"cirrussearch-too-busy-error","info":"Search is currently too busy."}}' } : fetchIt(u));
  expect(await picturesOf('red panda', busy(2), undefined, 1)).toHaveLength(2);
  n = 0;
  await expect(picturesOf('red panda', busy(99), undefined, 1)).rejects.toThrow('too busy');
  const other = JSON.stringify({ results: [{ title: 'Panda', creator: 'Ann', license: 'by-sa', license_version: '2.0', foreign_landing_url: 'https://flickr.example/1', thumbnail: 'https://api.openverse.org/v1/images/1/thumb/' }, { title: 'x', thumbnail: 'https://evil.example/1' }] });
  expect(await picturesOf('red panda', busy(99, other), undefined, 1)).toEqual([{ title: 'Panda', src: 'https://api.openverse.org/v1/images/1/thumb/', by: 'Ann, CC BY-SA 2.0', link: 'https://flickr.example/1' }]);
});

describe('cards', () => {
  let c: Cards;
  let seen: Card[][];
  let now = 0;
  let place: string | undefined;
  let open = true;
  const dir = mkdtempSync(join(tmpdir(), 'cards-'));
  mkdirSync(join(dir, 'pics'));
  for (const n of ['a.png', 'b.jpg', 'c.txt']) writeFileSync(join(dir, 'pics', n), n);
  writeFileSync(join(dir, 'plan.md'), '# Plan');
  beforeEach(() => {
    [seen, now, place, open, asked] = [[], 1000, undefined, true, []];
    c = new Cards({
      fetch: fetchIt,
      search: async (q) => ({ by: 'Exa', results: [1, 2, 3].map((n) => ({ title: `${q} ${n}`, url: `https://x.example/${n}`, snippet: 's' })) }),
      read: async (u) => `text of ${u}`,
      where: (p) => (p.includes('.ssh') ? { problem: 'left alone' } : { path: p }),
      home: dir,
      isOpen: () => open,
      changed: (l) => seen.push(l),
      usualPlace: { get: () => place, set: (p) => (place = p) },
      reminders: () => 'Nothing is coming up.',
      agents: () => 'Nobody is working.',
      now: () => now
    });
  });

  it('remembers the place, and asks the model when it has none', async () => {
    expect(await c.quick('pull up the weather')).toBeUndefined();
    expect(asked).toEqual([]);
    expect(await c.quick('pull up the weather in Pune')).toContain('31 degrees');
    await c.quick('close it');
    expect(await c.quick('pull the weather up')).toContain('31 degrees');
    expect(c.list()).toHaveLength(1);
  });
  it('goes through results, opens one, and comes back', async () => {
    await c.quick('pull up results for scooters');
    expect(await c.quick('next')).toBe('scooters 2');
    expect(c.front()).toMatchObject({ n: 1 });
    expect(c.front()).not.toHaveProperty('page');
    expect(await c.quick('open the third one')).toBe('scooters 3');
    expect(c.front()).toMatchObject({ n: 2, page: { n: 2, text: 'text of https://x.example/3' } });
    expect(await c.quick('next')).toBe('scooters 1');
    expect(c.front()).toMatchObject({ page: { n: 0, text: 'text of https://x.example/1' } });
    expect(await c.quick('open number 9')).toBe('There are only 3.');
    c.shut(c.front()!.id);
    expect(c.front()).toMatchObject({ n: 0, page: undefined });
    expect(c.page()).toContain('2 scooters 2');
  });
  it('one is big at a time, and "close the weather" means that one', async () => {
    await c.quick('pull up the weather in Pune');
    await c.quick('bigger');
    now += 1;
    await c.quick('pull up results for scooters');
    await c.quick('make it bigger');
    expect(c.list().map((x) => !!x.big)).toEqual([false, true]);
    await c.quick('close the weather');
    expect(c.list().map((x) => x.kind)).toEqual(['web']);
    expect(await c.quick('close everything')).toBe('All put away.');
    expect(await c.quick('close it')).toBeUndefined();
  });
  it('"next" goes to the card that has a next', async () => {
    await c.quick('pull up results for scooters');
    now += 1;
    await c.quick('pull up my reminders');
    expect(await c.quick('next')).toBe('scooters 2');
    now += 1;
    await c.quick('pull up my reminders');
    expect(await c.quick('open the third result')).toBe('scooters 3');
  });
  it('leaves "next" alone when the cards have not been used for a while', async () => {
    await c.quick('pull up results for scooters');
    now += 11 * 60_000;
    expect(await c.quick('next')).toBeUndefined();
  });
  it('shows the pictures of a folder, and hands out only what is on a card', async () => {
    const r = await c.file(join(dir, 'pics'));
    expect(r).toMatchObject({ say: 'Here they are, 2 pictures, the newest first.' });
    const card = c.front()!;
    expect(JSON.stringify(seen.at(-1))).not.toContain(dir);
    expect(Buffer.from(c.data(card.id, 0).data, 'base64').toString()).toMatch(/\.(png|jpg)$/);
    expect(() => c.data(card.id, 2)).toThrow();
    expect(await c.file(join(dir, '.ssh', 'x.png'))).toEqual({ problem: 'left alone' });
    await c.act('close');
    expect(() => c.data(card.id, 0)).toThrow();
  });
  it('shows a file to the user without reading it to the model', async () => {
    const r = await c.file(join(dir, 'plan.md'));
    expect(c.front()).toMatchObject({ kind: 'file', shows: 'markdown', text: '# Plan' });
    expect(JSON.stringify(r)).not.toContain('# Plan');
  });
  it('keeps four, and lets the oldest go', async () => {
    for (const n of ['a', 'b', 'c', 'd', 'e']) (c.note(n, n), (now += 1));
    expect(c.list().map((x) => x.title)).toEqual(['b', 'c', 'd', 'e']);
  });
  it('fetches the weather again after a while, not all the time', async () => {
    await c.weather('Pune');
    const n = asked.length;
    expect(await c.again(c.front()!.id)).toBe(false);
    now += 11 * 60_000;
    expect(await c.again(c.front()!.id)).toBe(true);
    expect(asked.length).toBeGreaterThan(n);
  });
  it('shows a page of its own browser by itself, once, and lets it be taken over by a word', async () => {
    const held: [string, boolean][] = [];
    const pages: PageNow[] = [];
    const see = (p: Partial<PageNow> & { key: string }) => {
      const now2 = { title: 'Lamps', url: 'https://lamps.example/', held: false, ...p };
      pages.splice(0, pages.length, ...pages.filter((x) => x.key !== p.key), now2);
      c.sees(p.key, now2);
    };
    const d = { ...(c as unknown as { d: object }).d, browser: { pages: () => pages, open: async (key: string, url: string) => see({ key, url }), hold: (key: string, on: boolean) => (held.push([key, on]), see({ key, held: on }), true) } };
    c = new Cards(d as never);
    see({ key: 's', url: 'about:blank' });
    expect(c.list()).toHaveLength(0);
    see({ key: 's' });
    see({ key: 's', title: 'Desk lamp' });
    expect(c.list()).toMatchObject([{ kind: 'browser', title: 'Desk lamp', held: false }]);
    expect(await c.quick('let me take over')).toContain('It is yours');
    expect(c.front()).toMatchObject({ held: true, big: true });
    now += 30 * 60_000;
    expect(await c.quick('carry on')).toContain('I have it again');
    expect(await c.quick('carry on')).toBeUndefined();
    // Put away while held: Jini gets it back, and it does not come up again by itself.
    now += 1;
    await c.quick('show me your browser');
    await c.quick('take over');
    await c.quick('close it');
    expect(held.at(-1)).toEqual(['s', false]);
    see({ key: 's', title: 'Next' });
    expect(c.list()).toHaveLength(0);
    expect(await c.quick("show me what you're doing")).toBe('Here is my browser.');
    expect(c.list()).toHaveLength(1);
    c.sees('s', undefined);
    expect(c.list()).toHaveLength(0);
    expect(await c.live('s', 'https://x.example/')).toBe(true);
    expect(c.front()).toMatchObject({ url: 'https://x.example/', big: true });
  });
  it('says so when there is no window', async () => {
    open = false;
    expect(await c.quick('pull up my reminders')).toBeUndefined();
  });
});

it('leaves the browser of the user alone for a search they did not ask to see there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cards-s-'));
  const opened: string[] = [];
  const j = new Jini({ dbPath: ':memory:', env: { HOME: dir }, dataDir: dir, launcher: async (u) => void opened.push(u), webFetch: fetchIt });
  j.windowsOpen = () => 1;
  j.search.search = async (q) => ({ by: 'Exa', results: [{ title: `About ${q}`, url: 'https://x.example/', snippet: '' }] });
  const run = async (said: string) => {
    j.broker.whyFor = () => said;
    return j.tools.call('open_search', { query: 'electric scooters' }, { signal: AbortSignal.timeout(5000), actor: 'jini', origin: 'user' });
  };
  expect(JSON.stringify(await run('which electric scooter is the best'))).toContain('About electric scooters');
  expect(opened).toEqual([]);
  expect(j.cards.list()).toHaveLength(1);
  await run('open a google search for electric scooters in my browser');
  expect(opened).toHaveLength(1);
  j.close();
});

it('works in Jini, from the word to the window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cards-j-'));
  const j = new Jini({ dbPath: ':memory:', env: { HOME: dir }, dataDir: dir, launcher: async () => undefined, webFetch: fetchIt });
  j.windowsOpen = () => 1;
  const events: { cards: Card[] }[] = [];
  j.on('event', (e: { type: string; cards: Card[] }) => e.type === 'cards.changed' && events.push(e));
  expect((await j.handle('pull up the weather in Pune')).reply).toContain('31 degrees');
  expect(events[0]!.cards[0]).toMatchObject({ kind: 'weather', title: 'Pune, Somewhere' });
  expect((await j.handle('pull up my reminders')).reply).toBe('Nothing is coming up.');
  expect((await j.handle('close everything')).reply).toBe('All put away.');
  const r = await j.tools.call('pull_up', { kind: 'note', title: 'Goa', text: '- Sunscreen' }, { signal: AbortSignal.timeout(5000), actor: 'jini', origin: 'user' });
  expect(r).toMatchObject({ status: 'ok' });
  expect(j.cards.list()).toHaveLength(1);
  j.close();
});
