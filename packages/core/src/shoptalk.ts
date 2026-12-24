import { colourOf, matterOf } from './workshop-mend.js';
import type { Part, Show, Workshop } from './workshop.js';

/**
 * Pointing and talking. "Make this red" and "what is that?" are about the part somebody points at, and are done at
 * once, without asking a language model. Whatever is not plainly one of these goes the usual way, with a note of
 * what is on the screen, so there too "this" means the right thing.
 */
export interface Screen {
  /** The model in the window, while the workshop is what the user sees. */
  id?: string;
  part?: string;
  /** What was pointed at just before. A sentence takes longer than a finger stays still. */
  before?: { part: string; until: number };
}
const LINGER = 4000;

const PLEASE = /^(?:(?:hey|ok(?:ay)?|and|now|then|so|please|just|jini|genie|can you|could you|would you|will you|let'?s|i want you to|i'd like you to)[, ]+)+/i;
const TAIL = /(?:[, ]+(?:please|for me|now|jini|genie|thanks|thank you|instead|again))+$/i;
const THIS = String.raw`(?:(?:this|that) (?:one|part|thing|piece)|this|that|it)`;
const REF = String.raw`(${THIS}|(?:the |my |these |those |all the )?[a-z][\w' -]{1,38}?)`;
const re = (s: string) => new RegExp(`^${s}$`, 'i');

const PAINT = /^(?:make|paint|turn|colou?r|dye) (.{2,60})$/i;
const SIZE = re(String.raw`make ${REF} (?:(a (?:little|bit|tiny bit|little bit)|slightly|much|a lot|way|twice as) )?(bigger|larger|smaller|big|small|taller|longer|shorter|wider|thinner|thicker|flatter)`);
const DROP = re(String.raw`(?:remove|delete|take off|take away|get rid of|lose) ${REF}`);
const WHAT = re(String.raw`(?:what(?:'?s| is| are| was) ${REF}(?: called)?|what am i (?:pointing at|looking at|touching)|what do you call ${REF}|(?:and )?${THIS}\??)`);
const DOES = re(String.raw`(?:what does ${REF} do|what(?:'s| is) ${REF} (?:for|good for|doing)|(?:tell me|say something) about ${REF}|explain ${REF}|how does ${REF} work)`);
const APART = /^(?:(?:take|pull|break) (?:it|this|that|the (?:whole )?(?:thing|model)|everything) (?:all )?apart|explode(?: (?:it|this|the (?:thing|model)))?|show me (?:the )?(?:inside|insides|parts)|open it up)$/i;
const WHOLE = /^(?:put (?:it|this|that|the (?:thing|model)|everything) (?:all )?(?:back )?together(?: again)?|(?:re)?assemble (?:it|this)|close it(?: up)?|back together)$/i;
const HOLO = /^(?:(?:show|make|turn) (?:it|this|that)(?: (?:in|into|as))?(?: a)? |(?:switch|go) to (?:a |the )?|as a )?hologram(?: (?:mode|view))?$/i;
const REAL = /^(?:(?:show|make) (?:it|this|that)(?: look)? (?:as )?real|(?:switch|go) to (?:the )?real(?: (?:one|mode|view|thing))?|real (?:mode|view))$/i;
const SPIN = /^(?:spin|turn|rotate) (?:it|this|that)(?: (?:around|round))?$/i;
const STILL = /^(?:stop (?:spinning|turning|rotating)(?: (?:it|this|that))?|(?:hold|keep) (?:it|this|that) still|stop it spinning)$/i;
const BACK = /^(?:undo(?: (?:it|that|this))?|(?:change|put|turn|take) (?:it|that|this) back|go back|no,? (?:the way it was|like before)|(?:make it )?(?:the way it was|like (?:it was )?before))$/i;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dot = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const simple = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** "blades" and "blade" are the same thing to somebody who talks. */
const one = (s: string) => simple(s).split(' ').map((w) => (w.length > 3 ? w.replace(/(?<=[^s])s$/, '') : w)).join(' ');
const isThis = new RegExp(`^${THIS}$`, 'i');

