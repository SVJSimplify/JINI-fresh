import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LanguageModel } from 'ai';
import { z } from 'zod/v4';
import { see } from './eyes.js';
import { mendPart } from './workshop-mend.js';
import { STARTERS } from './workshop-starters.js';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * The workshop: 3D things made of named parts, which can be turned, pulled apart and changed. A language model
 * describes the parts, never code, and the window makes them look good: soft edges, real materials, light.
 */
const n = z.number().min(-1000).max(1000);
const at3 = z.tuple([n, n, n]);
const at2 = z.tuple([n, n]);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
export const SHAPES = ['box', 'cylinder', 'sphere', 'capsule', 'torus', 'lathe', 'extrude', 'pipe', 'gear', 'spring', 'blob', 'text'] as const;
export const MATERIALS = ['metal', 'brushed', 'chrome', 'gold', 'copper', 'paint', 'plastic', 'rubber', 'glass', 'ceramic', 'wood', 'stone', 'fabric', 'leather', 'carbon', 'leaf', 'skin', 'liquid', 'glow'] as const;

export const PART = z
  .object({
    name: z.string().trim().min(1).max(40),
    note: z.string().max(200).optional().describe('What it does, one line. Shown when the user points at it'),
    shape: z.enum(SHAPES),
    size: at3.optional().describe('box: width, height, depth'),
    r: n.optional().describe('Radius. cylinder, sphere, capsule, torus, pipe, gear, spring, blob'),
    r2: n.optional().describe('cylinder: radius at the top, 0 makes a cone. torus and spring: thickness of the ring or wire. pipe: radius at its end'),
    hole: n.optional().describe('cylinder and gear: radius of a hole through the middle'),
    h: n.optional().describe('Height, along y. cylinder, capsule, gear, spring. extrude and text: depth along z'),
    points: z.array(at2).min(2).max(120).optional().describe('lathe: outline as [radius, y] from bottom to top, turned around y. extrude: outline as [x, y]'),
    path: z.array(at3).min(2).max(80).optional().describe('pipe: points it goes through'),
    smooth: z.boolean().optional().describe('Curved through the points instead of straight. lathe and extrude'),
    teeth: z.number().int().min(4).max(120).optional(),
    turns: z.number().min(0.25).max(60).optional(),
    arc: z.number().min(1).max(360).optional().describe('Only part of the way round, in degrees. cylinder, torus, lathe. sphere: 90 makes a dome'),
    round: z.number().min(0).max(100).optional().describe('How soft the edges are. Left out, a fitting one is used'),
    text: z.string().max(40).optional(),
    at: at3.default([0, 0, 0]).describe('Where its middle is. y is up. extrude, lathe and pipe: where their own zero is'),
    turn: at3.optional().describe('Degrees around x, y, z'),
    scale: at3.optional(),
    material: z.enum(MATERIALS).default('plastic'),
    color: hex.optional(),
    ring: z.object({ count: z.number().int().min(2).max(120), radius: n.default(0), axis: z.enum(['x', 'y', 'z']).default('y'), start: z.number().optional() }).strict().optional().describe('Copies around an axis through at, each turned outwards by radius. The first lies towards +x, for axis x towards +y'),
    row: z.object({ count: z.number().int().min(2).max(60), step: at3 }).strict().optional().describe('Copies in a line'),
    mirror: z.enum(['x', 'y', 'z']).optional().describe('A second one on the other side of the middle'),
    group: z.string().max(40).optional().describe('Parts with the same group move together'),
    spin: at3.optional().describe('Turns by itself: rounds a minute around x, y, z, through its own middle, or the pivot'),
    pivot: at3.optional().describe('Point that spin and swing turn around'),
    swing: z.object({ axis: z.enum(['x', 'y', 'z']), degrees: z.number().min(-180).max(180), seconds: z.number().min(0.2).max(30) }).strict().optional(),
    pull: at3.optional().describe('Which way it goes when the thing is pulled apart. Left out, away from the middle')
  })
  .strict();
