import { useEffect, useState } from "react";
import { statusLabel } from "./api";
import { isTauri, loadCoreToken, saveToken, storedToken, useExtensions, useStatus } from "./hooks";
import { client } from "./api";
import { Home } from "./screens/Home";
import { Agents } from "./screens/Agents";
import { Tasks } from "./screens/Tasks";
import { Visual } from "./screens/Visual";
import { Integrations } from "./screens/Integrations";
import { Extensions, ExtensionFrame } from "./screens/Extensions";
import { Activity } from "./screens/Activity";
import { Settings } from "./screens/Settings";

const NAV: { id: string; label: string; icon: string }[] = [
  { id: "home", label: "Home", icon: "◉" },
  { id: "agents", label: "Agents", icon: "⌬" },
  { id: "tasks", label: "Tasks", icon: "☰" },
  { id: "visual", label: "Visual", icon: "✦" },
  { id: "integrations", label: "Integrations", icon: "⇄" },
  { id: "extensions", label: "Extensions", icon: "▣" },
  { id: "activity", label: "Activity", icon: "∿" },
  { id: "settings", label: "Settings", icon: "⚙" }
];

export function App() {
  const [tab, setTab] = useState("home");
  const status = useStatus();
  const exts = useExtensions();

  useEffect(() => {
    let live = true;
    let cur = "";
    let timer: number | undefined;
    const tick = async () => {
      const t = await loadCoreToken();
      if (!live) return;
      if (t && t !== cur) {
        cur = t;
        saveToken(t);
        client.start(t);
      } else if (!t && !cur) {
        const s = storedToken();
        if (s) {
          cur = s;
          client.start(s);
        }
      }
      if (isTauri()) timer = window.setTimeout(() => void tick(), cur ? 3000 : 500);
    };
    void tick();
    return () => {
      live = false;
      if (timer) window.clearTimeout(timer);
      client.stop();
    };
  }, []);

  const ext = exts.find((e) => `ext:${e.id}` === tab);

  return (
    <div className="shell">
      <div className="scan" aria-hidden />
      <nav className="side">
        <div className="brand mono">JINI</div>
        {NAV.map((n) => (
          <button key={n.id} className={`nav ${tab === n.id ? "act" : ""}`} onClick={() => setTab(n.id)}>
            <span className="ico">{n.icon}</span>
            <span>{n.label}</span>
          </button>
        ))}
        {exts.length > 0 && <div className="sep mono small">EXTENSIONS</div>}
        {exts.map((e) => (
          <button key={e.id} className={`nav ${tab === `ext:${e.id}` ? "act" : ""}`} onClick={() => setTab(`ext:${e.id}`)}>
            <span className="ico">{e.icon}</span>
            <span>{e.title}</span>
          </button>
        ))}
        <div className={`conn mono small ${status}`}>
          <i /> {statusLabel[status]}
        </div>
      </nav>
      <main className="main">
        {tab === "home" && <Home />}
        {tab === "agents" && <Agents />}
        {tab === "tasks" && <Tasks />}
        {tab === "visual" && <Visual />}
        {tab === "integrations" && <Integrations />}
        {tab === "extensions" && <Extensions />}
        {tab === "activity" && <Activity />}
        {tab === "settings" && <Settings />}
        {ext && <ExtensionFrame key={ext.id} m={ext} />}
      </main>
    </div>
  );
}
