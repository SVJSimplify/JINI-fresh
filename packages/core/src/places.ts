import { z } from 'zod/v4';
import { defineTool, notPossible, ok, type ToolDef } from './tools/types.js';

/**
 * Jini's own screens: what each one is for, and what people call it. Without this Jini does not know its own
 * house, and "open the 3D workshop" ends up in some program of Windows that has 3D in its name.
 */
export interface Place {
  id: string;
  label: string;
  /** What is there and how it is used, for the model. */
  about: string;
  /** Names that can only mean this one, also when an app sounds similar. */
  names: RegExp;
  /** Names a program of Windows could have as well. They count together with "your", "Jini's", "screen" and the like. */
  shared?: RegExp;
}

export const PLACES: Place[] = [
  { id: 'home', label: 'Chat', about: 'the conversation, and missions: when several agents work on one goal, they are all shown there live', names: /^(chat|home|main|mission)( ?view)?$/, shared: /^(start|conversation)$/ },
  { id: 'workshop', label: 'Workshop', about: '3D models built from parts. The user turns them and pulls them apart by mouse or, with "Use your hands", through the webcam, points at a part and says "make this red" or "what is this". Real or hologram. build_3d makes a new one, show_3d and change_3d work on it', names: /^((3 ?d|hologram|holo|model) ?)?work ?shop$|^(3 ?d|hologram|holo)( (app|lab|room|studio|view|models?|section|thing|area))?$/ },
  { id: 'globe', label: 'Globe', about: 'the world as a live hologram: flights, satellites, earthquakes, storms, rain, air, launches, ships, cameras, radio, news, the user\'s people and trips, and the night sky. The globe tool puts things on it, and the user can point at one and ask what it is', names: /^(globe|earth|world( map)?|planet|(hologram|live|3 ?d) (globe|earth|world))$/ },
  { id: 'terminal', label: 'Terminal', about: 'real terminals shared by both (terminal types in them). Claude Code, Codex and other agents at work are shown there live', names: /^(shared|live) terminals?$/, shared: /^terminals?$/ },
  { id: 'agents', label: 'Agents', about: 'Claude Code, Codex and the like, the user\'s own agents, who works on what, and giving them work', names: /^(agents?|sub ?agents?)$/ },
  { id: 'memory', label: 'Memory', about: 'what Jini has remembered about the user, to read, correct or delete', names: /^memor(y|ies)$/ },
  { id: 'reach', label: 'What Jini can use', about: 'connect services, plugins and sign-ins', names: /^(what (you|jini) can use|connections?|connectors?|plugins?|integrations?)$/ },
  { id: 'yours', label: 'Make it yours', about: 'colours, animations, the first screen, own buttons and how Jini talks', names: /^(make it yours|theme|appearance|look and feel|colou?rs|customi[sz]ation)$/ },
  { id: 'settings', label: 'Settings', about: 'the language model, the voice (Deepgram, ElevenLabs, Sarvam, an own service, or this PC), "Hey Jini", folders Jini may work in, how often it asks, updates', names: /^(voice|model|update|jini) (settings?|options|preferences)$/, shared: /^(settings?|options|preferences)$/ },
  { id: 'advanced', label: 'Advanced', about: 'an own model address, rules, search keys and the engine that does coding work', names: /^advanced( settings?| options)?$|^(engine|rules)( settings?)?$/ },
  { id: 'activity', label: 'What Jini did', about: 'every action with its reason, and what can be put back', names: /^(what (you|jini) did|activity|history|audit( log)?)$/ },
  { id: 'tasks', label: 'Reminders and routines', about: 'what runs by itself, and when', names: /^(reminders?( and routines)?|routines?|automations?|scheduled? ?tasks?)$/, shared: /^tasks?$/ },
  { id: 'check', label: 'Check Jini', about: 'tries out every part of Jini on this PC, whole tasks too, and writes a report to copy', names: /^(check ?up|self ?(test|check)|system check|health check|diagnostics?|check jini)$/ },
  { id: 'visual', label: 'Plan map', about: 'every step of a bigger job and how the steps hang together', names: /^(plan|mind|job) ?map$/ },
  { id: 'devices', label: 'Phone', about: 'link the Android phone', names: /^(phone|devices?|pairing|qr( code)?)$/ },
  { id: 'integrations', label: 'Plugins and servers', about: 'add plugins, skills and MCP servers by address, from GitHub or by command', names: /^(plugins and servers|mcp( servers?)?|skills)$/ },
  { id: 'browser', label: 'Browser extension', about: 'the optional extension that lets Jini work in the tabs the user has open', names: /^browser (extension|bridge)$/ },
  { id: 'desktop', label: 'Apps and windows', about: 'which programs and windows are open, and which programs Jini found on this PC', names: /^apps and windows$/, shared: /^(apps|windows|programs)$/ },
  { id: 'extensions', label: 'My tabs', about: 'small screens Jini made for the user', names: /^(my )?(own )?(tabs|extensions)$/ }
];

