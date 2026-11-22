import { useSyncExternalStore } from "react";

interface RecResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [i: number]: { readonly transcript: string };
}

interface RecEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<RecResult>;
}

interface Rec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecCtor = new () => Rec;

function recCtor(): RecCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceMode = "off" | "wake" | "command";

export interface VoiceState {
  mode: VoiceMode;
  heard: string;
  speaking: boolean;
  micLive: boolean;
  error: string;
  sttSupported: boolean;
  ttsSupported: boolean;
}

const WAKE = /\b(jini|jeani|jeanie|jeannie|genie|gini|jinni)\b[\s,.:;!?-]*/i;

export function briefReply(text: string, address: string): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/[*_#>~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return `Done, ${address}.`;
  const parts = clean.split(/(?<=[.!?])\s+/);
  let out = "";
  for (const p of parts) {
    if (out && (out + " " + p).length > 170) break;
    out = out ? `${out} ${p}` : p;
    if (out.length >= 90) break;
  }
  if (out.length > 200) out = `${out.slice(0, 197).trimEnd()}...`;
  const cut = out.length < clean.length;
  return cut ? `${out} The rest is on screen, ${address}.` : out;
}

class Voice {
  private st: VoiceState = {
    mode: "off",
    heard: "",
    speaking: false,
    micLive: false,
    error: "",
    sttSupported: recCtor() !== null,
    ttsSupported: typeof window !== "undefined" && "speechSynthesis" in window
  };
  private subs = new Set<() => void>();
  private rec: Rec | null = null;
  private wakeOn = false;
  private manual = false;
  private blocked = false;
  private paused = false;
  private restart: number | null = null;
  private cmdTimer: number | null = null;
  private handler: ((t: string) => void) | null = null;
  private address = "sir";
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private micWant = false;
  private utt = 0;

  get = () => this.st;

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };

  private set(p: Partial<VoiceState>) {
    this.st = { ...this.st, ...p };
    this.subs.forEach((f) => f());
  }

  setHandler(fn: ((t: string) => void) | null) {
    this.handler = fn;
  }

  setAddress(a: string) {
    this.address = a;
  }

  setWake(on: boolean) {
    if (on === this.wakeOn) return;
    this.wakeOn = on;
    if (on) this.blocked = false;
    this.sync();
  }

  listenOnce() {
    if (!this.st.sttSupported) return;
    this.blocked = false;
    this.manual = true;
    this.set({ mode: "command", heard: "", error: "" });
    this.sync();
  }

  stopListening() {
    this.manual = false;
    this.clearCmd();
    this.set({ mode: this.wakeOn ? "wake" : "off", heard: "" });
    this.sync();
  }

  readonly bins = new Uint8Array(64);

  sample(): number {
    const a = this.analyser;
    if (!a) {
      this.bins.fill(0);
      return 0;
    }
    a.getByteFrequencyData(this.bins);
    let s = 0;
    for (let i = 0; i < this.bins.length; i++) s += this.bins[i];
    return s / (this.bins.length * 255);
  }

  private clearCmd() {
    if (this.cmdTimer !== null) window.clearTimeout(this.cmdTimer);
    this.cmdTimer = null;
  }

  private armCmd() {
    this.clearCmd();
    this.cmdTimer = window.setTimeout(() => {
      this.cmdTimer = null;
      if (this.st.mode === "command" && !this.manual) this.set({ mode: this.wakeOn ? "wake" : "off", heard: "" });
    }, 12000);
  }

  private sync() {
    const want = this.wakeOn || this.manual;
    if (want) void this.mic(true);
    else void this.mic(false);
    if (!want) {
      this.killRec();
      this.set({ mode: "off", heard: "" });
      return;
    }
    if (this.st.mode === "off") this.set({ mode: "wake" });
    this.ensureRec();
  }

  private async mic(on: boolean) {
    this.micWant = on;
    if (!on) {
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      void this.ctx?.close().catch(() => {});
      this.ctx = null;
      this.analyser = null;
      this.set({ micLive: false });
      return;
    }
    if (this.stream || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!this.micWant) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      const ctx = new C();
      const an = ctx.createAnalyser();
      an.fftSize = 128;
      an.smoothingTimeConstant = 0.7;
      ctx.createMediaStreamSource(s).connect(an);
      this.stream = s;
      this.ctx = ctx;
      this.analyser = an;
      this.set({ micLive: true });
    } catch {
      this.set({ micLive: false, error: "MICROPHONE UNAVAILABLE" });
    }
  }

  private killRec() {
    if (this.restart !== null) window.clearTimeout(this.restart);
    this.restart = null;
    const r = this.rec;
    this.rec = null;
    if (r) {
      r.onend = null;
      r.onerror = null;
      r.onresult = null;
      try {
        r.abort();
      } catch {}
    }
  }

  private ensureRec() {
    if (this.rec || this.paused || this.blocked) return;
    if (!(this.wakeOn || this.manual)) return;
    const C = recCtor();
    if (!C) return;
    const r = new C();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = this.wakeOn;
    r.onresult = (e) => this.onResult(e);
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        this.blocked = true;
        this.manual = false;
        this.set({ error: "MICROPHONE ACCESS DENIED", mode: "off" });
      } else if (e.error === "network") {
        this.set({ error: "SPEECH SERVICE UNREACHABLE" });
      }
    };
    r.onend = () => {
      this.rec = null;
      if (this.manual && !this.wakeOn) {
        this.manual = false;
        this.set({ mode: "off", heard: "" });
        this.sync();
        return;
      }
      if (this.wakeOn && !this.blocked && !this.paused) {
        this.restart = window.setTimeout(() => {
          this.restart = null;
          this.ensureRec();
        }, 400);
      }
    };
    this.rec = r;
    try {
      r.start();
    } catch {
      this.rec = null;
    }
  }

  private onResult(e: RecEvent) {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      const text = (res[0]?.transcript ?? "").trim();
      if (!text) continue;
      if (this.st.mode === "command") {
        this.set({ heard: text });
        if (res.isFinal) this.dispatch(text);
        continue;
      }
      if (!res.isFinal) continue;
      const m = WAKE.exec(text);
      if (!m) continue;
      const rest = text.slice(m.index + m[0].length).trim();
      if (rest.length > 1) this.dispatch(rest);
      else this.enterCommand();
    }
  }

  private enterCommand() {
    this.set({ mode: "command", heard: "", error: "" });
    this.speak(`Yes, ${this.address}?`, () => this.armCmd());
  }

  private dispatch(t: string) {
    this.clearCmd();
    this.manual = false;
    this.set({ mode: this.wakeOn ? "wake" : "off", heard: "" });
    if (!this.wakeOn) this.sync();
    this.handler?.(t);
  }

  speak(text: string, done?: () => void) {
    if (!this.st.ttsSupported || !text.trim()) {
      done?.();
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    this.paused = true;
    this.killRec();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || "en-US";
    u.rate = 1.03;
    u.pitch = 0.92;
    const id = ++this.utt;
    let ended = false;
    const fin = () => {
      if (ended || id !== this.utt) return;
      ended = true;
      this.paused = false;
      this.set({ speaking: false });
      this.ensureRec();
      done?.();
    };
    u.onstart = () => this.set({ speaking: true });
    u.onend = fin;
    u.onerror = fin;
    synth.speak(u);
  }

  cancelSpeech() {
    if (this.st.ttsSupported) window.speechSynthesis.cancel();
  }
}

export const voice = new Voice();

export function useVoice(): VoiceState {
  return useSyncExternalStore(voice.subscribe, voice.get);
}
