import { useSyncExternalStore } from "react";
import { client, type PushEvent } from "./api";
import { plain } from "./hooks";

/**
 * The window's half of Jini's voice: the microphone, the speaker, and what is going on, for the screens that
 * show it. The core recognises and speaks, on this PC or with a service the person connected.
 */
export type VoiceState = "off" | "waking" | "listening" | "hearing" | "thinking" | "speaking";
export type VoiceMode = "dictate" | "talk";
export interface VoiceSetup {
  state: "missing" | "getting" | "ready" | "failed";
  progress?: number;
  what?: string;
  error?: string;
  megabytes: number;
  loaded: boolean;
  style?: { sid: number; speed: number };
  /** On this PC, or with a service on the internet. */
  where?: "here" | "cloud";
  service?: string;
  cloud?: Cloud;
  /** Listening for its name. */
  wake?: { on: boolean; state: "missing" | "getting" | "ready" | "failed"; error?: string };
}
/** A service of the person's own: its address and what it calls its models. */
export interface OwnService {
  url: string;
  hears: string;
  speaks: string;
  voice: string;
}
export type Lang = "auto" | "en" | "hi" | "te";
export interface Cloud {
  now?: string;
  services: { id: string; name: string; about: string; keyUrl: string; key: string; langs: Lang[] }[];
  voice?: string;
  lang: Lang;
  custom?: OwnService;
}
interface Voice {
  state: VoiceState;
  mode: VoiceMode;
  /** What has been understood of the sentence being spoken. */
  heard: string;
  /** What Jini is saying. */
  saying: string;
  muted: boolean;
  error: string;
  setup: VoiceSetup | null;
  /** The setup is open, because someone wants to speak. */
  asking: VoiceMode | "aloud" | "";
  /** The microphone is open, and only the name counts. */
  waiting: boolean;
}

let v: Voice = { state: "off", mode: "dictate", heard: "", saying: "", muted: false, error: "", setup: null, asking: "", waiting: false };
const watchers = new Set<() => void>();
const set = (p: Partial<Voice>) => {
  v = { ...v, ...p };
  watchers.forEach((f) => f());
};
export const useVoice = () => useSyncExternalStore((f) => (watchers.add(f), () => watchers.delete(f)), () => v);
export const voice = () => v;
export const askSetup = (asking: Voice["asking"]) => set({ asking });
export const clearError = () => set({ error: "" });

/** Loudness changes many times a second. Drawings read it themselves instead of drawing the page again. */
export const loud = { in: 0, out: 0 };

/** Called with every finished sentence while dictating. */
let onWords: ((text: string) => void) | undefined;
/** Goes up with every start and stop, so a start that was overtaken knows it. */
let run = 0;

// ------------------------------------------------------------------ microphone

let mic: { ctx: AudioContext; stream: MediaStream; node: AudioWorkletNode } | undefined;

/** Goes up whenever the microphone is opened or closed, so one that was slow to open knows it is too late. */
let turn = 0;

/** `waiting`: only for its name. The noise filter needs a moment after silence and would swallow just that first word. */
async function openMic(waiting = false): Promise<void> {
  if (v.waiting) void client.call("voice.wait", { on: false }).catch(() => undefined);
  closeMic();
  const mine = turn;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This window cannot use a microphone.");
  // Echo cancelling keeps Jini from hearing itself, the automatic gain helps with soft speech.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: !waiting, autoGainControl: !waiting } });
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    await ctx.audioWorklet.addModule("/mic.js");
    if (mine !== turn) throw new Error("overtaken");
    const node = new AudioWorkletNode(ctx, "mic", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      if (!v.muted) client.sendSound(e.data);
    };
    ctx.createMediaStreamSource(stream).connect(node);
    // Without an output some systems never run the node. It is silent.
    node.connect(ctx.destination);
    // Pulled out, or taken away in the settings of Windows.
    stream.getAudioTracks()[0]?.addEventListener("ended", () => {
      noMic = true;
      set({ error: "The microphone was unplugged or switched off." });
      if (v.state === "off") closeMic();
      else stop();
    });
    mic = { ctx, stream, node };
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
    throw e;
  }
}
function closeMic(): void {
  turn++;
  mic?.stream.getTracks().forEach((t) => t.stop());
  void mic?.ctx.close();
  mic = undefined;
  loud.in = 0;
  if (v.waiting) set({ waiting: false });
}


const micTrouble = (e: unknown): string => {
  const n = (e as DOMException)?.name;
  if (n === "NotAllowedError") return "Windows did not allow the microphone. Turn it on in Settings, Privacy, Microphone, then try again.";
  if (n === "NotFoundError") return "I found no microphone on this PC.";
  if (n === "NotReadableError") return "Another program is using the microphone.";
  return plain(e);
};

// ------------------------------------------------------------------ speaker

