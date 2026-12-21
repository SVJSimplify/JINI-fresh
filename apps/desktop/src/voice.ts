import { useSyncExternalStore } from "react";
import { client, type VoiceCoreStatus } from "./api";

/**
 * Voice I/O. Audio is captured here and sent to the core, which runs on-device
 * models (Silero VAD, Parakeet, Kokoro via sherpa-onnx). Replies come back as
 * PCM chunks and are played sentence by sentence. Talking over Jini stops it.
 */

export type VoiceMode = "off" | "wake" | "command" | "convo";

export interface VoiceState {
  mode: VoiceMode;
  heard: string;
  speaking: boolean;
  micLive: boolean;
  error: string;
  sttSupported: boolean;
  ttsSupported: boolean;
  core: VoiceCoreStatus;
}

const WAKE = /\b(jini|jeani|jeanie|jeannie|genie|gini|jinni)\b[\s,.:;!?-]*/i;
const RATE = 16000;
const CLIENT = `desk-${Math.random().toString(36).slice(2, 10)}`;

function toB64(i16: Int16Array): string {
  const u8 = new Uint8Array(i16.buffer, i16.byteOffset, i16.byteLength);
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromB64(b64: string): Float32Array {
  const bin = atob(b64);
  const out = new Float32Array(bin.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
    out[i] = (v >= 0x8000 ? v - 0x10000 : v) / 32768;
  }
  return out;
}

/** Spoken version of a reply. Text chat keeps it short; voice mode reads most of it out. */
export function briefReply(text: string, address: string, long = false): string {
  const cap = long ? 600 : 170;
  const enough = long ? 500 : 90;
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
    if (out && (out + " " + p).length > cap) break;
    out = out ? `${out} ${p}` : p;
    if (out.length >= enough) break;
  }
  if (out.length > cap + 30) out = `${out.slice(0, cap + 27).trimEnd()}...`;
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
    sttSupported: false,
    ttsSupported: false,
    core: { state: "loading" }
  };
  private subs = new Set<() => void>();
  private handler: ((t: string) => void) | null = null;
  private address = "sir";
  private wakeOn = false;
  private convoOn = false;
  private busy = false;
  private muteUntil = 0;
  private stream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private proc: ScriptProcessorNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private outCtx: AudioContext | null = null;
  private outAnalyser: AnalyserNode | null = null;
  private sendChain: Promise<unknown> = Promise.resolve();
  private utt = "";
  private playAt = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private onDone: (() => void) | null = null;
  readonly bins = new Uint8Array(64);

  constructor() {
    client.onEvent((e) => {
      if (e.type === "voice.status") this.setCore(e.status as VoiceCoreStatus);
      else if (e.type === "voice.speechStart" && e.client === CLIENT && this.st.speaking) this.cancelSpeech();
      else if (e.type === "voice.transcript" && e.client === CLIENT) this.heard(String(e.text ?? ""));
      else if (e.type === "voice.audio" && e.id === this.utt) this.play(e as unknown as { pcm: string; sampleRate: number; last: boolean });
    });
    client.onStatus((s) => {
      if (s === "connected") void client.voiceStatus().then((c) => this.setCore(c), () => undefined);
    });
  }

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

  private setCore(core: VoiceCoreStatus) {
    const ready = core.state === "ready";
    const mic = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
    this.set({ core, sttSupported: ready && mic, ttsSupported: ready, error: core.state === "error" ? core.error : this.st.error });
    if (ready && this.convoOn && this.st.mode !== "convo") {
      this.set({ mode: "convo" });
      void this.openMic();
    } else if (ready && this.wakeOn && !this.stream) void this.openMic();
  }

  /**
   * Hands-free conversation: the mic stays open, each finished sentence is sent to Jini,
   * and the reply is spoken. Half duplex: the mic is ignored while Jini talks or thinks
   * (and for a moment after), so Jini never hears itself. Tap the orb to cut a reply short.
   */
  startConversation() {
    this.convoOn = true;
    if (!this.st.sttSupported) return;
    this.set({ mode: "convo", error: "" });
    void this.openMic();
  }

  stopConversation() {
    this.convoOn = false;
    if (this.st.mode === "convo") {
      void client.voiceFlush(CLIENT).catch(() => undefined);
      this.set({ mode: this.wakeOn ? "wake" : "off" });
      if (!this.wakeOn) this.closeMic();
    }
  }

  /** While Jini is working on a reply, what the mic hears is not sent. */
  setBusy(b: boolean) {
    this.busy = b;
    if (!b) this.muteUntil = Math.max(this.muteUntil, performance.now() + 150);
  }

  /** Download and load the on-device voice models (one time). */
  prepare() {
    return client.voicePrepare().then((c) => this.setCore(c));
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
    if (on && this.st.sttSupported) {
      this.set({ mode: "wake" });
      void this.openMic();
    } else if (!on && this.st.mode === "wake") this.stopListening();
  }

  listenOnce() {
    if (!this.st.sttSupported) return;
    if (this.st.speaking) this.cancelSpeech();
    this.set({ mode: "command", heard: "", error: "" });
    void this.openMic();
  }

  stopListening() {
    void client.voiceFlush(CLIENT).catch(() => undefined);
    const back = this.convoOn ? "convo" : this.wakeOn ? "wake" : "off";
    this.set({ mode: back });
    if (back === "off") this.closeMic();
  }

  private heard(text: string) {
    if (!text) return;
    if (this.st.mode === "convo") {
      if (this.busy || this.st.speaking) return;
      this.set({ heard: text });
      this.handler?.(text);
      return;
    }
    if (this.st.mode === "command") {
      const back = this.convoOn ? "convo" : this.wakeOn ? "wake" : "off";
      this.set({ heard: text, mode: back });
      if (back === "off") this.closeMic();
      this.handler?.(text);
      return;
    }
    if (this.st.mode === "wake" && WAKE.test(text)) {
      const rest = text.replace(WAKE, "").trim();
      if (rest) {
        this.set({ heard: rest });
        this.handler?.(rest);
      } else this.set({ mode: "command", heard: "" });
    }
  }

  private async openMic() {
    if (this.stream) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      this.micCtx = new AudioContext({ sampleRate: RATE });
      const src = this.micCtx.createMediaStreamSource(this.stream);
      this.micAnalyser = this.micCtx.createAnalyser();
      this.micAnalyser.fftSize = 128;
      this.proc = this.micCtx.createScriptProcessor(4096, 1, 1);
      this.proc.onaudioprocess = (ev) => {
        if (this.st.mode === "off") return;
        if (this.st.mode === "convo" && (this.busy || this.st.speaking || performance.now() < this.muteUntil)) return;
        const f = ev.inputBuffer.getChannelData(0);
        const i16 = new Int16Array(f.length);
        for (let i = 0; i < f.length; i++) i16[i] = Math.max(-32768, Math.min(32767, Math.round(f[i]! * 32767)));
        const pcm = toB64(i16);
        this.sendChain = this.sendChain.then(() => client.voiceAudio(CLIENT, pcm)).catch((e: Error) => this.set({ error: e.message }));
      };
      src.connect(this.micAnalyser);
      src.connect(this.proc);
      this.proc.connect(this.micCtx.destination);
      this.set({ micLive: true, error: "" });
    } catch (e) {
      this.closeMic();
      this.set({ mode: "off", error: (e as Error).name === "NotAllowedError" ? "Microphone access was blocked" : (e as Error).message });
    }
  }

  private closeMic() {
    this.proc?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.micCtx?.close();
    this.stream = null;
    this.micCtx = null;
    this.proc = null;
    this.micAnalyser = null;
    this.set({ micLive: false });
  }

  /** Loudness 0..1 of whatever is active (Jini's voice, else the mic), for the orb. */
  sample(): number {
    const a = this.st.speaking ? this.outAnalyser : this.micAnalyser;
    if (!a) {
      this.bins.fill(0);
      return 0;
    }
    a.getByteFrequencyData(this.bins);
    let s = 0;
    for (let i = 0; i < this.bins.length; i++) s += this.bins[i]!;
    return s / (this.bins.length * 255);
  }

  speak(text: string, done?: () => void) {
    this.cancelSpeech();
    if (!text.trim()) return done?.();
    this.onDone = done ?? null;
    if (!this.st.ttsSupported) {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(text);
        u.onend = () => this.finish();
        this.set({ speaking: true });
        window.speechSynthesis.speak(u);
      } else done?.();
      return;
    }
    this.set({ speaking: true });
    client.voiceSpeak(text).then(
      (id) => (this.utt = id),
      (e: Error) => {
        this.set({ error: e.message });
        this.finish();
      }
    );
  }

  private play(c: { pcm: string; sampleRate: number; last: boolean }) {
    if (!this.outCtx) {
      this.outCtx = new AudioContext();
      this.outAnalyser = this.outCtx.createAnalyser();
      this.outAnalyser.fftSize = 128;
      this.outAnalyser.connect(this.outCtx.destination);
    }
    const ctx = this.outCtx;
    const data = fromB64(c.pcm);
    const buf = ctx.createBuffer(1, data.length, c.sampleRate);
    buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    const node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(this.outAnalyser!);
    this.playAt = Math.max(this.playAt, ctx.currentTime + 0.02);
    node.start(this.playAt);
    this.playAt += buf.duration;
    this.sources.add(node);
    node.onended = () => {
      this.sources.delete(node);
      if (c.last && this.sources.size === 0) this.finish();
    };
  }

  private finish() {
    this.utt = "";
    // A short pause after Jini stops talking, so the tail of its own voice is not heard as you.
    this.muteUntil = performance.now() + 350;
    this.set({ speaking: false });
    const d = this.onDone;
    this.onDone = null;
    d?.();
  }

  cancelSpeech() {
    if (!this.st.speaking) return;
    void client.voiceStop().catch(() => undefined);
    this.sources.forEach((s) => {
      s.onended = null;
      s.stop();
    });
    this.sources.clear();
    this.playAt = 0;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    this.finish();
  }
}

export const voice = new Voice();

export function useVoice(): VoiceState {
  return useSyncExternalStore(voice.subscribe, voice.get, voice.get);
}
