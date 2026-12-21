import { useEffect, useState, type FormEvent } from "react";
import { client, statusLabel, type ProviderKind, type ProviderKindInfo } from "../api";
import { loadCoreToken, saveToken, storedToken, useStatus } from "../hooks";
import { Panel } from "../components/ui";
import { setPrefs, usePrefs } from "../prefs";
import { useVoice, voice } from "../voice";
import { useCoreEvent } from "../hooks";
import "./settings.css";

export function connect(token: string) {
  client.start(token);
}

const KINDS: { value: ProviderKind; label: string }[] = [
  { value: "openai-compatible", label: "OpenAI style" },
  { value: "anthropic", label: "Anthropic" }
];

const EMPTY: ProviderKindInfo = { configured: false, baseUrl: "", model: "", apiKeyMasked: "" };

const NO_KINDS: Record<ProviderKind, ProviderKindInfo> = { "openai-compatible": EMPTY, anthropic: EMPTY };

type SaveState = "idle" | "saving" | "saved" | "error";

function pick(k: ProviderKind, from: Record<ProviderKind, ProviderKindInfo>) {
  return { kind: k, baseUrl: from[k].baseUrl, model: from[k].model };
}

export function Settings() {
  const s = useStatus();
  const prefs = usePrefs();
  const vs = useVoice();
  const on = s === "connected";
  const [token, setToken] = useState(storedToken());
  const [connMsg, setConnMsg] = useState("");
  const [kinds, setKinds] = useState<Record<ProviderKind, ProviderKindInfo>>(NO_KINDS);
  const [kind, setKind] = useState<ProviderKind>("openai-compatible");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [modelsErr, setModelsErr] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveMsg, setSaveMsg] = useState("");

  useEffect(() => {
    if (!on) return;
    let live = true;
    client
      .providerKinds()
      .then((r) => {
        if (!live) return;
        setKinds(r.kinds);
        const p = pick(r.active ?? "openai-compatible", r.kinds);
        setKind(p.kind);
        setBaseUrl(p.baseUrl);
        setModel(p.model);
      })
      .catch((e: Error) => {
        if (live) setSaveMsg(`Could not load provider: ${e.message}`);
      });
    return () => {
      live = false;
    };
  }, [on]);

  useEffect(() => {
    if (saveState !== "saved") return;
    const t = window.setTimeout(() => setSaveState("idle"), 2500);
    return () => window.clearTimeout(t);
  }, [saveState]);

  const touch = () => {
    if (saveState !== "saving") setSaveState("idle");
  };

  const switchKind = (k: ProviderKind) => {
    const p = pick(k, kinds);
    setKind(p.kind);
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    setApiKey("");
    setModels([]);
    setModelsErr("");
    setSaveState("idle");
    setSaveMsg("");
  };

  const connectSaved = async () => {
    setConnMsg("");
    try {
      const t = await loadCoreToken();
      if (!t) {
        setConnMsg("Could not find the local core. Start Jini, then try again.");
        return;
      }
      setToken(t);
      saveToken(t);
      connect(t);
    } catch (e) {
      setConnMsg(`Connect failed: ${(e as Error).message}`);
    }
  };

  const connectWithToken = () => {
    const t = token.trim();
    if (!t) return;
    setConnMsg("");
    saveToken(t);
    connect(t);
  };

  const loadModels = async () => {
    setLoadingModels(true);
    setModelsErr("");
    try {
      const list = await client.providerModels({ kind, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() });
      setModels(list);
      if (list.length === 0) setModelsErr("No models found. Type a model name.");
    } catch (x) {
      setModels([]);
      setModelsErr((x as Error).message);
    } finally {
      setLoadingModels(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaveState("saving");
    setSaveMsg("");
    try {
      await client.providerSet({ kind, baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim() });
      setApiKey("");
      setSaveState("saved");
      const r = await client.providerKinds();
      setKinds(r.kinds);
    } catch (x) {
      setSaveState("error");
      setSaveMsg((x as Error).message);
    }
  };

  const info = kinds[kind];
  const modelOptions = model && !models.includes(model) ? [model, ...models] : models;

  return (
    <div className="stack">
      <Panel title="Connection" right={<span className={`set-pill ${on ? "ok" : "off"}`}>{statusLabel[s]}</span>}>
        <div className="set-body">
          {on ? (
            <div className="set-row">
              <div className="set-txt">
                <strong className="set-h">Connected to local core</strong>
                <span className="set-sub">Jini is linked on this computer.</span>
              </div>
              <button type="button" className="btn danger" onClick={() => client.stop()}>Disconnect</button>
            </div>
          ) : (
            <div className="set-row">
              <div className="set-txt">
                <strong className="set-h">Not connected</strong>
                <span className="set-sub">Connect to the local core to change settings.</span>
              </div>
              <button type="button" className="btn primary" onClick={connectSaved}>Connect</button>
            </div>
          )}
          {connMsg && <div className="set-err" role="alert">{connMsg}</div>}
          <details className="set-adv">
            <summary>Advanced</summary>
            <div className="row set-adv-row">
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Pairing token" autoComplete="off" aria-label="Pairing token" />
              <button type="button" className="btn" onClick={connectWithToken} disabled={!token.trim()}>Connect with token</button>
            </div>
          </details>
        </div>
      </Panel>
      <ScreenControl />
      <VoiceEngineSettings />
      <Panel title="Voice">
        <div className="form">
          <label className="tgl-row">
            <input type="checkbox" checked={prefs.wake} onChange={(e) => setPrefs({ wake: e.target.checked })} disabled={!vs.sttSupported} />
            <span>
              <span className="mono small">WAKE WORD "Jini"</span>
              <span className="dim small blk">Keeps the microphone listening for the wake word. Speech is recognised on this PC; audio never leaves it.</span>
            </span>
          </label>
          {!vs.sttSupported && (
            <div className="small dim">
              {vs.core.state === "missing" ? (
                <>
                  Jini's voice runs on this PC and needs a one-time download.{" "}
                  <button type="button" className="btn" onClick={() => void voice.prepare()}>Download voice</button>
                </>
              ) : vs.core.state === "downloading" ? (
                `Downloading the ${vs.core.item}: ${Math.round(vs.core.progress * 100)}%`
              ) : vs.core.state === "error" ? (
                <span className="amber">Voice error: {vs.core.error}</span>
              ) : (
                "Loading voice models…"
              )}
            </div>
          )}
          {vs.error && <div className="mono small amber">{vs.error}</div>}
          <label className="tgl-row">
            <input type="checkbox" checked={prefs.voiceReply} onChange={(e) => setPrefs({ voiceReply: e.target.checked })} disabled={!vs.ttsSupported} />
            <span>
              <span className="mono small">Spoken replies</span>
              <span className="dim small blk">Short spoken summaries. Full text stays on screen.</span>
            </span>
          </label>
          <label>
            <span className="dim mono small">Form of address</span>
            <input value={prefs.address} onChange={(e) => setPrefs({ address: e.target.value.slice(0, 24) })} onBlur={() => !prefs.address.trim() && setPrefs({ address: "sir" })} placeholder="sir" maxLength={24} aria-label="Form of address" />
          </label>
        </div>
      </Panel>
      <Panel title="LLM Provider">
        <form className="set-body set-form" onSubmit={save}>
          <div className="seg" role="radiogroup" aria-label="Provider type">
            {KINDS.map((k) => (
              <button
                key={k.value}
                type="button"
                role="radio"
                aria-checked={kind === k.value}
                className={`seg-btn${kind === k.value ? " on" : ""}`}
                onClick={() => switchKind(k.value)}
                disabled={!on}
              >
                {k.label}
              </button>
            ))}
          </div>

          <div className="set-field">
            <label htmlFor="pv-url" className="set-lbl">Base URL</label>
            <input id="pv-url" value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); touch(); }} disabled={!on} placeholder="https://api.example.com/v1" autoComplete="off" spellCheck={false} />
          </div>

          <div className="set-field">
            <label htmlFor="pv-key" className="set-lbl">API Key</label>
            <div className="key-wrap">
              <input id="pv-key" type={showKey ? "text" : "password"} value={apiKey} onChange={(e) => { setApiKey(e.target.value); touch(); }} disabled={!on} autoComplete="off" spellCheck={false} placeholder={info.configured ? "Saved. Type to replace" : "Paste your API key"} />
              <button type="button" className="btn key-toggle" onClick={() => setShowKey((v) => !v)} aria-pressed={showKey} disabled={!on}>{showKey ? "Hide" : "Show"}</button>
            </div>
            {info.configured && <span className="set-sub mono">Saved key: {info.apiKeyMasked}</span>}
          </div>

          <div className="set-field">
            <div className="set-lbl-row">
              <label htmlFor="pv-model" className="set-lbl">Model</label>
              <button type="button" className="btn icon-btn" onClick={loadModels} disabled={!on || loadingModels} aria-label="Refresh model list" title="Refresh model list">
                <span aria-hidden="true" className={loadingModels ? "spin" : undefined}>&#x21bb;</span>
              </button>
            </div>
            {modelOptions.length > 0 ? (
              <select id="pv-model" value={model} onChange={(e) => { setModel(e.target.value); touch(); }} disabled={!on}>
                {!model && <option value="">Choose a model</option>}
                {modelOptions.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input id="pv-model" value={model} onChange={(e) => { setModel(e.target.value); touch(); }} disabled={!on} placeholder="Model name" autoComplete="off" spellCheck={false} />
            )}
            {modelsErr && <span className="set-err" role="alert">{modelsErr}</span>}
          </div>

          <div className="set-actions">
            <button type="submit" className={`btn primary save-btn${saveState === "saved" ? " saved" : ""}`} disabled={!on || saveState === "saving"}>
              {saveState === "saving" ? "Saving..." : saveState === "saved" ? "Saved" : "Save provider"}
            </button>
            {!on && <span className="set-sub">Connect to the local core to edit.</span>}
          </div>
        </form>
        {saveMsg && <div className="set-err" role="alert">{saveMsg}</div>}
      </Panel>
    </div>
  );
}

