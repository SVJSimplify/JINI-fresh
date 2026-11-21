import { statusLabel, client } from "../api";
import { useStatus } from "../hooks";
import { Empty, Panel } from "../components/ui";

export function Integrations() {
  const s = useStatus();
  return (
    <div className="stack">
      <Panel title="CORE LINK">
        <div className="kv">
          <span className="dim">ENDPOINT</span><span className="mono">{client.url}</span>
          <span className="dim">STATE</span><span className={`mono ${s === "connected" ? "accent" : "amber"}`}>{statusLabel[s]}</span>
        </div>
      </Panel>
      <Panel title="INTEGRATIONS">
        <Empty text="// NO INTEGRATIONS REPORTED BY CORE. Install extensions to add tabs." />
      </Panel>
    </div>
  );
}
