import { client } from "./api";
import { fits } from "./fits";
import { go, here } from "./nav";

/**
 * The window's side of using it by words (pilot.ts in the core). It finds a control by the name that is written on it, shows
 * for a moment which one it was, and presses it as a mouse would.
 */
export interface Asked {
  do: "look" | "press" | "set" | "switch" | "scroll" | "back";
  what?: string;
  value?: string;
  on?: boolean;
  screen?: string;
  user: boolean;
}
interface Answered {
  how: "did" | "none" | "guarded" | "several" | "off" | "failed";
  name?: string;
  state?: string;
  others?: string[];
  screen?: string;
  text?: string;
}

const CONTROLS = 'button, a[href], input, textarea, select, [role="button"], [role="switch"], [role="radio"], [role="tab"], [role="checkbox"], [role="menuitem"], [role="option"], [role="combobox"], [role="slider"], summary';
/** Questions for permission are answered as a question, never pressed from here. Passwords and keys are nobody's. The boxes to talk to Jini and the terminal have ways of their own. */
const NEVER = '.ask-card, input[type="password"], input[type="file"], input[type="hidden"], .dock, .shop-ask, .xterm, .peek, [aria-hidden="true"], [inert], [hidden]';
/** What decides how far a model may go. */
const GUARDED = "[data-guard]";
/** Where things are that are not on this screen, so that it does not have to walk through all of them. */
const WHERE: [RegExp, string, string?][] = [
  [/\b(snow|greeting|ring|panel|clock|message box|genie|picture|first screen|sidebar|behind|what comes up|how the pc)\b/i, "yours", "First screen"],
  [/\b(letters?|font|size|corners?|speed of movement|blur)\b/i, "yours", "Shape"],
  [/\b(gradient|accent|background \d|surprise|copy this style|lamp|aurora|dusk|ember|ocean|orchid|gold|mono|paper)\b/i, "yours", "Colours"],
  [/\b(dry wit|warm|only the facts|how long|manner|in your own words)\b/i, "yours", "Talking"],
  [/\b(start with windows|(let )?things move|animations?|ask me( more)?( often)?|hey (jini|genie)|pointer|use (my|your) apps|how far it may go|call you|stay while|always stay|when you close|check now|updates?)\b/i, "settings"],
  [/\b(phone|pair|qr)\b/i, "devices"],
  [/\b(engine|rule|search key|token)\b/i, "advanced"]
];
/** On these, one lets something in or takes it away: a phone, a plugin, a rule, a key. A model stays out of them. */
const THEIRS = new Set(["advanced", "devices", "integrations", "browser", "reach", "extensions", "agents", "terminal"]);
const WALK: [string, string?][] = [["settings"], ["yours", "First screen"], ["yours", "Shape"], ["yours", "Colours"], ["yours", "Talking"], ["advanced"], ["reach"], ["devices"]];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const seen = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden" && !e.closest(NEVER);
};

export function nameOf(e: Element): string {
  const by = e.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
  const label = (e as HTMLInputElement).labels?.[0];
  // A choice with an explanation under it is called by its first line.
  const own = e.querySelector("strong, b")?.textContent ?? [...e.childNodes].map((n) => (n instanceof Element && n.matches("small, p, time") ? "" : (n.textContent ?? ""))).join(" ");
  const words = label && [...label.childNodes].map((n) => (n instanceof Element && n.matches("input, output, small, p") ? "" : (n.textContent ?? ""))).join(" ");
  return (e.getAttribute("aria-label") || by || words || own.trim() || e.textContent || e.getAttribute("title") || e.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 100);
}
const kindOf = (e: Element): string => {
  const role = e.getAttribute("role");
  if (role === "combobox" || e instanceof HTMLSelectElement) return "list";
  if (role === "switch" || role === "checkbox" || (e instanceof HTMLInputElement && e.type === "checkbox")) return "switch";
  if (role === "radio" || role === "tab" || role === "option" || (e instanceof HTMLInputElement && e.type === "radio")) return "choice";
  if (e instanceof HTMLInputElement && e.type === "range") return "slider";
  if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) return "field";
  return e instanceof HTMLAnchorElement ? "link" : "button";
};
const isOn = (e: Element): boolean | undefined => {
  if (e instanceof HTMLInputElement && /^(checkbox|radio)$/.test(e.type)) return e.checked;
  const a = e.getAttribute("aria-checked") ?? e.getAttribute("aria-selected") ?? e.getAttribute("aria-pressed");
  return a === null ? undefined : a === "true";
};
const stateOf = (e: Element): string | undefined => {
  const on = isOn(e);
  const kind = kindOf(e);
  if (kind === "slider" || kind === "field") return (e as HTMLInputElement).value || "empty";
  if (kind === "list") return e.textContent?.trim() || undefined;
  return on === undefined ? undefined : kind === "choice" ? (on ? "chosen" : undefined) : on ? "on" : "off";
};
const off = (e: Element) => (e as HTMLButtonElement).disabled || e.getAttribute("aria-disabled") === "true";

