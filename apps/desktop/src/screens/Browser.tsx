import { useState } from "react";
import { client } from "../api";
import { useCoreEvent, useRpc, useStatus } from "../hooks";
import { Empty, Offline, Panel } from "../components/ui";

function Bridge({ token, port }: { token: string; port?: number }) {
  const [show, setShow] = useState(false);
  const [note, setNote] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setNote("Copied");
    } catch {
      setNote("COPY BLOCKED. SELECT AND COPY MANUALLY.");
    }
  };
  return (
    <div className="stack tight">
      <div className="row">
        <code className="tok mono" aria-label="Bridge token">
          {show ? token : "•".repeat(Math.min(32, token.length))}
        </code>
        <button className="btn" onClick={() => setShow(!show)} aria-pressed={show}>
          {show ? "Hide" : "Reveal"}
        </button>
        <button className="btn" onClick={() => void copy()}>
          Copy
        </button>
      </div>
      {port !== undefined && <div className="mono small dim">BRIDGE PORT {port}</div>}
      {note && (
        <div className="mono small amber" role="status">
          {note}
        </div>
      )}
    </div>
  );
}

export function BrowserScreen() {
  const s = useStatus();
  const r = useRpc(() => client.browserStatus());
  useCoreEvent((e) => {
    if (e.type === "browser.status") r.reload();
  });
  const d = r.data;

  return (
    <div className="stack">
      <Panel
        title="Browser bridge"
        right={
          <button className="btn" onClick={r.reload} disabled={s !== "connected"}>
            Refresh
          </button>
        }
      >
        {s !== "connected" ? (
          <Offline />
        ) : r.err ? (
          <Empty tone="red" text="Request failed" hint={r.err} />
        ) : !d ? (
          <Empty text="Loading…" />
        ) : (
          <div className="kv">
            <span className="dim mono small">Extension</span>
            <span className={`mono ${d.connected ? "cy" : "amber"}`}>{d.connected ? "Connected" : "NOT CONNECTED"}</span>
            <span className="dim mono small">Open tabs</span>
            <span className="mono">{d.tabs.length}</span>
          </div>
        )}
      </Panel>

      <Panel title="Tabs">
        {s !== "connected" ? (
          <Offline />
        ) : !d ? (
          <Empty text={r.err ? "Tabs unavailable" : "Loading…"} />
        ) : !d.connected ? (
          <Empty text="Bridge not connected" hint="Load the extension below and paste the bridge token. Tabs appear here once it connects." />
        ) : d.tabs.length === 0 ? (
          <Empty text="NO TABS REPORTED" />
        ) : (
          <div className="tblw">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>URL</th>
                </tr>
              </thead>
              <tbody>
                {d.tabs.map((t) => (
                  <tr key={String(t.id)}>
                    <td>{t.title || "(untitled)"}</td>
                    <td className="mono small brk">{t.url}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Bridge token">
        {s !== "connected" ? (
          <Offline />
        ) : d?.bridgeToken ? (
          <Bridge token={d.bridgeToken} port={d.bridgePort} />
        ) : (
          <Empty text="Token not reported" hint="The core did not include a bridge token in its status. Read it from the core configuration." />
        )}
      </Panel>

      <Panel title="Load the extension">
        <ol className="steps">
          <li>Open your Chromium browser and go to <code className="mono">chrome://extensions</code>.</li>
          <li>Switch on <b>Developer mode</b>.</li>
          <li>Choose <b>Load unpacked</b> and select the Jini browser bridge extension folder{d?.extensionDir ? <>: <code className="mono">{d.extensionDir}</code></> : " from your Jini install"}.</li>
          <li>Open the extension popup and paste the bridge token shown above.</li>
          <li>Return here. The extension status turns CONNECTED and your tabs are listed.</li>
        </ol>
        <p className="dim small">Actions that drive pages are routed through the permission broker and need your approval.</p>
      </Panel>
    </div>
  );
}