/** Said when one is opened at once. */
export const SAY_PLACE: Record<string, string> = { home: 'Here we are.', workshop: 'Here is the workshop.', globe: 'Here is the world.', terminal: 'Here is the terminal.', agents: 'Here are your agents.', memory: 'Here is what I remember.', settings: 'Here are the settings.', visual: 'Here is the plan map.', yours: 'Here you can make it yours.', check: 'Here you can check every part of me.' };

const OURS = /\b(your|yours|jini'?s?|genie'?s?|jarvis'?s?|own|screen|page|tab|section)\b/i;
const tidyName = (s: string) =>
  s
    .toLowerCase()
    .replace(/\bthree[- ]?(?:d|dee|dimensional)\b|\b3[- ]?(?:d|dee|dimensional)\b/g, '3d')
    .replace(/\b(?:the|a|my|your|yours|own|jini'?s?|genie'?s?|jarvis'?s?)\b|[.,!?"]/g, ' ')
    .replace(/\b(?:screen|page|tab|section|window)\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The screen somebody means, or undefined when it can be something else on this PC. */
export function placeOf(name: string): Place | undefined {
  const n = tidyName(name);
  if (!n) return undefined;
  const ours = OURS.test(name);
  return PLACES.find((p) => p.names.test(n) || (ours && p.shared?.test(n)));
}

/** Asked for as if it were a program: only what cannot be one. */
export const placeNotApp = (name: string): Place | undefined => {
  const p = placeOf(name);
  return p && (p.id === 'workshop' || OURS.test(name)) ? p : undefined;
};

export const HEY = '^(?:(?:hey|ok|okay|so|jini|genie|please|can you|could you|now|and)[\\s,]+)*';
export const BYE = '(?:\\s+(?:please|now|for me|jini))*[.!?\\s]*$';
const GO = (n: number) => new RegExp(`${HEY}(?:open(?: up)?|show(?: me)?|go to|go back to|take me to|bring up|switch to|launch|start|pull up|put up)\\s+(.{2,${n}}?)${BYE}`, 'i');
/** "Pull the workshop up": the same with the word at the end. */
const UP = (n: number) => new RegExp(`${HEY}(?:open|bring|pull|call|put)\\s+(.{2,${n}}?)\\s+(?:back )?up${BYE}`, 'i');
/** What somebody wants to see, out of "pull up X", "pull X up", "show me X". */
export const wantsUp = (said: string, longest = 40): string | undefined => {
  const s = said.trim();
  return (UP(longest).exec(s) ?? GO(longest).exec(s))?.[1];
};
/** "Open the workshop" and nothing more: done at once, without a language model. */
export function wantsPlace(said: string): Place | undefined {
  const what = wantsUp(said);
  if (!what) return undefined;
  // Said to Jini, these two are Jini's own. Those of Windows are called "Windows settings" and "PowerShell".
  const p = placeOf(what) ?? PLACES.find((x) => ['settings', 'terminal'].includes(x.id) && x.shared?.test(tidyName(what)));
  // "Open the phone" or "show me the history" alone could be about anything.
  return p && (['workshop', 'globe', 'terminal', 'agents', 'memory', 'visual', 'yours', 'check'].includes(p.id) || OURS.test(what) || p.id === 'settings') ? p : undefined;
}

export const placesPage = (): string =>
  `\n\nYour own app. These are its screens, and you are the one who has them. Open one with jini_screen. When the user names one of them (the workshop, 3D, the terminal, agents, memory), they mean this and not a Windows program:\n${PLACES.map((p) => `- ${p.label} (${p.id}): ${p.about}`).join('\n')}\nBy voice: the wave button, or "Hey Jini" once it is switched on. A small bar over other windows takes commands with Ctrl Alt J.`;

export function placeTool(go: (id: string) => boolean): ToolDef {
  const ids = PLACES.map((p) => p.id) as [string, ...string[]];
  return defineTool({
    name: 'jini_screen',
    summary: "Open one of your own screens in Jini's window: the 3D workshop, the terminal, agents, memory, settings and others.",
    doc: `Use when the user wants to see or go to something that belongs to Jini itself. Never use open_app for these. ${PLACES.map((p) => `${p.id}: ${p.label}`).join('; ')}.`,
    args: z.object({ screen: z.enum(ids) }).strict(),
    examples: [
      { say: 'open the 3D workshop', call: { screen: 'workshop' } },
      { say: 'where do I change your voice', call: { screen: 'settings' } }
    ],
    risk: 'automatic',
    timeoutMs: 3000,
    run: async ({ screen }) => {
      const p = PLACES.find((x) => x.id === screen)!;
      return go(p.id) ? ok(`${p.label} is open in Jini's window.`) : notPossible("Jini's window is not open on the PC right now.");
    }
  }) as ToolDef;
}