let out: { ctx: AudioContext; gain: GainNode; meter: AnalyserNode } | undefined;
let until = 0;
let sources: AudioBufferSourceNode[] = [];
let quietAt: number | undefined;
/** Sentences by their number, so the caption follows the sound. */
const words = new Map<number, string>();

function speaker() {
  if (!out) {
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    const meter = ctx.createAnalyser();
    meter.fftSize = 512;
    gain.connect(meter).connect(ctx.destination);
    out = { ctx, gain, meter };
    const buf = new Float32Array(meter.fftSize);
    const look = () => {
      if (sources.length) {
        meter.getFloatTimeDomainData(buf);
        let s = 0;
        for (const x of buf) s += x * x;
        loud.out = Math.min(1, Math.sqrt(s / buf.length) * 5);
      } else loud.out = 0;
      requestAnimationFrame(look);
    };
    look();
  }
  void out.ctx.resume();
  return out;
}

function play(data: ArrayBuffer): void {
  const head = new DataView(data);
  const id = head.getUint32(0, true);
  const rate = head.getUint32(4, true);
  const pcm = new Int16Array(data.slice(8));
  if (!pcm.length) return;
  const { ctx, gain } = speaker();
  const buf = ctx.createBuffer(1, pcm.length, rate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 32768;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(gain);
  const at = Math.max(ctx.currentTime + 0.03, until);
  const first = !sources.length;
  src.start(at);
  until = at + buf.duration;
  sources.push(src);
  window.setTimeout(() => sources.includes(src) && set({ saying: words.get(id) ?? v.saying }), (at - ctx.currentTime) * 1000);
  if (first) {
    window.clearTimeout(quietAt);
    void client.call("voice.playing", { on: true }).catch(() => undefined);
  }
  src.onended = () => {
    sources = sources.filter((s) => s !== src);
    // One sentence can come in many pieces, so its words stay until all is quiet.
    if (!sources.length) quietAt = window.setTimeout(quiet, 120);
  };
}
function quiet(): void {
  if (sources.length) return;
  if (words.size > 60) words.clear();
  set({ saying: "" });
  void client.call("voice.playing", { on: false }).catch(() => undefined);
}
/** Fades out in a blink instead of cutting off with a click. */
function silence(): void {
  if (!out || !sources.length) return;
  const { ctx, gain } = out;
  const now = sources;
  sources = [];
  gain.gain.cancelScheduledValues(ctx.currentTime);
  gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
  window.setTimeout(() => {
    now.forEach((s) => {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* it has ended by itself */
      }
    });
    until = 0;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setValueAtTime(1, ctx.currentTime);
  }, 90);
  words.clear();
  quiet();
}

// ------------------------------------------------------------------ what the core says

client.onSound(play);
client.onEvent((e: PushEvent) => {
  if (e.type === "voice.state" && e.state === "off" && v.state !== "waking") {
    closeMic();
    silence();
    onWords = undefined;
  }
  if (e.type === "voice.woke") {
    // The core has begun to listen already. This is the window catching up.
    if (e.ready) {
      run++;
      // From here on somebody talks, so soft speech is helped again where the system can do that on the fly.
      void mic?.stream.getAudioTracks()[0]?.applyConstraints({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }).catch(() => undefined);
      set({ mode: "talk", state: "listening", heard: "", saying: "", error: "", muted: false, waiting: false });
      chime();
    } else {
      closeMic();
      set({ asking: "talk" });
    }
    return;
  }
  if (e.type === "voice.state") set({ state: e.state as VoiceState, ...(e.state === "listening" || e.state === "off" ? { heard: "" } : {}) });
  else if (e.type === "voice.heard") {
    set({ heard: String(e.text ?? "") });
    if (e.final && e.text && v.mode === "dictate") onWords?.(String(e.text));
  } else if (e.type === "voice.level") loud.in = Number(e.v) || 0;
  else if (e.type === "voice.saying") words.set(Number(e.id), String(e.text));
  else if (e.type === "voice.hush") silence();
  else if (e.type === "voice.duck" && out) out.gain.gain.setTargetAtTime(e.on ? 0.25 : 1, out.ctx.currentTime, 0.05);
  else if (e.type === "voice.status") {
    set({ setup: { ...v.setup, ...(e.status as VoiceSetup) } });
    waitSoon();
  }
  else if (e.type === "voice.error") set({ error: String(e.message) });
  if (e.type === "voice.state" && e.state === "off") waitSoon();
});
client.onStatus((s) => {
  if (s === "connected") void look();
  else if (v.state !== "off" || v.waiting) {
    closeMic();
    silence();
    set({ state: "off" });
  }
});

export async function look(): Promise<VoiceSetup> {
  const setup = await client.call<VoiceSetup>("voice.status");
  set({ setup });
  waitSoon();
  return setup;
}

// ------------------------------------------------------------------ "Hey Jini"

