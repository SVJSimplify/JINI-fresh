import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod/v4';
import type { DesktopApp, DesktopController, DesktopResult } from './desktop.js';
import type { Fabric, Thing } from './fabric.js';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * The apps on this PC, kept in memory next to everything else. It is read from the Start menu, so
 * nobody has to set anything up, and it follows the Start menu when apps come and go.
 */

/** What people call apps, next to what the Start menu calls them. */
const OTHER_NAMES: [RegExp, string][] = [
  [/^(windows )?camera$/i, 'webcam, web cam, cam, photo, selfie, picture, take a photo, video recording'],
  [/^microsoft edge$/i, 'edge, ms edge, browser, web, internet'],
  [/^google chrome$/i, 'chrome, browser, web, internet'],
  [/^(brave|firefox|opera|vivaldi|arc)\b/i, 'browser, web, internet'],
  [/^visual studio code/i, 'vs code, vscode, code, code editor, programming'],
  [/^cursor$/i, 'code editor, programming'],
  [/^file explorer$/i, 'files, explorer, folders, my computer, this pc, documents, downloads'],
  [/^calculator$/i, 'calc, math, sums'],
  [/^(windows )?terminal$/i, 'command line, console, shell'],
  [/^command prompt$/i, 'cmd, command line'],
  [/^snipping tool$/i, 'screenshot, snip, screen capture, screen recording'],
  [/^microsoft store$/i, 'store, app store, get apps'],
  [/^(microsoft )?photos( legacy)?$/i, 'pictures, images, gallery'],
  [/^(windows )?clock$|^alarms/i, 'alarm, alarms, timer, stopwatch, focus session'],
  [/^(outlook|mail|thunderbird)\b/i, 'email, mail, inbox, calendar'],
  [/^(microsoft )?teams|^zoom|^google meet|^skype/i, 'meeting, video call, call, chat'],
  [/^(whatsapp|telegram|signal|messenger|discord|slack)\b/i, 'messages, chat, message, text'],
  [/^(spotify|itunes|apple music|youtube music|media player|windows media player)/i, 'music, songs, player, playlist'],
  [/^(vlc|films & tv|movies & tv|netflix|prime video)/i, 'video, movies, films, player'],
  [/^(microsoft )?word$/i, 'document, writing, docx'],
  [/^(microsoft )?excel$/i, 'spreadsheet, sheet, xlsx'],
  [/^(microsoft )?powerpoint$/i, 'slides, presentation, deck, pptx'],
  [/^(notepad|wordpad|sticky notes|onenote|notion|obsidian)/i, 'notes, note, text'],
  [/^(paint|gimp|adobe photoshop|photoshop|figma|canva)/i, 'draw, drawing, image editor, design'],
  [/^settings$/i, 'windows settings, wifi, bluetooth, display, preferences'],
  [/^control panel$/i, 'windows settings'],
  [/^task manager$/i, 'processes, cpu, memory usage'],
  [/^(voice|sound) recorder$/i, 'record sound, microphone, voice memo'],
  [/^steam|^epic games/i, 'games, gaming']
];
/** Start menu entries that are not apps. */
const NOT_APPS = /\b(uninstall|uninst|remove|read ?me|release notes|licen[cs]e|help|documentation|manuals?|website|web site|home ?page|support|faq|what'?s new|getting started|module docs|samples?|report a bug|visit)\b/i;
/** A store app may open under a name that is not its Start menu name. */
const squash = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '');

export const APP_REFRESH_MS = 30 * 60000;
const AGAIN_AFTER_MS = 20000;

export type Found = { app: Thing } | { close: Thing[] };

export class AppIndex {
  private reading?: Promise<{ added: string[]; removed: string[] }>;
  private readAt = 0;
  private timers: NodeJS.Timeout[] = [];
  private watchers: FSWatcher[] = [];
  private settle?: NodeJS.Timeout;
  onChange?: (added: string[], removed: string[]) => void;

  constructor(
    private readonly fabric: Fabric,
    private readonly desktop: Pick<DesktopController, 'run'>,
    private readonly now: () => number = Date.now
  ) {}