/** Only what is said changes. What a new part gets when it is left out must not come back here. */
const CHANGE = PART.partial().extend({ name: z.string().max(40), rename: z.string().max(40).optional(), at: at3.optional(), material: z.enum(MATERIALS).optional() }).strict();
export type Part = z.output<typeof PART>;
/** As it is written, before what was left out is filled in. */
export type PartIn = z.input<typeof PART>;
export const MODEL = z.object({ name: z.string().trim().min(1).max(60), about: z.string().max(300).optional(), parts: z.array(PART).min(1).max(220) }).strict();
export type Model = z.output<typeof MODEL>;

/** What each shape cannot do without. */
const NEEDS: Record<Part['shape'], (p: Part) => string | undefined> = {
  box: (p) => (p.size ? undefined : 'size'),
  cylinder: (p) => (p.r !== undefined && p.h ? undefined : 'r and h'),
  sphere: (p) => (p.r ? undefined : 'r'),
  capsule: (p) => (p.r && p.h ? undefined : 'r and h'),
  torus: (p) => (p.r && p.r2 ? undefined : 'r and r2'),
  lathe: (p) => (p.points ? undefined : 'points'),
  extrude: (p) => (p.points && p.points.length > 2 && p.h ? undefined : 'at least three points and h'),
  pipe: (p) => (p.path && p.r ? undefined : 'path and r'),
  gear: (p) => (p.r && p.h && p.teeth ? undefined : 'r, h and teeth'),
  spring: (p) => (p.r && p.h && p.turns && p.r2 ? undefined : 'r, r2, h and turns'),
  blob: (p) => (p.r ? undefined : 'r'),
  text: (p) => (p.text && p.r === undefined && p.h ? undefined : 'text and h (depth), and size for its height')
};

/** Copies drawn, so nobody's PC is asked for a million things. */
const copies = (p: Part) => (p.ring?.count ?? 1) * (p.row?.count ?? 1) * (p.mirror ? 2 : 1);

export function checkModel(m: Model): string | undefined {
  const names = new Set<string>();
  let all = 0;
  for (const p of m.parts) {
    const miss = NEEDS[p.shape](p);
    if (miss) return `The part "${p.name}" is a ${p.shape}, so it needs ${miss}.`;
    if ([p.r, p.r2, p.h, p.hole, ...(p.size ?? [])].some((v) => v !== undefined && v < 0)) return `The part "${p.name}" has a size below zero.`;
    if (p.hole !== undefined && p.r !== undefined && p.hole >= p.r) return `The hole in "${p.name}" is as big as the part.`;
    if (p.shape === 'lathe' && p.points!.some(([r]) => r < 0)) return `The outline of "${p.name}" has a radius below zero.`;
    const key = p.name.toLowerCase();
    if (names.has(key)) return `Two parts are called "${p.name}". Every part needs its own name; copies of one part are made with ring, row or mirror.`;
    names.add(key);
    all += copies(p);
  }
  return all > 3000 ? `That is ${all} pieces with all copies. 3000 is the most.` : undefined;
}