/** What is open in front counts alone: behind it, nothing can be pressed. */
const room = (): Element => [...document.querySelectorAll('[role="alertdialog"], [role="dialog"], [role="listbox"], [role="menu"], dialog[open]')].filter((d) => d.getBoundingClientRect().height > 1).at(-1) ?? document.body;
export const controls = (from: Element = room()): Element[] => [...from.querySelectorAll(CONTROLS)].filter((e, _, all) => seen(e) && !all.some((o) => o !== e && o.contains(e) && !o.matches("label")));

function find(a: Asked): Element[] {
  const want = a.do === "switch" ? ["switch"] : a.do === "set" ? ["field", "slider", "list"] : undefined;
  const group = (e: Element) => e.closest('[role="radiogroup"], [role="tablist"], [role="group"]');
  const all = controls().filter((e) => !want || want.includes(kindOf(e)) || (a.do === "set" && kindOf(e) === "choice"));
  if (a.do === "set") {
    // "Set the speed to faster": the group is called speed, and one of its choices faster.
    const in_ = all.filter((e) => kindOf(e) === "choice" && fits(nameOf(e), a.value!) && fits(nameOf(group(e) ?? e), a.what!));
    if (in_.length) return best(in_, a.value!);
    return best(all.filter((e) => kindOf(e) !== "choice"), a.what!);
  }
  return best(all, a.what!);
}
function best(all: Element[], said: string): Element[] {
  const scored = all.map((e) => [e, fits(nameOf(e), said)] as const).filter(([, s]) => s);
  const top = Math.max(0, ...scored.map(([, s]) => s));
  return scored.filter(([, s]) => s === top).map(([e]) => e);
}

const guarded = (e: Element): boolean => !!e.closest(GUARDED) || (THEIRS.has(here()) && !e.closest(".side"));

/** A ring around it for a moment, so one sees what was pressed. */
function show(e: Element): void {
  e.scrollIntoView({ block: "center", behavior: "instant" });
  const r = e.getBoundingClientRect();
  const m = document.createElement("i");
  m.className = "pilot-mark";
  Object.assign(m.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
  document.body.append(m);
  window.setTimeout(() => m.remove(), 900);
}
function put(e: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  // The page listens to typing, not to the value itself.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e) as object, "value")!.set!.call(e, value);
  e.dispatchEvent(new Event("input", { bubbles: true }));
  e.dispatchEvent(new Event("change", { bubbles: true }));
}

async function use(e: Element, a: Asked): Promise<Answered> {
  const name = nameOf(e);
  if (!a.user && guarded(e)) return { how: "guarded", name };
  if (off(e)) return { how: "failed", name, state: "it is greyed out" };
  show(e);
  if (a.do === "switch") {
    if (isOn(e) !== a.on) (e as HTMLElement).click();
    for (let i = 0; i < 12 && isOn(e) !== a.on; i++) await wait(150);
    const now = isOn(e);
    return now === a.on ? { how: "did", name, state: now ? "on" : "off" } : { how: "failed", name, state: `it is still ${now ? "on" : "off"}` };
  }
  if (a.do === "set" && kindOf(e) !== "choice") {
    if (kindOf(e) === "list") {
      (e as HTMLElement).click();
      await wait(250);
      const o = best(controls(), a.value!)[0];
      if (!o) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return { how: "failed", name, state: `there is no "${a.value}" in it` };
      }
      (o as HTMLElement).click();
      await wait(150);
      return { how: "did", name, state: nameOf(o) };
    }
    const f = e as HTMLInputElement;
    if (f.type === "range") {
      const [lo, hi] = [Number(f.min || 0), Number(f.max || 100)];
      const n = parseFloat(a.value!);
      if (!Number.isFinite(n)) return { how: "failed", name, state: "it takes a number" };
      const v = /%/.test(a.value!) && hi <= 3 ? n / 100 : n;
      put(f, String(Math.min(hi, Math.max(lo, v))));
    } else {
      f.focus();
      put(f, a.value!);
    }
    await wait(120);
    // A field that belongs to a button is only written into. "Press Save" does the rest, unless that is all there is to do.
    const save = f.form && [...f.form.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].filter((b) => seen(b) && !b.disabled);
    if (save?.length === 1 && f.form!.querySelectorAll("input, textarea").length === 1) (show(save[0]!), save[0]!.click());
    return { how: "did", name, state: f.value };
  }
  (e as HTMLElement).focus?.();
  (e as HTMLElement).click();
  await wait(260);
  return { how: "did", name, state: e.isConnected ? stateOf(e) : undefined };
}

