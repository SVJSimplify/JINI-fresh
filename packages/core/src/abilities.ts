/**
 * What Jini can do, in words a person would use, worked out from what is really there at this moment. The model
 * gets it with every message, "what can you do" is answered from it, and it is used to catch a reply that says
 * "I can't" about something that is on the list.
 */
export interface Ability {
  id: string;
  /** For the user and the model alike. */
  say: string;
  /** Any one of these makes it possible. */
  tools: string[];
  /** How to start, for the model. */
  how: string;
  /** Words in a request that call for it. */
  when: RegExp;
}

export const ABILITIES: Ability[] = [
  { id: 'browser', say: "Use the user's own Edge, Chrome, Brave or Firefox, with their tabs and sign-ins", tools: ['use_browser'], how: 'use_browser', when: /\b(browser|edge|chrome|brave|firefox|tabs?|web ?page|web ?site|this page|url|link|gmail|youtube)\b/i },
  { id: 'cards', say: 'Pull things up as live cards: weather, web results, pictures, videos, files, reminders, agents at work, notes', tools: ['pull_up', 'card'], how: 'pull_up', when: /\b(pull|bring|put) (.{1,60} )?up\b|\bweather|forecast|show me|pictures of\b/i },
  { id: 'globe', say: "Find any place, address or landmark on your globe and pin it, what is near it, routes and distances, photos from the street, and show the world live: flights, satellites, earthquakes, storms, rain, air, launches, ships, cameras, the user's people and trips, the night sky", tools: ['globe', 'my_world'], how: 'globe', when: /\b(globe|maps?|where is|where's|pin(point)?|locate|location|near(by| me)?|route|street ?view|directions?|how far|distance|address|flights?|planes?|satellites?|space station|iss|earth ?quakes?|storms?|cyclones?|hurricanes?|volcano|air quality|aqi|rocket|launch(es)?|ships?|night sky|stars|trip|flying to)\b/i },
  { id: 'watch', say: 'Tell the user when something happens: a flight lands, the space station passes over, an earthquake, a storm, bad air', tools: ['watch_for'], how: 'watch_for', when: /\b(tell me when|let me know when|warn me|alert me|watch for)\b/i },
  { id: 'brief', say: 'Brief the user on their day', tools: ['briefing'], how: 'briefing', when: /\b(brief(ing)?|good morning|what did i miss|my day)\b/i },
  { id: 'web', say: 'Search the web and read pages', tools: ['web_search', 'read_webpage'], how: 'web_search, then read_webpage', when: /\b(search|look up|google|find out|latest|news|price|weather|who is|what is the)\b/i },
  { id: 'ownweb', say: 'Work on websites by itself in the background', tools: ['web_open'], how: 'web_open and web_use', when: /\b(fill (in|out)|form|book|sign up|compare|shop)\b/i },
  { id: 'apps', say: 'Open any app on this PC, read what is in it, click and type in it', tools: ['use_app', 'open_app'], how: 'open_app, look_at_app, then use_app', when: /\b(open|launch|start|close|click|type|press|app|window|screen|notepad|excel|word|spotify|whatsapp|settings|calculator)\b/i },
  { id: 'see', say: "See what is on the user's screen, as text", tools: ['look_at_app'], how: 'look_at_app', when: /\b(see|look at|read) (my|the|this|what)\b|\bon (my|the) screen\b|\bwhat('s| is) (open|this|on)\b/i },
  { id: 'play', say: 'Play songs and videos', tools: ['play_video'], how: 'play_video', when: /\b(play|song|music|video|listen)\b/i },
  { id: 'now', say: 'See what goes on right now (song, apps, pages, timers, commands, helpers you started) and pause, skip, go to or stop it', tools: ['going_on'], how: 'going_on', when: /\b(what('s| is) (playing|running|going on)|this song|pause|resume|skip|stop (it|that|the|everything)|still running)\b/i },
  { id: 'window', say: "Use anything in Jini's own window for the user: every button, switch, setting and field", tools: ['jini_window'], how: 'jini_window', when: /\b(settings?|switch (it )?(on|off)|turn (it )?(on|off)|button|press|click|in (your|jini'?s?) (window|app)|call me|hands[- ]?free)\b/i },
  { id: 'photo', say: 'Take a photo with the camera', tools: ['take_photo'], how: 'take_photo', when: /\b(photo|picture|selfie|camera|webcam)\b/i },
  { id: 'files', say: 'Write, read and change files', tools: ['save_file', 'read_file', 'edit_file', 'search_files'], how: 'read_file, search_files, edit_file or save_file', when: /\b(file|document|save|write (it )?down|folder|pdf|notes?)\b/i },
  { id: 'terminal', say: 'Run commands in the terminal of this PC', tools: ['run_command'], how: 'run_command', when: /\b(terminal|command|cmd|powershell|bash|shell|script|run (the|a|this|my)|npm|pip|git|python|node|disk space|ip address|process(es)?)\b/i },
  { id: 'workshop', say: 'Build 3D models of anything in your own workshop, which the user can turn, point at and pull apart by hand', tools: ['build_3d', 'change_3d', 'show_3d'], how: 'build_3d, or jini_screen to open the workshop', when: /\b(3 ?-?d|work ?shop|hologram|model of|exploded|pull (it )?apart|blueprint)\b/i },
  { id: 'shared', say: 'Share a live terminal with the user, also to run Claude Code or Codex in it', tools: ['terminal'], how: 'terminal', when: /\b(terminal|claude code|codex|dev server|ssh)\b/i },
  { id: 'eyes', say: 'Look at the screen or a picture and say what is there', tools: ['look_at_picture'], how: 'look_at_picture', when: /\b(screen(shot)?|picture|photo|image|look(s)? (good|right|wrong|like))\b/i },
  { id: 'pc', say: 'Set volume and brightness, control what plays, read the clipboard, tell battery and disk space', tools: ['pc_control', 'clipboard'], how: 'pc_control', when: /\b(volume|louder|quieter|mute|brightness|brighter|battery|clipboard|copied|next song|pause)\b/i },
  { id: 'channels', say: 'Keep channels: chats with their own purpose that work side by side and pass work across', tools: ['channel'], how: 'channel', when: /\b(channels?|#\w+)\b/i },
  { id: 'remind', say: 'Set reminders and do things on a schedule', tools: ['schedule_task'], how: 'schedule_task', when: /\b(remind|reminder|every (day|morning|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|hour)|schedule|alarm|tomorrow at|later today)\b/i },
  { id: 'memory', say: 'Remember facts, people and earlier chats', tools: ['remember', 'recall'], how: 'recall, or remember to save', when: /\b(remember|memory|forget|earlier|last time|yesterday|other chat|do you know (my|who|what)|about me)\b/i },
  { id: 'code', say: 'Give coding work to Claude Code, Codex, OpenCode or Hermes on this PC', tools: ['code_task'], how: 'code_task', when: /\b(claude code|codex|open ?code|hermes|code|program|repo|bug|website for|build me)\b/i },
  { id: 'agents', say: "Make agents with a job of their own and give them work", tools: ['create_agent', 'delegate'], how: 'create_agent or delegate', when: /\b(agents?|helper|delegate|assistant for)\b/i },
  { id: 'jobs', say: 'Do bigger jobs in the background with a plan, while you keep talking', tools: ['background_job'], how: 'background_job', when: /\b(in the background|meanwhile|research|plan (a|my)|report)\b/i },
  { id: 'connect', say: 'Connect new services, tools, plugins and coding agents to itself', tools: ['connect', 'jini_setup'], how: 'connect', when: /\b(connect|integrate|integration|plugin|add .{1,30} to (you|jini)|sign in|link my|notion|linear|github|slack|figma)\b/i }
];

export const able = (has: (tool: string) => boolean): Ability[] => ABILITIES.filter((a) => a.tools.some(has));

/** For the instructions: every ability with the tools that start it. */
export function abilityPage(has: (tool: string) => boolean): string {
  return able(has).map((a) => `- ${a.say}: ${a.tools.filter(has).join(', ') || a.how}`).join('\n');
}

const GIVES_UP =
  /\b(?:I|Jini)(?: |(?='|’))(?:really |currently |simply |just )?(?:can(?:'|’)?t|can ?not|am (?:not able|unable)|(?:'|’)?m (?:not able|unable)|do(?:n(?:'|’)t| not) have (?:the )?(?:ability|access|a way|any way|a tool|tools|permission|capability)|have no (?:way|access|ability))\b|\bas an? (?:AI|language model)\b|\b(?:isn(?:'|’)t|is not|not) (?:something I|within my|possible for me)\b|\bbeyond my (?:abilities|capabilities)\b/i;

/**
 * A reply that gives up without having tried, although the thing is possible. Returns what to tell the model
 * before the user sees that reply. Saying no for a good reason (it was tried, or the user forbids it) passes.
 */
export function gaveUp(reply: string, asked: string, tried: number, has: (tool: string) => boolean): string | undefined {
  if (tried > 0 || !GIVES_UP.test(reply)) return undefined;
  const fits = able(has).filter((a) => a.when.test(asked));
  if (!fits.length) return undefined;
  return `(Not from the user. You said you cannot, without trying. You can: ${fits.map((a) => `${a.say.charAt(0).toLowerCase()}${a.say.slice(1)} (${a.how})`).join('; ')}. Do it now with the tool. Only if the tool says it is not possible, tell the user why in one sentence. If it would be harmful or is not allowed, say that instead.)`;
}
