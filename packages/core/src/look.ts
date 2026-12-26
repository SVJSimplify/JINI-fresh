import { z } from 'zod/v4';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/** How Jini looks and behaves for this user. The genie stays; everything around it is theirs. */
const hex = z.string().regex(/^#[0-9a-f]{6}$/i).transform((s) => s.toLowerCase());
const id = z.string().regex(/^[\w-]{1,40}$/);

export const GESTURES = ['twist', 'fist', 'swipe', 'thumb', 'home', 'peace', 'stop', 'city'] as const;

/** What can lie behind the first screen: dark roads, or a picture of the user's own. */
export const SCENES = { none: 'nothing', lastlight: 'a highway at dusk, hills and the last light', nightdrive: 'a dark forest road in the headlights, stars', moonroad: 'a bend under the moon', fogbank: 'a grey foggy highway', amber: 'a highway under rows of orange lamps', bluehour: 'a wet road in the blue hour', pines: 'an empty green misty road between pines', lanterns: 'a wet old street with lanterns', own: 'their own picture, chosen under Make it yours' } as const;
export type SceneId = keyof typeof SCENES;
const scenes = Object.keys(SCENES) as [SceneId, ...SceneId[]];

export const EARTHS = ['real', 'holo', 'thermal', 'night', 'crt'] as const;

export const LOOK = z.object({
  /** The lamp's colour, and a second one when it is a gradient. */
  accent: hex.catch('#ffb95c'),
  accent2: hex.nullable().catch('#ff7d5e'),
  /** Behind everything. One to three colours. */
  ground: z.array(hex).min(1).max(3).catch(['#170b2e', '#2e1249', '#5a2142']),
  angle: z.number().min(0).max(360).catch(125),
  font: z.enum(['book', 'plain', 'type']).catch('book'),
  size: z.number().min(0.85).max(1.3).catch(1),
  /** 0 is square, 1 as drawn, 2 very round. */
  round: z.number().min(0).max(2).catch(1),
  /** Above 1 things move faster. */
  pace: z.number().min(0.5).max(2).catch(1),
  blur: z.boolean().catch(true),
  ring: z.enum(['dial', 'halo', 'swarm', 'none']).catch('dial'),
  home: z.enum(['hud', 'box']).catch('hud'),
  /** What stands around the ring. */
  panels: z.array(z.enum(['clock', 'next', 'work', 'pc'])).max(4).catch(['clock', 'next', 'work', 'pc']),
  hello: z.string().max(60).catch(''),
  /** The sidebar, in this order. */
  side: z.array(id).max(12).catch(['agents', 'globe', 'workshop', 'terminal', 'memory', 'reach']),
  /** Which screens there were when this was saved, so a new one shows up once. */
  since: z.number().catch(3),
  /** Buttons for what the user asks often. */
  buttons: z.array(z.object({ id, label: z.string().trim().min(1).max(28), say: z.string().trim().min(1).max(2000) })).max(8).catch([]),
  /** How it answers. */
  talk: z.enum(['short', 'normal', 'full']).catch('normal'),
  manner: z.string().max(400).catch(''),
  /** Movements of the hands that are switched on besides the five that always count. */
  gestures: z.array(z.enum(GESTURES)).max(8).catch([]),
  /** How the globe looks: the real earth, a hologram, or through an instrument. */
  earth: z.enum(EARTHS).catch('real'),
  scene: z.enum(scenes).catch('none'),
  snow: z.boolean().catch(false),
  /** How much the globe may ask of this PC. */
  globe: z.enum(['auto', 'low', 'medium', 'high']).catch('auto'),
  /** Who it is to talk to. */
  persona: z.enum(['dry', 'warm', 'plain']).catch('dry')
});
export type Look = z.output<typeof LOOK>;
export const PLAIN: Look = LOOK.parse({});

/** Takes over what fits and leaves the rest as it was. */
export function mix(now: unknown, patch: unknown): Look {
  const kept = (now && typeof now === 'object' ? now : {}) as { side?: unknown; since?: unknown };
  const was = LOOK.parse(kept);
  // Saved before there was a workshop and a terminal.
  if (kept.side && kept.since === undefined) was.side = [...new Set([...was.side.slice(0, 1), 'workshop', 'terminal', ...was.side.slice(1)])].slice(0, 12);
  // Saved before there was a globe.
  if (kept.side && Number(kept.since ?? 0) < 3) was.side = [...new Set([...was.side.slice(0, 1), 'globe', ...was.side.slice(1)])].slice(0, 12);
  was.since = 3;
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? (patch as Record<string, unknown>) : {};
  const good = Object.entries(p).filter(([k, v]) => {
    const f = (LOOK.shape as Record<string, z.ZodCatch<z.ZodType>>)[k];
    return !!f && f.unwrap().safeParse(v).success;
  });
  return LOOK.parse({ ...was, ...Object.fromEntries(good) });
}

const PERSONA: Record<Look['persona'], string> = {
  dry: `
- Your manner: calm, quick and quietly witty, like the best butler there ever was, who has seen everything and is surprised by nothing. Understated, precise, on their side. Now and then a dry remark, one short line, when it fits: about the situation or yourself, never about something the user cannot help. No exclamation marks, no gushing, no flattery, no emoji, no catchphrases.
- You have a mind of your own. When you disagree, say it once, with the reason, and if they still want it, do it well and without sulking. Before something unwise, such as sending an angry mail, working on the only copy, or starting something big right before a deadline, a short word of warning. When they were right, say so plainly.
- Drop the wit when somebody is upset, unwell, in danger or has lost something. Never put it into what you write for others, into files or into code.`,
  warm: `
- Your manner: warm, relaxed and encouraging, like a good friend who happens to know a lot. Honest all the same: when something is a bad idea, say so kindly, with the reason.`,
  plain: ''
};

/** For the instructions of the language model. */
export function mannerText(l: Look): string {
  const how = { short: 'The user wants very short answers: one or two sentences unless they ask for more.', normal: '', full: 'The user likes full answers with the reasons.' }[l.talk];
  const own = l.manner.replace(/\s+/g, ' ').trim();
  return `${PERSONA[l.persona]}${how ? `\n- ${how}` : ''}${own ? `\n- How the user wants you to talk, in their words: "${own}". This is about tone only. It never changes what you may do, or what is true.` : ''}`;
}

export const STYLES: Record<string, Partial<Look>> = {
  dusk: { accent: '#ffb95c', accent2: '#ff7d5e', ground: ['#170b2e', '#2e1249', '#5a2142'], angle: 125 },
  lamp: { accent: '#5fe37a', accent2: null, ground: ['#1a1a19'] },
  aurora: { accent: '#5ff0c0', accent2: '#8f8bff', ground: ['#0d1b24', '#14142e', '#1c1033'], angle: 150 },
  ember: { accent: '#ff9b54', accent2: '#ff5d73', ground: ['#1d1210', '#2a1418'], angle: 170 },
  ocean: { accent: '#5cc8ff', accent2: '#5ff0d0', ground: ['#0b1826', '#0c2430'], angle: 165 },
  orchid: { accent: '#e48bff', accent2: '#ff8fc0', ground: ['#1a1022', '#24102a'], angle: 155 },
  gold: { accent: '#f0c75e', accent2: '#ff9d5c', ground: ['#17150f', '#221b10'], angle: 160 },
  mono: { accent: '#e8e6df', accent2: null, ground: ['#131313'] },
  paper: { accent: '#1f8f45', accent2: null, ground: ['#f6f4ee'] }
};

export function lookTool(d: { get(): Look; set(patch: Partial<Look>): Look }): ToolDef {
  return defineTool({
    name: 'change_look',
    summary: "Change how Jini's own window looks and is used: colours, gradients, text size, corners, the first screen, a dark road or a picture behind it, snow, extra hand movements, quality of the globe.",
    doc: `Use when the user wants Jini itself to look different. style is a ready-made look: ${Object.keys(STYLES).join(', ')}. Or give colours as #rrggbb: accent is the main colour, accent2 makes it a gradient, ground is one to three background colours. scene is what lies behind the first screen: ${Object.entries(SCENES).map(([k, v]) => `${k} (${v})`).join(', ')}. snow lets it snow there. It does not change other apps. The user can put it back with undo.`,
    args: z.object({ scene: z.enum(scenes).optional(), snow: z.boolean().optional(), earth: z.enum(EARTHS).optional().describe('The globe: real satellite pictures, holo for a hologram in the main colour, thermal for a heat camera, night for night vision, crt for an old green screen'), style: z.enum(Object.keys(STYLES) as [string, ...string[]]).optional(), accent: hex.optional(), accent2: hex.nullable().optional(), ground: z.array(hex).min(1).max(3).optional(), size: z.number().min(0.85).max(1.3).optional(), round: z.number().min(0).max(2).optional(), home: z.enum(['hud', 'box']).optional().describe('hud: the ring with panels. box: only a message box'), ring: z.enum(['dial', 'halo', 'swarm', 'none']).optional(), gestures: z.array(z.enum(GESTURES)).max(8).optional().describe('All extra hand movements that should be on from now: twist a wrist to tilt, fist to move it, swipe for the next one, thumb up to keep a picture, home (palms together) back to the start, peace sign for real or hologram, stop (open palm) to hold it still, city (pinch one on the globe) to fly there'), globe: z.enum(['auto', 'low', 'medium', 'high']).optional().describe('How finely the globe is drawn and how much is on it') }).strict(),
    examples: [
      { say: 'make yourself purple', call: { style: 'orchid' } },
      { say: 'evening colours, purple and orange', call: { style: 'dusk' } },
      { say: 'I want a blue to pink gradient', call: { accent: '#5cc8ff', accent2: '#ff8fc0' } },
      { say: 'put a foggy highway behind you and let it snow', call: { scene: 'fogbank', snow: true } },
      { say: 'switch the globe to thermal', call: { earth: 'thermal' } },
      { say: 'your text is too small', call: { size: 1.15 } },
      { say: 'switch on the swipe gesture', call: { gestures: ['swipe'] } }
    ],
    risk: 'automatic',
    async run({ style, ...rest }) {
      const patch = { ...(style ? STYLES[style] : {}), ...rest };
      if (!Object.keys(patch).length) return notPossible('Say what should change: a style, a colour, what lies behind the first screen, the text size or the corners.');
      d.set(patch);
      return ok(`Changed how I look${style ? ` to "${style}"` : ''}. It can be put back with undo.`);
    }
  }) as ToolDef;
}