type FreefallState = { state: string; reason?: string; error?: string; enabled?: boolean };

function ScreenControl() {
  const status = useStatus();
  const [ff, setFf] = useState<FreefallState>({ state: "stopped", enabled: true });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (status === "connected") void client.call<FreefallState>("freefall.status").then(setFf, () => undefined);
  }, [status]);
  useCoreEvent((e) => {
    if (e.type === "freefall.status") setFf((f) => ({ ...f, ...(e.status as FreefallState) }));
  });
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      const s = await client.call<FreefallState>("freefall.set", { enabled }, 60000);
      setFf({ ...s, enabled });
    } finally {
      setBusy(false);
    }
  };
  const label: Record<string, string> = { ready: "Ready", starting: "Starting…", stopped: "Off", unavailable: "Unavailable", error: "Error" };
  return (
    <Panel title="Screen control">
      <div className="form">
        <label className="tgl-row">
          <input type="checkbox" checked={ff.enabled !== false} disabled={busy || status !== "connected"} onChange={(e) => void toggle(e.target.checked)} />
          <span>
            Let Jini see and use your apps
            <span className="dim small blk">Powered by Freefall (MIT). It starts in dry-run, so it only plans until you allow it to act, and every action that changes something asks you first. Press Esc twice to stop it at any time.</span>
          </span>
        </label>
        <div>
          <span className={`status status-${ff.state === "ready" ? "active" : ff.state === "error" ? "failed" : "blocked"}`}>{label[ff.state] ?? ff.state}</span>
          {(ff.reason || ff.error) && <span className="small dim"> {ff.reason ?? ff.error}</span>}
        </div>
      </div>
    </Panel>
  );
}