/** What was meant, and which parts made no sense and were left out. One bad part does not cost the other sixty. */
export function mendModel(raw: unknown): { model: unknown; left: string[] } {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return { model: raw, left: [] };
    }
  }
  if (!v || typeof v !== 'object') return { model: raw, left: [] };
  const o = v as Record<string, unknown>;
  const parts = mendParts(o.parts);
  if (!Array.isArray(parts)) return { model: v, left: [] };
  const left: string[] = [];
  const names = new Map<string, number>();
  const good = parts.flatMap((p) => {
    const r = PART.safeParse(p);
    const why = r.success ? NEEDS[r.data.shape](r.data) && `it needs ${NEEDS[r.data.shape](r.data)}` : r.error.issues[0] && `${r.error.issues[0].path.join('.')}: ${r.error.issues[0].message}`;
    const name = String((p as { name?: string })?.name ?? 'a part');
    if (why || !r.success) return left.push(`${name} (${String(why).slice(0, 90)})`), [];
    // Two of the same name become "leg" and "leg 2".
    const k = name.toLowerCase();
    const n = (names.get(k) ?? 0) + 1;
    names.set(k, n);
    return [n > 1 ? { ...(p as object), name: `${name.slice(0, 36)} ${n}` } : p];
  });
  // When most of it is wrong, it is better written again.
  if (left.length > parts.length * 0.35) return { model: { ...o, parts }, left: [] };
  return { model: { name: String(o.name ?? 'Model').trim().slice(0, 60) || 'Model', ...(o.about ? { about: String(o.about).slice(0, 300) } : {}), parts: good.slice(0, 220) }, left };
}
const mendParts = (v: unknown): unknown => {
  let p = v;
  if (typeof p === 'string') {
    try {
      p = JSON.parse(p);
    } catch {
      return v;
    }
  }
  return Array.isArray(p) ? p.map((x, i) => mendPart(x, i, Object.keys(PART.shape), MATERIALS, SHAPES)) : v;
};

export interface Item {
  id: string;
  name: string;
  about?: string;
  /** Built from parts, or a ready file made by a service or brought by the user. */
  kind: 'parts' | 'file';
  at: number;
  /** One that comes with Jini. */
  starter?: boolean;
  parts?: number;
}
type Kept = Item & { model?: Model };

export type Show = { id: string; explode?: number; look?: 'real' | 'holo'; spin?: boolean; part?: string; /** Parts that have just changed. They light up for a moment. */ flash?: string[] };
export interface Seen {
  picture?: Uint8Array;
  /** Parts that touch nothing. */
  loose: string[];
  size?: [number, number, number];
}

const ID = /^[\w-]{1,60}$/;
const MAX_FILE = 80 * 1024 * 1024;

export class Workshop {
  readonly dir: string;
  /** What the window shows, or showed last. */
  current?: string;
  private readonly waiting = new Map<string, (s: Seen) => void>();
  private readonly left = new Map<string, string[]>();
  private old: { id: string; model: Model }[] = [];

  constructor(
    dataDir: string,
    private readonly d: {
      show(s: Show): void;
      changed(): void;
      /** Whether a window is there to draw it. */
      watched(): boolean;
      models(): Promise<LanguageModel[]>;
    }
  ) {
    this.dir = join(dataDir, 'workshop');
  }

  private path(id: string, end: 'json' | 'glb'): string {
    if (!ID.test(id)) throw new Error('there is no such model');
    return join(this.dir, `${id}.${end}`);
  }

  get(id: string): Kept | undefined {
    const s = STARTERS.find((x) => x.id === id);
    if (s) return { id: s.id, name: s.model.name, about: s.model.about, kind: 'parts', at: 0, starter: true, parts: s.model.parts.length, model: s.model };
    try {
      return JSON.parse(readFileSync(this.path(id, 'json'), 'utf8')) as Kept;
    } catch {
      return undefined;
    }
  }

  list(): Item[] {
    const mine = existsSync(this.dir)
      ? readdirSync(this.dir)
          .filter((f) => f.endsWith('.json'))
          .flatMap((f) => {
            const k = this.get(f.slice(0, -5));
            return k ? [k] : [];
          })
      : [];
    return [...mine.sort((a, b) => b.at - a.at), ...STARTERS.map((s) => this.get(s.id)!)].map(({ model, ...i }) => ({ ...i, parts: model?.parts.length }));
  }

