import { beforeEach, describe, expect, it } from 'vitest';
import { Globe } from '../src/globe.js';
import { fetchLayer, forgetPlanes, SOURCES } from '../src/globe-layers.js';
import { AGAIN } from '../src/orchestrator.js';

const plane = (n: number) => ({ hex: `80000${n}`, flight: `IGO${n}1`, lat: 17.4, lon: 78.5, alt_baro: 9000, gs: 300, track: 90, seen_pos: 1 });
const res = (o: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(o) });
const hyd = { places: [{ name: 'Hyderabad', lat: 17.385, lon: 78.487 }], km: 160, most: 50 };

describe('planes over a place', () => {
  let lol: () => Promise<ReturnType<typeof res>>;
  let fi: () => Promise<ReturnType<typeof res>>;
  let asked: string[];
  const get = async (url: string) => (asked.push(new URL(url).hostname), url.includes('adsb.lol') ? lol() : fi());
  const over = () => fetchLayer('flights', get as never, hyd, { sky: () => '', ships: () => undefined } as never);
  const three = async () => res({ ac: [plane(1), plane(2), plane(3)] });
  const none = async () => res({ aircraft: [] });
  const dead = async () => res({}, 503);
  beforeEach(() => (forgetPlanes(), (asked = []), (lol = three), (fi = none)));

  it('does not call the sky empty because the better network was slow once', async () => {
    expect((await over()).items).toHaveLength(3);
    lol = dead;
    const l = await over();
    expect([l.items.length, l.note]).toEqual([3, undefined]);
  });
  it('tries once more when it knows nothing yet', async () => {
    let n = 0;
    lol = async () => (n++ ? three() : dead());
    expect((await over()).items).toHaveLength(3);
  });
  it('says that nobody answers, and not that no plane is there', async () => {
    lol = dead;
    expect((await over()).note).toMatch(/do not answer/);
  });
  it('asks the other network when the first hears nothing, and believes two empty answers', async () => {
    lol = async () => res({ ac: [] });
    fi = async () => res({ aircraft: [plane(7)] });
    expect((await over()).items).toHaveLength(1);
    fi = none;
    expect((await over()).note).toMatch(/No plane is heard/);
  });
  it('knows its sources and names no other', async () => {
    const g = new Globe({ get, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined, peek: () => undefined, tell: () => undefined, sky: () => '', earth: () => undefined, weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined } as never);
    for (const q of ['where do you get the flights from?', 'what are the sources for flights', 'where does the flight data come from', "what's your source for the planes"]) expect(await g.quick(q), q).toMatch(/adsb\.lol and adsb\.fi/);
    for (const q of ['where are you from', 'where do you get your sense of humour from', 'what is the source of the Nile']) expect(await g.quick(q), q).toBeUndefined();
    expect(JSON.stringify(g.tools())).not.toMatch(/OpenSky/);
    expect(SOURCES.flights).toMatch(/adsbdb/);
  });
});

it('hears that somebody wants it once more, and nothing else', () => {
  for (const q of ['ठीक है। uh, can you like, can you like actually tell that again?', 'say that again', 'Sorry, what did you say?', 'repeat that please', "I didn't catch that, say it again", 'come again?']) expect(AGAIN.test(q), q).toBe(true);
  for (const q of ['say hello to Priya again', 'open it again', 'tell me about Tokyo again', 'repeat the song', 'what', 'play that again', 'ok']) expect(AGAIN.test(q), q).toBe(false);
});
