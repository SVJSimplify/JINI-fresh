/**
 * What deserves a place in memory. Small models write down requests ("wants to open it in their browser") as if
 * they were facts about a person, whatever the prompt says. So the rule is kept here, in code, for every way in.
 */
import type { Fact, MemoryGraph } from './memory.js';

/** Kept, kept for today only, or not at all. */
export type Worth = 'keep' | 'today' | 'no';

const isUser = (s: string) => /^(the )?(user|me|i|myself)$/i.test(s.trim());

/** Wishes. Some are a goal in life, most are something to do right now. */
const WISH = /^(?:(?:is|was|currently|now|really|also) )*(?:wants?|wanted|would like|would love|needs?|needed|wishes|requires?)\b/i;
/** Goals sound the same as requests, but nobody finishes them in a minute. */
const GOAL = /\b(learn|become|build|launch|start|found|write|publish|finish|graduate|study|move|save|lose|quit|stop|earn|travel|visit|retire)\b/i;
/** Things on a screen. Wishing for one of them is a request. */
const ON_SCREEN = /\b(apps?|browsers?|tabs?|windows?|web ?pages?|pages?|web ?sites?|sites?|links?|urls?|repos?|repository|repositories|github|youtube|google|videos?|shorts?|reels?|songs?|playlists?|plug-?ins?|extensions?|files?|folders?|downloads?|screens?|screenshots?|terminal|command prompt|chrome|edge|firefox|spotify|whatsapp|chatgpt|claude|codex|search|results?|deals|settings|jini)\b/i;
/** Looking something up is over once it is found. */
const LOOKUP = /\b(find|search|look(?: up| for| at| into)?|compare|know|show|shown|see (?:the|a) (?:list|price|results?)|check|open|opened|play|played|return|go back|installed?|download(?:ed)?|sent|send)\b/i;
/** Unless it is something people look for over months. */
const LIFE = /\b(job|jobs|internship|house|home|flat|apartment|room|roommate|flatmate|school|college|university|doctor|therapist|partner|wife|husband|investors?|co-?founder|bakery|shop|store|restaurant|caf[eé]|business|company|clinic|instrument|guitar|piano|violin|drums|football|cricket|badminton|chess|tennis|basketball)\b/i;
/** What somebody did with the assistant a moment ago. */
const PASSING = /^(?:(?:is|was|has|currently|now|just) )*(?:ask(?:s|ed|ing)?|request(?:s|ed|ing)?|said|says|told|mention(?:s|ed|ing)?|opened|opening|searched|searching|click(?:s|ed|ing)|tried|trying|tries|look(?:s|ing|ed) (?:for|at|up|into)|watching|listening|browsing|testing|viewing|chatting|talking|typing)\b/i;
/** Points at something said before. Alone in memory it means nothing. */
const POINTS = /^(?:it|this|that|these|those|them|there|here|one|something|anything|everything)\b|\b(?:it|this|that|these|those|them|there|here)$|\b(?:for|into|to|with|from|by|on) (?:me|them|it|him|her|you)$/i;
/** "Previous short" is only clear while it is on the screen. "The first Friday" is fine in any other fact. */
const RELATIVE = /^(?:the )?(?:previous|current|same|next|last|other|another|above|below)(?: \S+){0,2}$/i;
/** Limits for one purchase. They matter today, not next month. */
const LIMIT = /^(?:has )?(?:an? )?(?:max(?:imum)? )?(?:budget|price|price range|price limit)(?: is| of)?$/i;

export function worth(subject: string, predicate: string, object: string): Worth {
  const [s, p, o] = [subject.trim(), predicate.trim(), object.trim()];
  if (/^(?:jini|(?:the |my )?(?:ai )?(?:assistant|chat|conversation|request|task))$/i.test(s)) return 'no';
  if (POINTS.test(o)) return 'no';
  if (LIMIT.test(p)) return 'today';
  const all = `${p} ${o}`;
  if (PASSING.test(p)) return LIFE.test(o) ? 'keep' : 'no';
  if (!WISH.test(p)) return 'keep';
  // How Jini should be is a lasting wish: "wants Jini to answer in Hindi".
  if (/\b(jini|assistant|you) (?:to )?(?:always|never|speak|answer|reply|call|be|talk|use|keep|stop|ask|remember)\b/i.test(all)) return 'keep';
  if (LIFE.test(o)) return 'keep';
  const rest = all.replace(WISH, '');
  if (RELATIVE.test(o)) return 'no';
  if (LOOKUP.test(rest)) return 'no';
  if (ON_SCREEN.test(rest) && !GOAL.test(rest)) return 'no';
  return 'keep';
}

// ------------------------------------------------------------ one word for one thing

/** Models find a new word each time. With one word, a new home replaces the old one. */
const SAME: [RegExp, string][] = [
  [/^(?:is |has )?(?:now |currently )?(?:moved to|relocated to|resid(?:es|ing) in|living in|lives at|based in|home is|home city|home town|city|location|residence)$/i, 'lives in'],
  [/^(?:is )?(?:now |currently )?(?:works for|working (?:at|for)|employed (?:at|by)|employer|workplace|has a job at)$/i, 'works at'],
  [/^(?:occupation|profession|job title|job|job is|is employed as|working as|is working as)$/i, 'works as'],
  [/^(?:birth ?date|date of birth|birthday is|was born on|born on|born)$/i, 'birthday'],
  [/^(?:is called|is named|called|named|name is|goes by)$/i, 'name'],
  [/^(?:allergy|has allergy|has an allergy to|allergic to|allergies)$/i, 'is allergic to']
];
/** Only for a person's own facts: a dog that "is called Biscuit" is written differently. */
export const oneWord = (predicate: string): string => SAME.find(([re]) => re.test(predicate.trim()))?.[1] ?? predicate;