/** No microphone, or not allowed. Asked again when something is plugged in. */
let noMic = false;
let soon: number | undefined;
let arming = false;
/** The bar over other windows has no ears of its own. */
const bar = typeof window !== "undefined" && window.location.hash === "#live";
function waitSoon(): void {
  window.clearTimeout(soon);
  soon = window.setTimeout(() => void waitForName(), 700);
}
/** Opens the microphone and hands it to the part of the core that knows only one word: Jini's name. */
async function waitForName(): Promise<void> {
  const on = v.setup?.wake?.on && v.setup.wake.state === "ready";
  if (!on && v.waiting) {
    void client.call("voice.wait", { on: false }).catch(() => undefined);
    closeMic();
  }
  if (!on || bar || noMic || arming || v.waiting || v.state !== "off") return;
  arming = true;
  const mine = ++run;
  try {
    speaker();
    await openMic(true);
    if (mine !== run) return;
    const yes = await client.call<boolean>("voice.wait", { on: true });
    if (mine !== run) return;
    if (yes) set({ waiting: true, muted: false });
    else closeMic();
  } catch (e) {
    if (mine !== run) return;
    noMic = true;
    closeMic();
    set({ error: micTrouble(e) });
  } finally {
    arming = false;
  }
}
if (typeof navigator !== "undefined") navigator.mediaDevices?.addEventListener?.("devicechange", () => ((noMic = false), waitSoon()));

export const setWake = async (on: boolean) => {
  noMic = false;
  await client.call("voice.wake", { on }, 11 * 60000);
  await look();
};

/** Two soft notes: it has heard its name. */
function chime(): void {
  const { ctx, gain } = speaker();
  [659.3, 987.8].forEach((f, i) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const at = ctx.currentTime + i * 0.085;
    o.frequency.value = f;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.09, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.42);
    o.connect(g).connect(gain);
    o.start(at);
    o.stop(at + 0.45);
  });
}
export const install = () => client.call("voice.install").then(look);
export const connectCloud = (service: string, key: string, custom?: OwnService) => client.call("voice.connect", { service, key, ...(custom ? { custom } : {}) }, 60000).then(look);
export const useHere = () => client.call("voice.here").then(look);
export const forgetKey = (service: string) => client.call("voice.forgetKey", { service }).then(look);
export const choose = (p: { voice?: string; lang?: Lang }) => client.call("voice.choose", p).then(look);
export const cancelInstall = () => client.call("voice.cancel").then(look);
export const setStyle = async (style: { sid?: number; speed?: number }) => {
  await client.call("voice.style", style);
  await look();
};

/** Starts to listen. False when the voice still has to be set up: that opens then. */
export async function start(mode: VoiceMode, sessionId?: string, words?: (text: string) => void): Promise<boolean> {
  if ((v.setup ?? (await look())).state !== "ready") {
    set({ asking: mode });
    void look();
    return false;
  }
  onWords = words;
  const mine = ++run;
  set({ mode, state: "waking", heard: "", saying: "", error: "", muted: false });
  try {
    speaker();
    await openMic();
    if (mine !== run) {
      closeMic();
      return false;
    }
    await client.call("voice.start", { mode, ...(sessionId ? { sessionId } : {}) }, 100000);
    if (v.state === "waking") set({ state: "listening" });
    return true;
  } catch (e) {
    // Stopped, or started anew, while it was still starting.
    if (mine !== run) return false;
    closeMic();
    void client.call("voice.stop").catch(() => undefined);
    set({ state: "off", error: micTrouble(e) });
    waitSoon();
    return false;
  }
}
export function stop(): void {
  run++;
  closeMic();
  silence();
  onWords = undefined;
  if (v.state !== "off") {
    set({ state: "off", heard: "", saying: "" });
    void client.call("voice.stop").catch(() => undefined);
  }
  waitSoon();
}
/** Takes what has been said so far as finished. */
export const commit = () => client.call("voice.commit").catch(() => undefined);
/** The end of a sentence is found by listening on, so what was said before muting is sent now. */
export const mute = (on: boolean) => {
  set({ muted: on });
  if (on && v.state === "hearing") void commit();
};
export const interrupt = () => void client.call("voice.hush").catch(() => undefined);

let warmed = 0;
/** Called when a hand moves towards the button, so the voice is awake when it gets there. */
export function warm(): void {
  if (v.setup?.state !== "ready" || Date.now() - warmed < 60000) return;
  warmed = Date.now();
  void client.call("voice.warm", undefined, 100000).catch(() => undefined);
}

let reading = 0;
/** Reads something aloud. Asking again stops it. */
export async function aloud(text: string): Promise<void> {
  if ((v.setup ?? (await look())).state !== "ready") return set({ asking: "aloud" });
  const mine = ++reading;
  interrupt();
  speaker();
  await client.call("voice.say", { text }, 100000).catch((e: unknown) => mine === reading && set({ error: plain(e) }));
}
