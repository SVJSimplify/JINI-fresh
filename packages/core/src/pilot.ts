import { randomUUID } from 'node:crypto';
import { z } from 'zod/v4';
import { BYE, HEY } from './places.js';
import { defineTool, deniedBy, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * Jini's own window, by words: every button, switch, choice and field in it can be used without a hand on the mouse.
 *
 * There are two ways in. What the user says goes straight to the window, so "switch on start with Windows" needs no
 * language model and may touch every setting. What a model asks for goes the same way, but not to the settings that
 * decide what a model may do: those change only by the user's own words or hand. Questions for permission, passwords
 * and keys are out of reach for both.
 */
export interface Asked {
  do: 'look' | 'press' | 'set' | 'switch' | 'scroll' | 'back';
  what?: string;
  value?: string;
  on?: boolean;
  screen?: string;
  /** Said by the user, not thought of by a model. */
  user: boolean;
}
export interface Answered {
  /** `guarded`: only the user can. `several`: more than one fits. */
  how: 'did' | 'none' | 'guarded' | 'several' | 'off' | 'failed';
  /** The name on the control, and what it says now. */
  name?: string;
  state?: string;
  others?: string[];
  screen?: string;
  /** What is on the screen, for a model. */
  text?: string;
}
const WAIT = 9000;
/** What cannot be put back with one more word. A model asks before it presses these. */
const FINAL = /\b(delete|remove|forget|erase|reset|clear|empty|discard|disconnect|unpair|uninstall|start over|put everything back|sign out|log out|quit)\b/i;

export class Pilot {
  private readonly open = new Map<string, (a: Answered) => void>();
  constructor(private readonly d: { isOpen(): boolean; send(e: { type: 'ui.ask'; id: string } & Asked): void; wait?: number }) {}

  ask(a: Asked): Promise<Answered> {
    if (!this.d.isOpen()) return Promise.resolve({ how: 'off' });
    const id = randomUUID();
    return new Promise((r) => {
      const over = (x: Answered) => (clearTimeout(timer), this.open.delete(id), r(x));
      const timer = setTimeout(() => over({ how: 'off' }), this.d.wait ?? WAIT);
      timer.unref?.();
      this.open.set(id, over);
      this.d.send({ type: 'ui.ask', id, ...a });
    });
  }
  answer(id: string, a: Answered): boolean {
    const f = this.open.get(id);
    f?.(a);
    return !!f;
  }

  /** The user's own words, without a language model. Only what is really there is taken as meant. */
  async quick(said: string): Promise<string | undefined> {
    const a = wanted(said);
    if (!a || !this.d.isOpen()) return undefined;
    const r = await this.ask({ ...a, user: true });
    if (r.how === 'several') return `There are a few of those: ${r.others!.slice(0, 5).join(', ')}. Which one?`;
    if (r.how !== 'did') return undefined;
    if (a.do === 'scroll' || a.do === 'back') return a.do === 'back' ? 'Back.' : 'There.';
    const name = r.name?.replace(/[\s?.:∙]+(?:Optional)?$/, '');
    return a.do === 'press' && !r.state ? `${name}.` : `${name}: ${r.state}.`;
  }

  tool(): ToolDef {
    return defineTool({
      name: 'jini_window',
      summary: "Use your own window like a hand would: press any button, flip a switch, choose, fill in a field, scroll, or read what is on the screen in it.",
      doc: `For anything in Jini's own window that no other tool of yours does. When one does (globe, terminal, workshop, change_look, channel, schedule_task), use that. do "look": what is on the screen and every control on it, screen opens another one first. "press": a button, a link, a tab or a choice, by its name in what. "switch": on true or false. "set": puts value into a field, a slider or a list. "scroll": what is up, down, top or bottom. "back". A name that is not on this screen is looked for on the others. Settings that decide what you may do are not yours to change: then tell the user the words to say, such as "switch on ask me more often". You never see or fill in passwords and keys.`,
      args: z.object({ do: z.enum(['look', 'press', 'switch', 'set', 'scroll', 'back']), what: z.string().min(1).max(120).optional(), value: z.string().max(2000).optional(), on: z.boolean().optional(), screen: z.string().max(40).optional() }).strict(),
      examples: [
        { say: 'let it start with Windows', call: { do: 'switch', what: 'Start with Windows', on: true } },
        { say: 'call me Boss from now on', call: { do: 'set', what: 'What should Jini call you?', value: 'Boss' } },
        { say: 'what can I change in the settings', call: { do: 'look', screen: 'settings' } }
      ],
      asks: (a: { what?: string }) => `Press "${a.what ?? ''}" in Jini's window`,
      risk: (a) => (a.do === 'press' && FINAL.test(a.what ?? '') ? 'controlled' : 'automatic'),
      timeoutMs: 60_000,
      run: async (a) => {
        if (a.do !== 'look' && a.do !== 'back' && !a.what) return notPossible('Say which one, in what.');
        if (a.do === 'switch' && a.on === undefined) return notPossible('Say on: true or false.');
        if (a.do === 'set' && a.value === undefined) return notPossible('Say what to put in, in value.');
        const r = await this.ask({ ...a, user: false });
        if (r.how === 'off') return notPossible("Jini's window is not open on the PC, or it did not answer.");
        if (r.how === 'guarded') return deniedBy(`"${r.name}" decides what you may do, or is private, so only the user can change it. They can say it themselves ("${a.do === 'switch' ? `switch ${a.on ? 'on' : 'off'}` : 'press'} ${r.name}") or press it.`);
        if (r.how === 'several') return notPossible(`More than one fits: ${r.others!.slice(0, 8).join('; ')}. Use the whole name.`);
        if (r.how === 'none') return notPossible(`Nothing in Jini's window is called "${a.what}".${r.text ? `\n${r.text}` : ''}`);
        if (r.how === 'failed') return notPossible(`"${r.name}" cannot be used right now${r.state ? `: ${r.state}` : ''}.`);
        return ok([r.name ? `${r.name}${r.state ? `: ${r.state}` : ' was pressed'}.` : '', r.text ?? ''].filter(Boolean).join('\n'));
      }
    }) as ToolDef;
  }
}

/** "Press Save", "turn snow on", "set the speed to faster", "scroll down". */
export function wanted(said: string): Omit<Asked, 'user'> | undefined {
  const m = (r: string) => new RegExp(`${HEY}${r}${BYE}`, 'i').exec(said.trim());
  const name = (s: string) => s.replace(/^(?:the|on|that says)\s+/i, '').replace(/\s+(?:button|switch|setting|option|tab|link)$/i, '').replace(/^["“]|["”]$/g, '')
      .trim()
      // Its own name at the end was taken for a form of address.
      .replace(/\bhey$/i, 'hey jini');
  let r = m('scroll (?:to the )?(up|down|top|bottom)(?: a bit| more)?') ?? m('page (up|down)');
  if (r) return { do: 'scroll', what: r[1]!.toLowerCase() };
  if (m('(?:go )?back(?: one)?')) return { do: 'back' };
  r = m('(?:press|click|tap|hit|push)(?: on)? (.{2,80}?)');
  if (r) return { do: 'press', what: name(r[1]!) };
  r = m('(?:turn|switch) (on|off) (.{2,80}?)');
  if (r) return { do: 'switch', on: r[1]!.toLowerCase() === 'on', what: name(r[2]!) };
  r = m('(?:turn|switch) (.{2,80}?) (on|off)');
  if (r) return { do: 'switch', on: r[2]!.toLowerCase() === 'on', what: name(r[1]!) };
  r = m('(enable|disable|untick|tick|check|uncheck) (.{2,80}?)');
  if (r) return { do: 'switch', on: !/^(?:dis|un)/i.test(r[1]!), what: name(r[2]!) };
  r = m('(?:choose|select|pick) (.{2,80}?)');
  if (r) return { do: 'press', what: name(r[1]!) };
  r = /^(?:please |jini,? |and )?call me ((?!an? |at |when|back|later|if |in |on |tomorrow|maybe)\S+(?: \S+)?)(?: from now on| please)?[.!]?$/i.exec(said.trim());
  if (r) return { do: 'set', what: 'call you', value: r[1]!.replace(/[.!]$/, '') };
  r = m('(?:set|change|put) (.{2,60}?) (?:to|on) (.{1,80}?)');
  if (r) return { do: 'set', what: name(r[1]!), value: r[2]! };
  return undefined;
}