  /** Read once shortly after start, then follow the Start menu, with a slow re-read for what cannot be watched. */
  start(env: NodeJS.ProcessEnv = process.env, startDelayMs = 3000): void {
    const first = (tries: number, ms: number): void => {
      const t = setTimeout(() => void this.refresh().catch(() => tries > 1 && first(tries - 1, 20000)), ms);
      t.unref?.();
      this.timers.push(t);
    };
    first(4, startDelayMs);
    this.timers.push(setInterval(() => void this.refresh().catch(() => undefined), APP_REFRESH_MS));
    for (const t of this.timers) t.unref?.();
    for (const base of [env.ProgramData, env.APPDATA]) if (base) this.watch(join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  }

  watch(dir: string, settleMs = 5000): void {
    try {
      const w = watch(dir, { recursive: true, persistent: false }, () => {
        clearTimeout(this.settle);
        // An installer writes several entries. Read once it is done.
        this.settle = setTimeout(() => void this.refresh().catch(() => undefined), settleMs);
        this.settle.unref?.();
      });
      w.on('error', () => w.close());
      this.watchers.push(w);
    } catch {
      // No such folder: the slow re-read still picks up changes.
    }
  }

  stop(): void {
    clearTimeout(this.settle);
    for (const t of this.timers) clearTimeout(t);
    for (const w of this.watchers) w.close();
    this.timers = [];
    this.watchers = [];
  }

  list(): Thing[] {
    return this.fabric.list('app');
  }

  refresh(): Promise<{ added: string[]; removed: string[] }> {
    this.reading ??= this.read().finally(() => (this.reading = undefined));
    return this.reading;
  }

  private async read(): Promise<{ added: string[]; removed: string[] }> {
    const first = !this.list().length;
    const r: DesktopResult = await this.desktop.run({ cmd: 'apps' }, 'jini');
    if (!r.ok) throw new Error(r.error.message);
    const apps = ((r.result as DesktopApp[] | null) ?? []).filter((a) => a.name && !NOT_APPS.test(a.name));
    // An empty answer means the list could not be read, not that every app is gone.
    if (!apps.length) return { added: [], removed: [] };
    this.readAt = this.now();
    const got = this.fabric.sync(
      'app',
      apps.map((a) => ({ id: squash(a.name) || a.name, name: a.name, words: OTHER_NAMES.filter(([re]) => re.test(a.name)).map(([, w]) => w).join(', '), data: { launch: a.launch ?? a.path } }))
    );
    if (!first && (got.added.length || got.removed.length)) this.onChange?.(got.added, got.removed);
    return got;
  }

  /** The app somebody means, or the closest names when it is not sure. Never a guess. */
  lookup(name: string): Found {
    const all = this.list();
    const q = squash(name.replace(/^(the|my)\s+/i, '').replace(/\s+(app|application|program)$/i, ''));
    if (!q) return { close: [] };
    const byUse = (a: Thing, b: Thing) => b.uses - a.uses || a.name.length - b.name.length;
    const exact = all.find((a) => squash(a.name) === q);
    if (exact) return { app: exact };
    const alias = all.filter((a) => a.words.split(',').some((w) => squash(w) === q)).sort(byUse);
    // One app goes by that name, or one that is used more than the others.
    if (alias.length === 1 || (alias.length > 1 && alias[0]!.uses > alias[1]!.uses)) return { app: alias[0]! };
    if (alias.length) return { close: alias.slice(0, 5) };
    const starts = all.filter((a) => squash(a.name).startsWith(q)).sort(byUse);
    const whole = q.length >= 3 ? all.filter((a) => a.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => squash(w) === q)).sort(byUse) : [];
    const pick = whole.length ? whole : q.length >= 3 ? starts : [];
    if (pick.length === 1 || (pick.length > 1 && pick[0]!.uses > pick[1]!.uses)) return { app: pick[0]! };
    if (pick.length) return { close: pick.slice(0, 5) };
    const near = all
      .map((a) => ({ a, d: distance(q, squash(a.name)) }))
      .filter((x) => x.d <= Math.max(1, Math.floor(q.length / 4)))
      .sort((x, y) => x.d - y.d);
    if (near.length === 1 && near[0]!.d === 1 && q.length > 4) return { app: near[0]!.a };
    const inside = q.length >= 3 ? all.filter((a) => squash(a.name).includes(q) || (squash(a.name).length >= 4 && q.includes(squash(a.name)))) : [];
    return { close: [...new Set([...near.map((x) => x.a), ...inside, ...this.fabric.search(name, 5, ['app'])])].slice(0, 5) };
  }

  /** Like lookup, but reads the Start menu again first when the app may have been installed just now. */
  async find(name: string): Promise<Found> {
    const hit = this.lookup(name);
    if ('app' in hit || this.now() - this.readAt < AGAIN_AFTER_MS) return hit;
    await this.refresh().catch(() => undefined);
    return this.lookup(name);
  }

  /** An app that is open, found by the name of its program or window. */
  known(app: string, title = ''): Thing | undefined {
    const hit = this.lookup(app);
    if ('app' in hit) return hit.app;
    const t = title.split(/ [-–—|] /).at(-1);
    const by = t ? this.lookup(t) : undefined;
    return by && 'app' in by ? by.app : undefined;
  }
}

/** How many letters differ, with two swapped letters counted as one. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  return d[a.length]![b.length]!;
}

export function findAppTool(index: AppIndex, fabric: Fabric): ToolDef {
  return defineTool({
    name: 'find_app',
    summary: 'Look up which apps are installed on this PC, by name or by what they are for.',
    doc: 'Use when open_app is not sure which app is meant, or the user asks what is installed. Search by name ("photoshop") or purpose ("music", "photo", "notes"). To open one, call open_app with its name.',
    args: z.object({ query: z.string().min(1).max(80) }).strict(),
    examples: [
      { say: 'do I have something to edit photos', call: { query: 'image editor' } },
      { say: 'is Blender installed', call: { query: 'Blender' } }
    ],
    risk: 'automatic',
    timeoutMs: 30000,
    async run({ query }) {
      const hit = await index.find(query);
      const total = index.list().length;
      if (!total) return notPossible('The list of installed apps is not ready yet. Try open_app with the name.');
      const list = [...new Map(['app' in hit ? [hit.app] : hit.close, fabric.search(query.replace(/\b(windows|microsoft|app|apps|application|program|software)\b/gi, ' '), 12, ['app'])].flat().map((a) => [a.id, a])).values()].slice(0, 15);
      if (!list.length) return ok(`None of the ${total} apps on this PC match "${query}".`);
      return ok(`${list.length} of ${total} apps match "${query}".\n${list.map((a) => `- ${a.name}${a.note ? ` (you have tips for it)` : ''}`).join('\n')}`);
    }
  }) as ToolDef;
}