const FOND = /^(?:really |also )?(?:likes?|loves?|enjoys?|is fond of|is a fan of)$/i;
const bare = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/^(?:the|a|an|my|their|his|her) /, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Two ways of writing one fact. */
export function twins(a: Pick<Fact, 'subject' | 'predicate' | 'object'>, b: Pick<Fact, 'subject' | 'predicate' | 'object'>): boolean {
  const who = isUser(a.subject) ? isUser(b.subject) : bare(a.subject) === bare(b.subject);
  if (!who || bare(a.object) !== bare(b.object)) return false;
  const [p, q] = [oneWord(a.predicate).toLowerCase(), oneWord(b.predicate).toLowerCase()];
  return p === q || (FOND.test(p) && FOND.test(q));
}

/** Goes over what is already saved: requests go, and of two that say the same the stronger one stays. */
export function sift(memory: MemoryGraph): number {
  let n = 0;
  const kept: Fact[] = [];
  const rank = (f: Fact) => (f.layer === 'core' ? 1000 : 0) + f.strength;
  for (const f of memory.list().sort((a, b) => rank(b) - rank(a))) {
    // A correction was checked with the person when it was made.
    const junk = f.via !== 'correction' && f.layer !== 'working' && worth(f.subject, f.predicate, f.object) !== 'keep';
    if (junk || kept.some((k) => twins(k, f))) {
      memory.forgetOne(f.id);
      n++;
    } else kept.push(f);
  }
  return n;
}

// ------------------------------------------------------------------- for people

export type Group = 'you' | 'people' | 'work' | 'likes' | 'plans' | 'more';

const KIN = /\b(sister|brother|siblings?|mother|father|mom|mum|dad|parents?|wife|husband|partner|girlfriend|boyfriend|son|daughter|friend|boss|manager|colleague|cousin|uncle|aunt|grand\w+|roommate|flatmate|landlord|doctor|dentist|teacher|married|spouse|child|children|dog|cat|pet)\b/i;
const TASTE = /\b(likes?|loves?|enjoys?|dislikes?|hates?|prefers?|preference|favou?rite|avoids?|fan of|fond of|interested in|hobby|hobbies)\b/i;
const AHEAD = /\b(wants?|plans?|planning|goal|saving|hopes?|aims?|deadline|exam|appointment|trip|due|going to|training for|preparing|wedding|entering|hackathon)\b/i;
const WORK = /\b(works?|working|job|stud(?:y|ies|ying|ied)|project|building|builds|develop\w*|founder|founded|company|startup|skill|learning|launch\w*|created|made|maintains?|repo|uses|runs|programs?|codes?)\b/i;

/** Which card a fact belongs on. `people` holds the names known to be somebody. */
export function groupOf(f: Pick<Fact, 'subject' | 'predicate' | 'object'>, people: Set<string>): Group {
  if (!isUser(f.subject)) return people.has(f.subject.toLowerCase()) ? 'people' : 'more';
  if (KIN.test(f.predicate) || people.has(f.object.toLowerCase())) return 'people';
  if (TASTE.test(f.predicate)) return 'likes';
  if (AHEAD.test(f.predicate)) return 'plans';
  if (WORK.test(f.predicate)) return 'work';
  return 'you';
}

/** First words that make a predicate a doing word. Anything else is a thing somebody has: "sister", "favourite food". */
const DOES = /^(is|was|has|had|does|did|goes|went|lives|works|likes|loves|enjoys|dislikes|hates|prefers|avoids|speaks|plays|uses|owns|wants|needs|knows|studies|studied|drives|takes|bought|visited|watched|read|reads|met|paid|worked|rents|cooks|meets|moved|comes|builds|runs|plans|hopes|aims|keeps|makes|made|started|founded|collects|supports|follows|teaches|manages|leads|sleeps|wakes|eats|drinks|sees|gets|grew|trains|writes|sings|travels|believes|thinks|feels|celebrates|practises|practices|pays|earns|also|really|never|always|usually|often)\b/i;
const YOURS: Record<string, string> = { is: 'are', was: 'were', has: 'have', does: 'do', goes: 'go', studies: 'study' };

function yours(p: string): string {
  const [w = '', ...rest] = p.split(' ');
  const low = w.toLowerCase();
  if (/^(also|really|never|always|usually|often)$/.test(low) && rest.length) return `${low} ${yours(rest.join(' '))}`;
  const v = YOURS[low] ?? (/[^su]s$/.test(low) && DOES.test(low) ? (/(?:ch|sh|x|z)es$/.test(low) ? low.slice(0, -2) : low.slice(0, -1)) : low);
  return [v, ...rest].join(' ');
}

/** A fact the way a person would say it, and the part of it that can be changed. */
export function sentence(f: Pick<Fact, 'subject' | 'predicate' | 'object'>): { lead: string; value: string } {
  const p = f.predicate.replace(/_+/g, ' ').trim();
  const you = isUser(f.subject);
  const value = you ? f.object.replace(/\btheir\b/gi, 'your') : f.object;
  if (DOES.test(p)) return { lead: `${you ? 'You' : f.subject} ${you ? yours(p) : p}`, value };
  // "building", "saving for": going on right now.
  if (/^\w+ing\b/i.test(p) && !/^(birthday|wedding|training|meeting|building name|clothing|morning|evening|sibling|darling|spring|king)\b/i.test(p)) return { lead: `${you ? 'You are' : `${f.subject} is`} ${p}`, value };
  const own = you ? 'Your' : `${f.subject}'${/s$/i.test(f.subject) ? '' : 's'}`;
  return { lead: /\b(is|are|was)( called| named)?$/i.test(p) ? `${own} ${p}` : `${own} ${p} is`, value };
}