  private keep(k: Kept): Kept {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.path(k.id, 'json'), JSON.stringify(k), 'utf8');
    this.d.changed();
    return k;
  }

  save(model: Model, id?: string): Kept {
    const was = id ? this.get(id) : undefined;
    // What comes with Jini stays as it is. A changed one becomes the user's own.
    const own = was && !was.starter ? was.id : randomUUID().slice(0, 8);
    if (was?.model) this.old = [...this.old.slice(-30), { id: own, model: was.model }];
    return this.keep({ id: own, name: model.name, about: model.about, kind: 'parts', at: Date.now(), parts: model.parts.length, model });
  }

  /** One part, changed at once. `null` takes it away, and what is undefined goes back to how a new part would have it. */
  tweak(id: string, name: string, to: Partial<Part> | null): Kept {
    const k = this.get(id);
    if (!k?.model) throw new Error('that model has no parts');
    return this.save(MODEL.parse({ ...k.model, parts: k.model.parts.flatMap((p) => (p.name !== name ? [p] : to ? [{ ...p, ...to }] : [])) }), id);
  }

  /** The last change to a model is taken back. */
  back(id: string): Kept | undefined {
    const i = this.old.map((o) => o.id).lastIndexOf(id);
    if (i < 0) return undefined;
    const [was] = this.old.splice(i, 1);
    return this.keep({ id, name: was!.model.name, about: was!.model.about, kind: 'parts', at: Date.now(), model: was!.model });
  }

  /** A ready 3D file. */
  bring(name: string, data: Uint8Array, about?: string): Kept {
    if (data.length > MAX_FILE) throw new Error('That file is over 80 MB, which is too much for the workshop.');
    if (Buffer.from(data.subarray(0, 4)).toString('latin1') !== 'glTF') throw new Error('The workshop takes .glb files. Most 3D programs can save one.');
    const id = randomUUID().slice(0, 8);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.path(id, 'glb'), data);
    return this.keep({ id, name: name.replace(/\.glb$/i, '').trim().slice(0, 60) || 'Model', about, kind: 'file', at: Date.now() });
  }
  file(id: string): Uint8Array | undefined {
    const p = this.path(id, 'glb');
    return existsSync(p) && statSync(p).size <= MAX_FILE ? new Uint8Array(readFileSync(p)) : undefined;
  }

  remove(id: string): boolean {
    if (this.get(id)?.starter || !this.get(id)) return false;
    for (const e of ['json', 'glb'] as const) rmSync(this.path(id, e), { force: true });
    if (this.current === id) this.current = undefined;
    this.d.changed();
    return true;
  }

  find(which?: string): Kept | undefined {
    const w = which?.trim().toLowerCase();
    if (!w) return this.current ? this.get(this.current) : this.list().filter((i) => !i.starter).map((i) => this.get(i.id))[0];
    const all = this.list();
    const hit = all.find((i) => i.id === which) ?? all.find((i) => i.name.toLowerCase() === w) ?? all.find((i) => i.name.toLowerCase().includes(w) || w.includes(i.name.toLowerCase()));
    return hit && this.get(hit.id);
  }

  show(s: Show): void {
    this.current = s.id;
    this.d.show(s);
  }

  /** The window has drawn a model and sends what it looks like. */
  seen(id: string, s: Seen): void {
    this.waiting.get(id)?.(s);
    this.waiting.delete(id);
  }

  /** Shows it, waits for the window to draw it, and has somebody with eyes look at it. */
  private async look(k: Kept, wish: string, signal: AbortSignal, whole = false, flash?: string[]): Promise<string> {
    if (!this.d.watched()) {
      this.show({ id: k.id });
      return '';
    }
    const drawn = new Promise<Seen | undefined>((done) => {
      const t = setTimeout(() => (this.waiting.delete(k.id), done(undefined)), 15000);
      this.waiting.set(k.id, (s) => (clearTimeout(t), done(s)));
    });
    this.show({ id: k.id, ...(flash?.length ? { flash } : {}) });
    const s = await drawn;
    if (!s || signal.aborted) return '';
    const notes = [s.size ? `It is ${s.size.map((v) => Math.round(v * 100) / 100).join(' x ')} in all (x, y, z).` : '', s.loose.length && !whole ? `These parts touch nothing and hang in the air: ${s.loose.slice(0, 12).join(', ')}. Move them to where they belong, unless they are meant to float.` : ''].filter(Boolean);
    if (s.picture) {
      const models = await this.d.models().catch(() => []);
      const said = await see(
        models,
        { mediaType: 'image/jpeg', data: s.picture },
        whole ? `Somebody ordered a 3D model of: ${wish.slice(0, 600)}. It is shown from two sides. In two sentences: what does it look like, and does it fit?` : `This is a 3D model that should be: ${wish.trim().replace(/\.*$/, '').slice(0, 600)}. It is shown from two sides. Be a strict art director. Does somebody who sees it know at once what it is? Name the three things that would improve it most: wrong proportions, missing or misplaced parts, parts that look too plain, colours. Name parts by what they are and say what to change, in one line each. If it is really good, say only "It looks right".`,
        AbortSignal.any([signal, AbortSignal.timeout(60000)])
      ).catch(() => '');
      if (said) notes.push(`How it looks: ${said.slice(0, 1200)}`);
    }
    return notes.length ? `\n${notes.join('\n')}` : '';
  }

  /** The same for a ready file: it is shown, and somebody with eyes says whether it is what was asked for. */
  async judge(k: Kept, wish: string, signal: AbortSignal): Promise<string> {
    return (await this.look(k, wish, signal, true)).replace(/\n$/, '');
  }

  tools(): ToolDef[] {
    const which = z.string().max(80).optional().describe('Its name. Left out, the one that is shown');
    return [
      defineTool({
        name: 'build_3d',
        summary: 'Build a 3D model of anything out of parts, and show it in the workshop, where the user can turn it and pull it apart by hand.',
        doc: `Use when the user wants to see something in 3D, a hologram, a model, or how something is built. ${GUIDE}`,
        args: MODEL,
        mend: (raw) => {
          const { model, left } = mendModel(raw);
          const name = (model as { name?: string })?.name;
          if (name) left.length ? this.left.set(name, left) : this.left.delete(name);
          return model;
        },
        examples: [{ say: 'show me a desk lamp in 3D', call: LAMP }],
        risk: 'automatic',
        timeoutMs: 200000,
        run: async (m, ctx) => {
          const bad = checkModel(m);
          if (bad) return notPossible(`${bad} Nothing was built.`);
          const k = this.save(m);
          const left = this.left.get(m.name) ?? [];
          this.left.delete(m.name);
          const looked = `${left.length ? `\nLeft out, because they made no sense: ${left.slice(0, 12).join('; ')}. Add them with change_3d if they matter.` : ''}${await this.look(k, `${m.name}. ${m.about ?? ''}`, ctx.signal)}`;
          return ok(`Built "${k.name}" with ${m.parts.length} parts. It is in the workshop, and the user sees it.${looked}${looked.includes('How it looks: ') && !/How it looks: "?It looks right/i.test(looked) ? '\nImprove it once or twice with change_3d before you tell the user it is ready.' : ''}`, { id: k.id });
        }
      }),
      defineTool({
        name: 'change_3d',
        summary: 'Change a 3D model in the workshop: move, recolour, add or remove parts.',
        doc: 'change has the parts to change by name, each with only what is different. add has whole new parts, as in build_3d. remove has names. To see how it is made now, use show_3d with do "read". Set undo to true to take the last change back.',
        args: z.object({ model: which, name: z.string().max(60).optional(), change: z.array(CHANGE).max(80).optional(), add: z.array(PART).max(120).optional(), remove: z.array(z.string().max(40)).max(120).optional(), undo: z.boolean().optional() }).strict(),
        mend: (raw) => {
          if (!raw || typeof raw !== 'object') return raw;
          const o = raw as Record<string, unknown>;
          const change = Array.isArray(o.change) ? o.change.map((c, i) => mendPart(c, i, [...Object.keys(PART.shape), 'rename'], MATERIALS, SHAPES)) : o.change;
          return { ...o, ...(o.change ? { change } : {}), ...(o.add ? { add: mendParts(o.add) } : {}) };
        },
        examples: [
          { say: 'make the wings longer and red', call: { change: [{ name: 'wing', size: [6, 0.1, 1.2], color: '#d33a2c' }] } },
          { say: 'take the antenna off', call: { remove: ['antenna'] } }
        ],
        risk: 'automatic',
        timeoutMs: 200000,
        run: async (a, ctx) => {
          const k = this.find(a.model);
          if (!k) return notPossible(a.model ? `There is no model called "${a.model}".` : 'There is no model yet. Build one first.');
          if (a.undo) {
            const was = this.back(k.id);
            if (!was) return notPossible('There is nothing to take back.');
            this.show({ id: was.id });
            return ok(`Took the last change to "${was.name}" back.`);
          }
          if (!k.model) return notPossible('That model is one ready file, so its parts cannot be changed. Build a new one with build_3d.');
          const parts = new Map(k.model.parts.map((p) => [p.name.toLowerCase(), p]));
          const lost: string[] = [];
          for (const r of a.remove ?? []) if (!parts.delete(r.toLowerCase())) lost.push(r);
          for (const { name, rename, ...c } of a.change ?? []) {
            const p = parts.get(name.toLowerCase());
            if (!p) {
              lost.push(name);
              continue;
            }
            // Defaults belong to new parts. Here only what was said changes.
            const said = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined));
            parts.set(name.toLowerCase(), { ...p, ...said, name: rename?.trim() || p.name });
          }
          if (lost.length) return notPossible(`Nothing was changed. There is no part called ${lost.map((l) => `"${l}"`).join(', ')}. Its parts are: ${k.model.parts.map((p) => p.name).join(', ')}.`);
          const m = MODEL.safeParse({ ...k.model, ...(a.name ? { name: a.name } : {}), parts: [...parts.values(), ...(a.add ?? [])] });
          if (!m.success) return notPossible(`Nothing was changed. ${z.prettifyError(m.error)}`);
          const bad = checkModel(m.data);
          if (bad) return notPossible(`Nothing was changed. ${bad}`);
          const now = this.save(m.data, k.id);
          // New colours need no second look, and somebody is waiting for them.
          const shape = a.add?.length || a.remove?.length || a.change?.some((c) => Object.entries(c).some(([key, v]) => v !== undefined && !['name', 'rename', 'color', 'material', 'note'].includes(key)));
          const flash = [...(a.change ?? []).map((c) => c.rename?.trim() || parts.get(c.name.toLowerCase())?.name || c.name), ...(a.add ?? []).map((p) => p.name)].slice(0, 40);
          if (!shape) return this.show({ id: now.id, flash }), ok(`Changed "${now.name}". The user sees it.`, { id: now.id });
          return ok(`Changed "${now.name}".${await this.look(now, `${now.name}. ${now.about ?? ''}`, ctx.signal, false, flash)}`, { id: now.id });
        }
      }),
      defineTool({
        name: 'show_3d',
        summary: 'Show a 3D model from the workshop, pull it apart or put it together, point at a part, list the models, or read how one is made.',
        doc: 'do "show" brings it up. "apart" pulls it into its parts and "together" puts it back. "hologram" and "real" change how it is drawn. "point" lights up one part, given in part. "read" gives you its parts as you would write them. "list" tells what there is. "delete" removes one.',
        args: z.object({ do: z.enum(['show', 'apart', 'together', 'hologram', 'real', 'point', 'read', 'list', 'delete']), model: which, part: z.string().max(40).optional() }).strict(),
        examples: [
          { say: 'pull the engine apart', call: { do: 'apart', model: 'engine' } },
          { say: 'where is the turbine', call: { do: 'point', part: 'turbine' } }
        ],
        risk: 'automatic',
        run: async ({ do: what, model, part }) => {
          if (what === 'list') return ok(this.list().map((i) => `- ${i.name}${i.starter ? ' (comes with Jini)' : ''}${i.parts ? `, ${i.parts} parts` : ''}`).join('\n'));
          const k = this.find(model);
          if (!k) return notPossible(`There is no model${model ? ` called "${model}"` : ''}. There is: ${this.list().map((i) => i.name).join(', ')}.`);
          if (what === 'read') return k.model ? ok(`"${k.name}" is made of:`, k.model) : notPossible('That model is one ready file.');
          if (what === 'delete') return this.remove(k.id) ? ok(`Removed "${k.name}".`) : notPossible('That one comes with Jini and stays.');
          if (what === 'point') {
            const p = k.model?.parts.find((x) => x.name.toLowerCase() === part?.toLowerCase()) ?? k.model?.parts.find((x) => part && x.name.toLowerCase().includes(part.toLowerCase()));
            if (!p) return notPossible(`It has no part called "${part ?? ''}". Its parts are: ${k.model?.parts.map((x) => x.name).join(', ') ?? 'one piece'}.`);
            this.show({ id: k.id, part: p.name });
            return ok(`Pointed at ${p.name}.${p.note ? ` ${p.note}` : ''}`);
          }
          this.show({ id: k.id, ...(what === 'apart' ? { explode: 1 } : what === 'together' ? { explode: 0 } : what === 'hologram' ? { look: 'holo' } : what === 'real' ? { look: 'real' } : {}) });
          return ok(what === 'apart' ? `Pulled "${k.name}" apart.` : what === 'together' ? `Put "${k.name}" together.` : `Showing "${k.name}".`);
        }
      })
    ] as ToolDef[];
  }
}

