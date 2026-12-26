import { beforeEach, describe, expect, it } from 'vitest';
import { CITIES } from '../src/globe-cities.js';
import { Globe } from '../src/globe.js';
import { CAMERA_CITIES } from '../src/globe-cameras.js';
import { fits, readStreams, streamsAt, windyAt, filmsAt } from '../src/globe-video.js';

const old = (id: string, title: string, by: string, live = true) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: by }] }, ...(live ? { badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW' } }] } : { lengthText: { simpleText: '10:01' } }) } });
const next = (id: string, title: string, by: string) => ({ lockupViewModel: { contentId: id, contentImage: { thumbnailViewModel: { overlays: [{ badge: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' }] } }, metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: by } }] }] } } } } } });
const html = (...items: object[]) => `<script>var ytInitialData = ${JSON.stringify({ contents: items })};</script>`;
const RESULTS = html(old('aaaaaaaaaaa', '【LIVE】 Tokyo Shibuya Live Camera 24/7 🇯🇵', 'Tokyo Cams'), old('bbbbbbbbbbb', 'Tokyo Live Cam recording', 'X', false), next('ccccccccccc', 'Tokyo skyline webcam', 'Sky'), old('ddddddddddd', 'Tokyo lofi radio live', 'Beats'), old('eeeeeeeeeee', 'Paris live cam', 'P'), old('fffffffffff', 'Tokyo Tower live camera', 'Shut'));
const res = (body: string, status = 200) => ({ ok: status < 400, status, text: async () => body });
const tokyo = { name: 'Tokyo, Japan', lat: 35.68, lon: 139.76 };

describe('live video', () => {
  let asked: string[] = [];
  const get = async (url: string, init?: { headers?: Record<string, string> }) => {
    asked.push(url);
    if (url.includes('/results?')) return res(RESULTS);
    // This one may not be shown anywhere else.
    if (url.includes('/oembed')) return res('{}', url.includes('fffffffffff') ? 401 : 200);
    if (url.includes('api.windy.com')) return init?.headers?.['x-windy-api-key'] === 'good' ? res(JSON.stringify({ webcams: [{ webcamId: 1, title: 'Day', status: 'active', location: { latitude: 35.6, longitude: 139.7 }, player: { day: 'https://webcams.windy.com/webcams/public/embed/player/1/day' } }, { webcamId: 2, title: 'Now', status: 'active', location: { latitude: 35.9, longitude: 139.7 }, player: { live: { available: true, embed: 'https://webcams.windy.com/webcams/public/embed/player/2/live' } } }, { webcamId: 3, title: 'Bad', status: 'active', location: { latitude: 35.9, longitude: 139.7 }, player: { day: 'https://evil.example/x' } }] })) : res('', 401);
    if (url.endsWith('playlist.m3u8')) return res('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nchunks.m3u8\n');
    if (url.endsWith('chunks.m3u8')) return url.includes('CCTV-2') ? res('gone', 404) : res('#EXTM3U\n#EXTINF:4,\na.ts\n');
    if (url.includes('cctvStatusD07')) return res(JSON.stringify({ data: [0, 1, 2].map((i) => ({ cctv: { inService: 'true', location: { locationName: `I-5 no ${i}`, nearbyPlace: 'Los Angeles', latitude: String(34.05 + i / 100), longitude: '-118.24' }, imageData: { streamingVideoURL: ['https://wzmedia.dot.ca.gov/D7/CCTV-1.stream/playlist.m3u8', 'https://wzmedia.dot.ca.gov/D7/CCTV-2.stream/playlist.m3u8', 'https://evil.example/a.m3u8'][i], static: { currentImageURL: `https://cwwp2.dot.ca.gov/data/d7/cctv/image/${i}/${i}.jpg` } } } })) }));
    return res('[]', 404);
  };
  beforeEach(() => (asked = []));

  it('reads only what is live, in the old and in the new way of writing', () => {
    expect(readStreams(RESULTS).map((s) => s.id)).toEqual(['aaaaaaaaaaa', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee', 'fffffffffff']);
    expect(readStreams('nothing')).toEqual([]);
    expect(readStreams('ytInitialData = {broken;</script>')).toEqual([]);
  });
  it('takes cameras of that place and nothing else that is live', () => {
    const s = (title: string) => ({ id: 'x', title, by: '' });
    expect(fits(s('Times Square Live Cam NYC'), 'Times Square')).toBeGreaterThan(1);
    expect(fits(s('São Paulo ao vivo webcam'), 'Sao Paulo')).toBeGreaterThan(0);
    for (const t of ['Times Square lofi beats live cam', 'NYC live cam', 'Times Square walking tour', 'Times Square departures board live cam']) expect(fits(s(t), 'Times Square'), t).toBe(0);
  });
  it('leaves out what may only be seen on YouTube', async () => {
    const m = await streamsAt(get, tokyo);
    expect(m.map((x) => x.film?.src)).toEqual(['aaaaaaaaaaa', 'ccccccccccc']);
    expect(m[0]!.name).toBe('LIVE Tokyo Shibuya Live Camera 24/7');
  });
  it('asks Windy only with a key, puts the live ones first, and takes no strange player', async () => {
    await expect(windyAt(get, 'bad', tokyo)).rejects.toThrow('does not take this key');
    expect((await windyAt(get, 'good', tokyo)).map((m) => [m.name, m.film!.live])).toEqual([['Now', true], ['Day', false]]);
    asked = [];
    await filmsAt(get, tokyo);
    expect(asked.some((u) => u.includes('windy'))).toBe(false);
  });
  it('knows which roads of California send live pictures', async () => {
    const la = await CAMERA_CITIES.find((c) => c.near.name === 'Los Angeles')!.get(get as never);
    expect(la.map((m) => m.film?.src)).toEqual(['https://wzmedia.dot.ca.gov/D7/CCTV-1.stream/playlist.m3u8', 'https://wzmedia.dot.ca.gov/D7/CCTV-2.stream/playlist.m3u8', undefined]);
  });
  it('shows them when somebody says so', async () => {
    const states: { wall?: { film?: unknown }[] }[] = [];
    const g = new Globe({ get, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: (s: object) => states.push(s), peek: () => undefined, tell: () => undefined, sky: () => '', earth: () => undefined, weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined } as never);
    expect(CITIES.length).toBeGreaterThan(10);
    for (const q of ['show me live video from Tokyo', 'live feed of Tokyo', 'live cameras in Tokyo', 'watch Tokyo live']) expect(await g.quick(q), q).toMatch(/2 cameras, live/);
    expect(states.at(-1)!.wall!.every((m) => m.film)).toBe(true);
    const l = await g.data('cameras');
    expect([l.items.length, l.note]).toEqual([2, undefined]);
    expect(await g.quick('show me live video from Los Angeles')).toMatch(/1 camera, live: I-5 no 0/);
    for (const q of ['how do I live stream', 'live music in Tokyo']) expect(await g.quick(q), q).toBeUndefined();
  });
});
