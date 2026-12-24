/**
 * Small and free language models know what they want to build, and write it down carelessly: "red" instead of
 * #d33a2c, "steel", a number in quotes, a radius called radius. Asking again costs them the whole model, so what is
 * meant is read from what is there. Nothing is made up: what makes no sense is left out, and named.
 */
const COLOURS: Record<string, string> = { black: '#1b1c1e', white: '#f2f1ec', gray: '#85888c', grey: '#85888c', silver: '#c3c8ce', red: '#c8352b', green: '#3f9a4c', blue: '#2f6fd0', yellow: '#e8bf2e', orange: '#e67a2a', purple: '#7a4fc4', violet: '#7a4fc4', pink: '#e582a8', brown: '#7a4e2d', beige: '#d9c7a3', cream: '#efe6d0', tan: '#c9a77a', gold: '#d9a441', brass: '#c79a45', bronze: '#9a6a3a', copper: '#b9683f', navy: '#22385f', teal: '#23807f', cyan: '#3fb7cf', turquoise: '#3fbfb0', lime: '#8fc93a', olive: '#7a7a35', maroon: '#7a2430', magenta: '#c23f9a', charcoal: '#2c2e31', ivory: '#efeadb' };
const MATTER: Record<string, string> = { steel: 'metal', iron: 'metal', aluminium: 'metal', aluminum: 'metal', titanium: 'metal', 'brushed metal': 'brushed', 'brushed steel': 'brushed', mirror: 'chrome', brass: 'gold', bronze: 'copper', painted: 'paint', enamel: 'paint', lacquer: 'paint', plasticine: 'plastic', silicone: 'rubber', porcelain: 'ceramic', clay: 'ceramic', concrete: 'stone', marble: 'stone', rock: 'stone', brick: 'stone', granite: 'stone', cloth: 'fabric', textile: 'fabric', felt: 'fabric', 'carbon fiber': 'carbon', 'carbon fibre': 'carbon', leaves: 'leaf', grass: 'leaf', plant: 'leaf', flesh: 'skin', water: 'liquid', light: 'glow', emissive: 'glow', neon: 'glow', led: 'glow', glowing: 'glow', crystal: 'glass', acrylic: 'glass', wooden: 'wood' };
const FORM: Record<string, string> = { cube: 'box', cuboid: 'box', rectangle: 'box', plate: 'box', ball: 'sphere', ellipsoid: 'sphere', dome: 'sphere', cone: 'cylinder', disc: 'cylinder', disk: 'cylinder', ring: 'torus', donut: 'torus', tube: 'pipe', wire: 'pipe', cable: 'pipe', revolve: 'lathe', extrusion: 'extrude', polygon: 'extrude', cog: 'gear', coil: 'spring', helix: 'spring', rockshape: 'blob', organic: 'blob', label: 'text' };
const KEYS: Record<string, string> = { radius: 'r', height: 'h', depth: 'h', length: 'h', thickness: 'r2', radius2: 'r2', radiustop: 'r2', tube: 'r2', position: 'at', pos: 'at', center: 'at', rotation: 'turn', rotate: 'turn', rot: 'turn', colour: 'color', dimensions: 'size', dims: 'size', mat: 'material', type: 'shape', description: 'note', profile: 'points', outline: 'points', id: 'name' };
const LOOSE = /[\s_-]+/g;

const num = (v: unknown): unknown => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v);
const list = (v: unknown): unknown => {
  if (v && typeof v === 'object' && !Array.isArray(v) && ('x' in v || 'y' in v)) {
    const o = v as Record<string, unknown>;
    return 'z' in o ? [num(o.x ?? 0), num(o.y ?? 0), num(o.z ?? 0)] : [num(o.x ?? 0), num(o.y ?? 0)];
  }
  return Array.isArray(v) ? v.map(num) : v;
};
const unwrap = (v: unknown): unknown => {
  if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

export function colourOf(v: unknown): string | undefined {
  const s = String(v ?? '').trim().toLowerCase();
  if (/^#?[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) return `#${s.replace('#', '').slice(0, 6)}`;
  if (/^#?[0-9a-f]{3}$/.test(s)) return `#${[...s.replace('#', '')].map((c) => c + c).join('')}`;
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s);
  if (rgb) return `#${rgb.slice(1, 4).map((c) => Math.min(255, Number(c)).toString(16).padStart(2, '0')).join('')}`;
  // "dark red", "warm white": the last word says which.
  return COLOURS[s] ?? COLOURS[s.split(/[\s-]+/).at(-1) ?? ''];
}

/** The material a word means, if it means one. */
export const matterOf = (w: string): string | undefined => (['metal', 'brushed', 'chrome', 'gold', 'copper', 'plastic', 'rubber', 'glass', 'ceramic', 'wood', 'stone', 'fabric', 'leather', 'carbon'].includes(w) ? w : MATTER[w]);

/** One part as it was meant. `known` are the names a part may have, `matter` and `shapes` the words that are allowed. */
export function mendPart(raw: unknown, i: number, known: string[], matter: readonly string[], shapes: readonly string[]): unknown {
  const p = unwrap(raw);
  if (!p || typeof p !== 'object' || Array.isArray(p)) return p;
  const o: Record<string, unknown> = {};
  for (const [k0, v] of Object.entries(p)) {
    if (v === null || v === undefined) continue;
    const k = known.includes(k0) ? k0 : (KEYS[k0.toLowerCase().replace(LOOSE, '')] ?? '');
    if (known.includes(k) && !(k in o && k !== k0)) o[k] = unwrap(v);
  }
  // Its own word for it says more than ours.
  if (!o.name && o.shape) o.name = `${String(o.shape)} ${i + 1}`;
  if (typeof o.shape === 'string') {
    const s = o.shape.toLowerCase().trim();
    if (s === 'cone' && o.r2 === undefined) o.r2 = 0;
    if (s === 'dome' && o.arc === undefined) o.arc = 90;
    o.shape = shapes.includes(s) ? s : (FORM[s.replace(LOOSE, '')] ?? s);
  }
  if (o.color !== undefined) {
    const c = colourOf(o.color);
    if (c) o.color = c;
    else delete o.color;
  }
  if (o.material !== undefined) {
    const m = String(o.material).toLowerCase().trim();
    const fit = matter.includes(m) ? m : (MATTER[m] ?? matter.find((x) => m.includes(x)) ?? Object.entries(MATTER).find(([w]) => m.includes(w))?.[1]);
    if (fit) o.material = fit;
    else delete o.material;
  }
  for (const k of ['r', 'r2', 'h', 'hole', 'teeth', 'turns', 'arc', 'round']) if (k in o) o[k] = num(o[k]);
  if (typeof o.teeth === 'number') o.teeth = Math.round(o.teeth);
  for (const k of ['size', 'at', 'turn', 'scale', 'spin', 'pivot', 'pull']) {
    if (!(k in o)) continue;
    let v = list(num(o[k]));
    if (typeof v === 'number') v = k === 'size' || k === 'scale' ? [v, v, v] : k === 'spin' || k === 'turn' ? [0, v, 0] : undefined;
    if (Array.isArray(v) && v.length === 2 && k === 'size') v = [...v, (v as number[])[0]];
    if (v === undefined) delete o[k];
    else o[k] = v;
  }
  for (const k of ['points', 'path']) if (Array.isArray(o[k])) o[k] = (o[k] as unknown[]).map(list);
  for (const [k, most] of [['name', 40], ['note', 200], ['group', 40], ['text', 40]] as const) if (o[k] !== undefined) o[k] = String(o[k]).trim().slice(0, most);
  return o;
}
