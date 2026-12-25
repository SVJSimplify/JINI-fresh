import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Jini } from '../src/orchestrator.js';
import { PLACES, placeNotApp, placeOf, placesPage, wantsPlace } from '../src/places.js';

describe("Jini's own screens", () => {
  it.each([
    ['the 3D workshop', 'workshop'], ['3d work shop', 'workshop'], ['three D workshop', 'workshop'], ['3-D workshop', 'workshop'], ['hologram workshop', 'workshop'], ['workshop', 'workshop'], ['3D', 'workshop'],
    ['your terminal', 'terminal'], ['the terminal screen', 'terminal'], ['agents', 'agents'], ['your memory', 'memory'], ['Jini settings', 'settings'], ['voice settings', 'settings'], ['plan map', 'visual']
  ])('%s', (said, id) => expect(placeOf(said)?.id).toBe(id));
  it.each(['3D Viewer', '3D Builder', 'Paint 3D', 'Terminal', 'Settings', 'Notepad', 'Phone Link', 'VMware Workstation', 'Blender', ''])('%s is left to Windows', (n) => expect(placeOf(n)).toBeUndefined());
  it('only what cannot be a program is taken from "open an app"', () => {
    expect(placeNotApp('3D Workshop')?.id).toBe('workshop');
    expect(placeNotApp('Phone')).toBeUndefined();
    expect(placeNotApp('your phone screen')?.id).toBe('devices');
  });
  it('a plain wish is done at once, more than that is left to the model', () => {
    for (const s of ['Open the 3D workshop.', 'hey Jini, can you open the workshop please', 'show me the workshop', 'Go to your terminal', 'take me to the agents']) expect([s, !!wantsPlace(s)]).toEqual([s, true]);
    for (const s of ['open the workshop and build me a car', 'open 3D Viewer', 'open settings', 'open the terminal', 'show me the phone', 'what is the workshop', 'build a workshop in 3D', 'open']) expect([s, !!wantsPlace(s)]).toEqual([s, false]);
  });
  it('tells the model about every one of them', () => {
    for (const p of PLACES) expect(placesPage()).toContain(`(${p.id})`);
  });
  it('opens in the window, and not when there is none', async () => {
    const j = new Jini({ dbPath: ':memory:', env: { HOME: mkdtempSync(join(tmpdir(), 'places-')) }, dataDir: mkdtempSync(join(tmpdir(), 'places-')), launcher: async () => undefined });
    const went: string[] = [];
    j.on('event', (e: { type: string; place?: string }) => e.type === 'ui.go' && went.push(e.place!));
    expect(j.toPlace('workshop')).toBe(false);
    j.windowsOpen = () => 1;
    expect((await j.handle('open the 3D workshop')).reply).toBe('Here is the workshop.');
    const r = await j.tools.call('open_app', { app: '3D Workshop' }, { signal: AbortSignal.timeout(5000), actor: 'jini', origin: 'user' });
    expect(r).toMatchObject({ status: 'ok' });
    expect(went).toEqual(['workshop', 'workshop']);
    j.close();
  });
});
