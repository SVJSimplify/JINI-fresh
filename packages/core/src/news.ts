import type { Store } from './store.js';

/**
 * What changed for the person, newest last. Whoever adds something people can use adds a line at the end: it is told to
 * Jini after the update, and shown under Settings, Updates. Lines are never moved or removed, because what somebody has
 * already seen is kept as a count.
 */
export const NEWS: string[] = [
  'In the workshop, point at a part and say "make this red" or "what is this".',
  'Several agents working on one goal are shown live around the genie, with their orders and results.',
  'Sarvam can be the voice, for English and Indian languages. Choose it in Settings under Voice.',
  'Claude Code and Codex are shown live in the Terminal while they work, and you can go on in them yourself.',
  'Name a folder once, and coding agents work in it without asking each time.',
  'Say "open the workshop" or "pull the terminal up", and Jini opens its own screen.',
  'Say "pull up the weather", "pull up my reminders", a file, pictures or a web search, and it comes up as a card. Then say "bigger", "next" or "close it", or use the mouse.',
  'Jini looks things up in a browser of its own, inside its window, and leaves yours alone. Watch it live on a card, press Take over to use the page yourself, and say "carry on" to give it back.',
  'The Globe: say "show me flights over Berlin, Hyderabad and Tokyo", "earthquakes", "where is the ISS" or "show me the sky". Point at something and ask "what is this".',
  'Say "brief me", tell Jini your trips and where your people live, or "tell me when the ISS is over my city", and it keeps an eye on it.',
  'Hands: they no longer mix each other up when they cross, your arms are seen too, and under "Choose more movements" there are eight more to switch on.',
  'Channels: one main chat for everything, and channels for what goes on, each with its purpose and folder. Say "make a channel for the website", then "tell #website to use the new logo" from anywhere. Your older chats are all still there, under Earlier chats.',
  'Scheduled work: "brief me at 8 every morning" or "check that flight every hour". It catches up after your PC was asleep, answers in the chat you asked in, and goes on beside the clock when you close the window.',
  'What goes on now is in the side bar: the song that plays, with its picture and buttons, and every app, page, timer, command and helper Jini started, for as long as it is there. It follows Spotify, the browser and anything else that plays.',
  'The Globe finds any place in the world, down to the building: say "where is Charminar", "find coffee near me", "route from home to the airport" or "how far is Goa". Close up there are streets, water and houses now.',
  'Street view on the Globe: come close and press Street view, or say "street view of the Eiffel Tower". Look about in photos people took on the street, drive on with the arrows, or open Google Street View from there.',
  'Every flight on the Globe shows where it comes from and where it goes. Point at one for its airline, how far it has come and when it lands. News of them comes every four seconds, and they glide instead of jumping.',
  'Eight dark roads to put behind the first screen, or your own picture, and snow if you like. Say "put a foggy highway behind you and let it snow", or look under Make it yours, First screen.',
  'Hands-free: everything in Jini\'s window works by its name. Say "turn on snow", "open settings", "start with Windows on", "press Layers", "scroll down" or "go back". The conversation goes on beside every screen. Passwords, keys and what Jini may do by itself stay yours.',
  'Jini knows what is in every layer of the Globe, over one place or several: "which flights over Hyderabad go to Delhi, and when do they land", "what lands next", "earthquakes near Tokyo stronger than 5".',
  'Mark the map: "draw a red circle around the airport with 50 km called No drones". Areas stay until you take them off, and work as places: "flights over No drones".',
  'The Globe looks like the earth now: satellite pictures, yesterday\'s clouds, city lights where it is night, stars behind it. Say "switch to thermal", "night vision", "hologram", "old screen" or "real", or choose under Layers. Light keeps it easy on a slow PC.',
  'Many eyes at once: "show me the cameras in London and Hong Kong at once" puts live road cameras side by side. New ones: Hong Kong, Toronto, British Columbia, Calgary, Norway, Iceland, San Francisco and San Diego.',
  'Say "turn on detection boxes" to frame everything in view with its name, height and speed, and "the full picture of Tokyo" for all there is to know about a place. "Go back" brings your view back as it was.',
  'Be shown round: "take me round Tokyo", "tour of the wonders of the world", or name the sights yourself. Jini flies from one to the next and tells you about it, with a live camera where there is one. Say "next", "wait", "tell me more" or "stop the tour".',
  'Another time: "replay the last day" or "go back six hours" on the Globe. Earthquakes, satellites, day and night are of then, and planes as far as Jini watched them itself. Say "pause", "faster" or "back to now".',
  'Ask which flights go where: "flights over Berlin, Tokyo and Hyderabad", then "which ones are going towards Europe?". Jini knows countries and whole parts of the world, and says for how many planes nobody publishes a route.'
];

interface Seen {
  version?: string;
  count: number;
  /** The last update that brought something: from where, when and what. */
  last?: { from?: string; at: number; first: number };
}
export interface News {
  version?: string;
  from?: string;
  at?: number;
  items: string[];
}

const FRESH_MS = 14 * 86400_000;

/** Called once at the start: notes whether this is a newer Jini than last time. */
export function noteVersion(store: Pick<Store, 'getSetting' | 'setSetting'>, version: string | undefined, fresh: boolean, now = Date.now()): void {
  const was = store.getSetting<Seen>('news.seen');
  // A first start has nothing that is new against before.
  const count = was?.count ?? (fresh ? NEWS.length : Math.max(0, NEWS.length - 2));
  const last = NEWS.length > count ? { from: was?.version, at: now, first: count } : was?.last;
  if (was && was.version === version && was.count === NEWS.length) return;
  store.setSetting('news.seen', { version, count: NEWS.length, last } satisfies Seen);
}

export function newsOf(store: Pick<Store, 'getSetting'>, now = Date.now()): News {
  const s = store.getSetting<Seen>('news.seen');
  const l = s?.last && now - s.last.at < FRESH_MS ? s.last : undefined;
  return { version: s?.version, from: l?.from, at: l?.at, items: l ? NEWS.slice(l.first) : [] };
}

/** For the model: which Jini this is and what came with the last update. */
export function newsPage(n: News): string {
  if (!n.version && !n.items.length) return '';
  return `\n${n.version ? `This is Jini ${n.version}.` : ''}${n.items.length ? ` New for the user since the last update${n.from ? ` (before: ${n.from})` : ''}, to tell when asked what is new or what changed:\n${n.items.map((x) => `- ${x}`).join('\n')}` : ''}`;
}