type VoiceCfg = { stt: "local" | "cloud"; tts: "local" | "cloud"; cloud?: { baseUrl: string; apiKey: string; sttModel: string; ttsModel: string; ttsVoice: string } };

function VoiceEngineSettings() {
  const status = useStatus();
  const [cfg, setCfg] = useState<VoiceCfg>({ stt: "local", tts: "local" });
  const [cloud, setCloud] = useState({ baseUrl: "https://api.openai.com/v1", apiKey: "", sttModel: "whisper-1", ttsModel: "tts-1", ttsVoice: "alloy" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (status !== "connected") return;
    void client.call<VoiceCfg>("voice.config.get").then((c) => {
      setCfg(c);
      if (c.cloud) setCloud(c.cloud);
    }, () => undefined);
  }, [status]);
  const usesCloud = cfg.stt === "cloud" || cfg.tts === "cloud";
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      await client.call("voice.config.set", { ...cfg, cloud: usesCloud ? cloud : undefined }, 60000);
      setMsg("Saved.");
    } catch (x) {
      setMsg((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const seg = (k: "stt" | "tts", label: string) => (
    <div>
      <span className="dim small blk">{label}</span>
      <div className="seg">
        {(["local", "cloud"] as const).map((v) => (
          <button key={v} type="button" className={`seg-btn ${cfg[k] === v ? "on" : ""}`} onClick={() => setCfg({ ...cfg, [k]: v })}>
            {v === "local" ? "On this PC" : "Cloud API"}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <Panel title="Voice engine">
      <form className="form" onSubmit={save}>
        {seg("stt", "Hearing you (speech to text)")}
        {seg("tts", "Jini's voice (text to speech)")}
        {usesCloud && (
          <>
            <span className="dim small">Any OpenAI-compatible speech API works, such as OpenAI or Groq. Audio is sent to this provider.</span>
            <label>
              <span className="dim small blk">Base URL</span>
              <input value={cloud.baseUrl} onChange={(e) => setCloud({ ...cloud, baseUrl: e.target.value })} />
            </label>
            <label>
              <span className="dim small blk">API key</span>
              <input type="password" value={cloud.apiKey} onChange={(e) => setCloud({ ...cloud, apiKey: e.target.value })} placeholder="Paste your API key" />
            </label>
            {cfg.stt === "cloud" && (
              <label>
                <span className="dim small blk">Speech-to-text model</span>
                <input value={cloud.sttModel} onChange={(e) => setCloud({ ...cloud, sttModel: e.target.value })} />
              </label>
            )}
            {cfg.tts === "cloud" && (
              <div className="row">
                <label>
                  <span className="dim small blk">Voice model</span>
                  <input value={cloud.ttsModel} onChange={(e) => setCloud({ ...cloud, ttsModel: e.target.value })} />
                </label>
                <label>
                  <span className="dim small blk">Voice</span>
                  <input value={cloud.ttsVoice} onChange={(e) => setCloud({ ...cloud, ttsVoice: e.target.value })} />
                </label>
              </div>
            )}
          </>
        )}
        <div>
          <button className="btn primary" disabled={busy || status !== "connected"}>
            {busy ? "Saving…" : "Save voice engine"}
          </button>
          {msg && <span className="small dim"> {msg}</span>}
        </div>
      </form>
    </Panel>
  );
}
