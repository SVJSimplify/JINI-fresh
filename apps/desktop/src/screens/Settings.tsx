import { useEffect, useState } from "react";
import { client, statusLabel, type ProviderKind } from "../api";
import { isTauri, loadCoreToken, saveToken, storedToken, useStatus } from "../hooks";
import { Panel } from "../components/ui";

export function connect(token: string) {
  client.start(token);
}

export function Settings() {
  const s = useStatus();
  const [token, setToken] = useState(storedToken());
  const [kind, setKind] = useState<ProviderKind>("openai-compatible");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [masked, setMasked] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (s !== "connected") return;
    let live = true;
    client
      .providerGet()
      .then((p) => {
        if (!live) return;
        setKind(p.kind);
        setBaseUrl(p.baseUrl);
        setModel(p.model);
        setMasked(p.apiKeyMasked);
      })
      .catch((e: Error) => live && setMsg(`provider.get: ${e.message}`));
    return () => {
      live = false;
    };
  }, [s]);

  const link = () => {
    saveToken(token.trim());
    connect(token.trim());
  };

  const auto = async () => {
    const t = await loadCoreToken();
    if (t) {
      setToken(t);
      saveToken(t);
      connect(t);
    } else setMsg("No token from local core.");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    try {
      await client.providerSet({ kind, baseUrl: baseUrl.trim(), apiKey, model: model.trim() });
      setApiKey("");
      const p = await client.providerGet();
      setMasked(p.apiKeyMasked);
      setMsg("Provider saved.");
    } catch (x) {
      setMsg(`provider.set: ${(x as Error).message}`);
    }
  };

  const on = s === "connected";

  return (
    <div className="stack">
      <Panel title="CORE LINK" right={<span className={`mono ${on ? "accent" : "amber"}`}>{statusLabel[s]}</span>}>
        <div className="row">
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Pairing token" autoComplete="off" aria-label="Pairing token" />
          <button className="btn primary" onClick={link} disabled={!token.trim()}>CONNECT</button>
          {isTauri() && <button className="btn" onClick={auto}>USE LOCAL CORE</button>}
          <button className="btn" onClick={() => client.stop()} disabled={s === "disconnected"}>DISCONNECT</button>
        </div>
      </Panel>
      <Panel title="LLM PROVIDER">
        <form className="form" onSubmit={save}>
          <label>
            <span className="dim mono small">KIND</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as ProviderKind)} disabled={!on}>
              <option value="openai-compatible">openai-compatible</option>
              <option value="anthropic">anthropic</option>
            </select>
          </label>
          <label>
            <span className="dim mono small">BASE URL</span>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} disabled={!on} placeholder="https://api.example.com/v1" />
          </label>
          <label>
            <span className="dim mono small">API KEY {masked && <em className="mono">({masked})</em>}</span>
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} disabled={!on} autoComplete="off" placeholder={masked ? "Leave blank to keep current" : "API key"} />
          </label>
          <label>
            <span className="dim mono small">MODEL</span>
            <input value={model} onChange={(e) => setModel(e.target.value)} disabled={!on} placeholder="model id" />
          </label>
          <div className="row">
            <button className="btn primary" disabled={!on}>SAVE PROVIDER</button>
            {!on && <span className="dim mono small">// connect to core to edit</span>}
          </div>
        </form>
        {msg && <div className="mono small amber">{msg}</div>}
      </Panel>
    </div>
  );
}