const title = () => (room() === document.body ? document.querySelector(".stage-in:not([hidden]) h1") : room().querySelector("h1, h2, h3"))?.textContent?.trim() ?? here();
/** What a model gets to read: the words on the screen, and what can be used on it. */
function tell(): string {
  const from = room();
  const list = controls(from).map((e) => `${kindOf(e)} "${nameOf(e)}"${stateOf(e) ? ` (${stateOf(e)!.slice(0, 60)})` : ""}${off(e) ? " greyed out" : ""}${guarded(e) ? " only the user" : ""}`);
  const stage = from === document.body ? (document.querySelector(".stage-in:not([hidden])") ?? from) : from;
  const text = ((stage as HTMLElement).innerText ?? "").replace(/\n{2,}/g, "\n").trim().slice(0, 1800);
  return `Screen: ${title()} (${here()}).\nOn it: ${text}\nCan be used: ${[...new Set(list)].slice(0, 70).join("; ")}`;
}

async function open(place: string, tab?: string): Promise<void> {
  if (here() !== place) {
    go(place);
    await wait(450);
  }
  if (tab) {
    const t = best(controls().filter((e) => kindOf(e) === "choice"), tab)[0];
    if (t && !isOn(t)) {
      (t as HTMLElement).click();
      await wait(420);
    }
  }
}

export async function answer(a: Asked): Promise<Answered> {
  if (a.do === "scroll") {
    const s = [...document.querySelectorAll<HTMLElement>(".stage-in:not([hidden]) *, .stage-in:not([hidden])")].filter((e) => e.scrollHeight > e.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((x, y) => y.clientHeight * y.clientWidth - x.clientHeight * x.clientWidth)[0];
    if (!s) return { how: "none" };
    const far = s.clientHeight * 0.8;
    s.scrollTo({ top: { up: s.scrollTop - far, down: s.scrollTop + far, top: 0, bottom: s.scrollHeight }[a.what!] ?? s.scrollTop + far, behavior: "smooth" });
    return { how: "did", name: "The page" };
  }
  if (a.do === "back") {
    const b = document.querySelector<HTMLElement>(".page-up");
    if (room() !== document.body) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    else if (b) b.click();
    else if (here() === "home") return { how: "none" };
    else go("home");
    return { how: "did", name: "Back" };
  }
  const start = here();
  if (a.screen) await open(a.screen);
  if (a.do === "look") return (await wait(200), { how: "did", screen: here(), text: tell() });
  const try_ = async (): Promise<Answered | undefined> => {
    const all = find(a);
    if (all.length === 1) return use(all[0]!, a);
    // The same name twice, once for each in a list, is a question back. Twice for one thing is not.
    const names = [...new Set(all.map((e) => nameOf(e)))];
    if (all.length > 1) return names.length > 1 ? { how: "several", others: names } : a.user && all.length > 2 ? { how: "several", others: all.map((e) => `${nameOf(e)} (${e.closest("li, tr, article")?.querySelector("strong, b, h3")?.textContent ?? "?"})`) } : use(all[0]!, a);
    return undefined;
  };
  let r = await try_();
  if (!r && room() === document.body) {
    const hint = WHERE.filter(([w]) => w.test(a.what!)).map(([, p, t]): [string, string?] => [p, t]);
    // For the user only where it surely is: "turn off the wifi" must not leaf through all the settings.
    for (const [p, t] of [...hint, ...(a.user ? [] : WALK)]) {
      await open(p, t);
      if ((r = await try_())) break;
    }
    if (!r) go(start);
  }
  if (!r) return { how: "none", text: a.user ? undefined : tell() };
  return a.user || r.how !== "did" ? r : { ...r, text: tell() };
}

let going: Promise<unknown> = Promise.resolve();
/** One after the other, so two commands never press through each other. */
export function listen(): () => void {
  return client.onEvent((e) => {
    if (e.type !== "ui.ask") return;
    const { id, ...a } = e as unknown as { id: string } & Asked;
    going = going.then(() => answer(a)).catch((): Answered => ({ how: "off" })).then((r) => client.call("ui.answer", { id, answer: r }).catch(() => undefined));
  });
}