const shade = (hex: string, by: number): string => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${c.map((v) => Math.round(by < 0 ? v * (1 + by) : v + (255 - v) * by).toString(16).padStart(2, '0')).join('')}`;
};

/** "dark red", "gold", "blue glass". Undefined when one of the words is none of it: then somebody else has to understand it. */
export function lookOf(words: string): { color?: string; material?: Part['material']; fresh?: boolean } | undefined {
  let color: string | undefined;
  let material: Part['material'] | undefined;
  let by = 0;
  const list = words.toLowerCase().replace(/\b(?:a|an|of|colou?r|and|made|out|shiny|solid|like|all|completely|very|really)\b/g, ' ').split(/[\s-]+/).filter(Boolean);
  if (!list.length || list.length > 4) return undefined;
  for (const w of list) {
    if (w === 'dark' || w === 'deep') by = -0.45;
    else if (w === 'light' || w === 'pale' || w === 'bright') by = w === 'bright' ? 0.12 : 0.45;
    else {
      const m = matterOf(w);
      const c = colourOf(w);
      if (m && !material) material = m as Part['material'];
      else if (c && !color) color = c;
      else return undefined;
    }
  }
  if (!color && !material) return undefined;
  if (color && by) color = shade(color, by);
  // Gold is golden by itself. An old colour would spoil it.
  return { ...(color ? { color } : {}), ...(material ? { material, ...(color ? {} : { fresh: true }) } : {}) };
}

export class ShopTalk {
  screen: Screen = {};
  private lastChange = 0;

  constructor(
    private readonly shop: Pick<Workshop, 'get' | 'tweak' | 'back' | 'show'>,
    private readonly now: () => number = Date.now
  ) {}

  /** The window says what it shows and what is pointed at. Without an id the user is somewhere else. */
  see(id?: string, part?: string): void {
    const was = this.screen;
    this.screen = { id, part, before: was.part && was.part !== part && id === was.id ? { part: was.part, until: this.now() + LINGER } : id === was.id ? was.before : undefined };
  }

  /** The part that "this" means. */
  part(): Part | undefined {
    const { id, part, before } = this.screen;
    const name = part ?? (before && before.until > this.now() ? before.part : undefined);
    return id && name ? this.shop.get(id)?.model?.parts.find((p) => p.name === name) : undefined;
  }

  private find(ref: string): Part | undefined {
    if (isThis.test(ref.trim())) return this.part();
    const w = one(ref.replace(/^(?:the|my|these|those|all the) /i, ''));
    const all = this.shop.get(this.screen.id!)?.model?.parts ?? [];
    return all.find((p) => one(p.name) === w) ?? (all.filter((p) => one(p.name).split(' ').includes(w)).length === 1 ? all.find((p) => one(p.name).split(' ').includes(w)) : undefined);
  }

  /** Done and answered at once, or undefined when it is not one of the plain ones. */
  quick(said: string): string | undefined {
    const { id } = this.screen;
    if (!id || said.length > 120) return undefined;
    const k = this.shop.get(id);
    if (!k) return undefined;
    const text = said.trim().replace(/[.!?\s]+$/, '').replace(PLEASE, '').replace(TAIL, '').trim();
    const show = (s: Omit<Show, 'id'>, says: string) => (this.shop.show({ id, ...s }), says);
    if (APART.test(text)) return show({ explode: 1 }, 'There, all of it.');
    if (WHOLE.test(text)) return show({ explode: 0 }, 'Back in one piece.');
    if (HOLO.test(text)) return show({ look: 'holo' }, 'As a hologram.');
    if (REAL.test(text)) return show({ look: 'real' }, 'The real thing.');
    if (STILL.test(text)) return show({ spin: false }, 'Holding still.');
    if (SPIN.test(text) && !this.part()) return show({ spin: true }, 'Round it goes.');
    if (BACK.test(text)) {
      if (this.now() - this.lastChange > 5 * 60000) return undefined;
      const was = this.shop.back(id);
      if (!was) return undefined;
      this.shop.show({ id });
      return 'The way it was.';
    }
    if (!k.model) return undefined;

    const what = WHAT.exec(text);
    const does = what ? undefined : DOES.exec(text);
    if (what || does) {
      const ref = (what ?? does)!.slice(1).find(Boolean) ?? 'this';
      const p = this.find(ref);
      // Without a note there is nothing to tell. A language model may know.
      if (!p || (does && !p.note)) return undefined;
      // What is pointed at already needs no pointing out.
      if (!isThis.test(ref.trim())) this.shop.show({ id, part: p.name });
      return p.note ? `${does ? '' : `${cap(p.name)}. `}${dot(cap(p.note))}` : `That is the ${p.name.toLowerCase()}.`;
    }

    const paint = PAINT.exec(text);
    const words = paint?.[1]!.split(/\s+/) ?? [];
    // Where the thing ends and the colour begins: as much colour as makes sense, and something before it that is there.
    for (let n = Math.min(4, words.length - 1); n > 0; n--) {
      const wish = words.slice(-n).join(' ');
      const looks = lookOf(wish);
      const p = looks && this.find(words.slice(0, -n).join(' ').replace(/(?: (?:in|to|into|be))+$/i, ''));
      if (!looks || !p) continue;
      const { fresh, ...look } = looks;
      return this.change(id, p, { ...look, ...(fresh ? { color: undefined } : {}) }, `${cap(p.name)}, ${wish.toLowerCase()}. Done.`);
    }
    const size = SIZE.exec(text);
    if (size) {
      const p = this.find(size[1]!);
      if (!p) return undefined;
      const step = !size[2] ? 1.3 : /much|lot|way|twice/i.test(size[2]) ? (/twice/i.test(size[2]) ? 2 : 1.7) : 1.12;
      const w = size[3]!.toLowerCase();
      const k3: [number, number, number] = /^(?:smaller|small)$/.test(w) ? [1 / step, 1 / step, 1 / step] : /^(?:taller|longer)$/.test(w) ? [1, step, 1] : /^(?:shorter|flatter)$/.test(w) ? [1, 1 / step, 1] : /^(?:wider|thicker)$/.test(w) ? [step, 1, step] : w === 'thinner' ? [1 / step, 1, 1 / step] : [step, step, step];
      const was = p.scale ?? [1, 1, 1];
      return this.change(id, p, { scale: was.map((v, i) => Math.round(v * k3[i]! * 1000) / 1000) as [number, number, number] }, `${cap(p.name)}, ${w}. Say "undo" if that was too much.`);
    }
    const drop = DROP.exec(text);
    if (drop) {
      const p = this.find(drop[1]!);
      if (!p || k.model.parts.length < 2) return undefined;
      return this.change(id, p, null, `The ${p.name.toLowerCase()} is gone. Say "undo" and it is back.`);
    }
    return undefined;
  }

  private change(id: string, p: Part, to: Partial<Part> | null, says: string): string {
    const k = this.shop.tweak(id, p.name, to);
    this.lastChange = this.now();
    // One that comes with Jini turns into a copy, and from here on the copy is what is on the screen.
    this.screen = { id: k.id, part: to ? this.screen.part : undefined };
    this.shop.show({ id: k.id, ...(to ? { flash: [p.name] } : {}) });
    return says;
  }

  /** What is on the screen, for the language model. */
  note(): string {
    const k = this.screen.id ? this.shop.get(this.screen.id) : undefined;
    if (!k) return '';
    const p = this.part();
    const names = k.model?.parts.map((x) => x.name) ?? [];
    return `\n\n(The user is looking at the 3D workshop with "${k.name}" in it.${p ? ` They point at its part "${p.name}"${p.note ? `, which is: ${p.note.replace(/[()]/g, '')}` : ''}. "This", "that" and "it" mean this part unless something else is meant.` : ''}${names.length ? ` Its parts: ${names.slice(0, 40).join(', ')}${names.length > 40 ? ' and more' : ''}.` : ''} Change it with change_3d, show it with show_3d.)`;
  }
}