const GUIDE = `Make something a designer would be proud of, never a few plain boxes. Think first what the real thing looks like: its outline, its proportions, and the 20 to 80 parts that make it recognisable.
- Units are free; about 4 to 10 in all works well. y is up, the ground is y = 0, the front looks along +z.
- Outlines make it real: use lathe for anything round (bottles, wheels, nozzles, domes, vases), extrude for flat shapes with a clear outline (wings, fins, brackets, leaves), pipe with a path for cables, handles, frames and limbs. Give curves 8 to 20 points. Boxes and cylinders only for what really is one.
- Layers and small things make it rich: seams, rims, bolts with ring, vents with row, buttons, panels a little in front of the surface, a stand. Use ring, row and mirror instead of writing copies.
- Parts must touch or sink a little into each other. Work out at from the sizes: a cylinder with h 2 standing on the ground is at y = 1.
- Three to five colours that belong together, mostly quiet, with one accent. Mix materials: brushed and paint next to rubber and glass. A little glow where light would come from.
- Let what moves in life move: spin for wheels, fans, planets and gears, swing for arms.
- Name every part the way an expert would, with a note for the important ones: the user pulls it apart to learn from it.`;

/** Shown to the language model as the way to do it. */
const LAMP: z.input<typeof MODEL> = {
  name: 'Desk lamp',
  parts: [
    { name: 'base', shape: 'lathe', points: [[0, 0], [1.05, 0], [1.1, 0.04], [1.1, 0.12], [1.04, 0.17], [0.3, 0.22], [0.16, 0.3], [0, 0.3]], material: 'brushed', color: '#3a3d42', note: 'Heavy, so the lamp does not tip over' },
    { name: 'stem', shape: 'pipe', path: [[0, 0.25, 0], [0, 1.6, 0], [0.1, 2.5, 0], [0.7, 3.1, 0], [1.3, 3.0, 0]], r: 0.06, material: 'gold' },
    { name: 'shade', shape: 'lathe', points: [[0.12, 0.62], [0.2, 0.6], [0.34, 0.42], [0.62, 0.08], [0.66, 0], [0.62, 0.01], [0.31, 0.38], [0.1, 0.55]], smooth: true, at: [1.5, 2.45, 0], turn: [0, 0, 18], material: 'paint', color: '#1f6f54' },
    { name: 'bulb', shape: 'sphere', r: 0.2, at: [1.48, 2.62, 0], material: 'glow', color: '#ffd9a0' }
  ]
};
