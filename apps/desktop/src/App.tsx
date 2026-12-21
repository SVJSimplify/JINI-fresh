import { useEffect, useState } from "react";
import { motion } from "motion/react";
import lampUrl from "./assets/brand/jini-mark-dark.svg";
import { client } from "./api";
import { isTauri, loadCoreToken, saveToken, storedToken, useExtensions, usePermissionQueue } from "./hooks";
import { usePrefs } from "./prefs";
import { voice } from "./voice";
import { Icon } from "./components/Icon";
import { Strip } from "./components/Strip";
import { Approval } from "./components/Approval";
import { UpdateBar } from "./components/UpdateBar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { toggleFullscreen } from "./fullscreen";
import { Home } from "./screens/Home";
import { Agents } from "./screens/Agents";
import { Tasks } from "./screens/Tasks";
import { Visual } from "./screens/Visual";
import { Integrations } from "./screens/Integrations";
import { Extensions, ExtensionFrame } from "./screens/Extensions";
import { BrowserScreen } from "./screens/Browser";
import { DesktopScreen } from "./screens/Desktop";
import { Devices } from "./screens/Devices";
import { Activity } from "./screens/Activity";
import { Settings } from "./screens/Settings";

interface NavItem {
  id: string;
  label: string;
}

const HEAD: NavItem[] = [
  { id: "home", label: "Home" },
  { id: "agents", label: "Agents" },
  { id: "tasks", label: "Tasks" },
  { id: "visual", label: "Visual" },
  { id: "integrations", label: "Integrations" },
  { id: "extensions", label: "Extensions" }
];

const TAIL: NavItem[] = [
  { id: "browser", label: "Browser" },
  { id: "desktop", label: "Desktop" },
  { id: "devices", label: "Devices" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" }
];

export function App() {
  const [tab, setTab] = useState("home");
  const exts = useExtensions();
  const prefs = usePrefs();
  const { queue, drop } = usePermissionQueue();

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    voice.setAddress(prefs.address);
  }, [prefs.address]);

  useEffect(() => {
    voice.setWake(prefs.wake);
    return () => voice.setWake(false);
  }, [prefs.wake]);

  const ext = exts.find((e) => `ext:${e.id}` === tab);

  const item = (n: NavItem, icon: string) => (
    <button key={n.id} className={`nav ${tab === n.id ? "act" : ""}`} onClick={() => setTab(n.id)} aria-current={tab === n.id ? "page" : undefined}>
      {tab === n.id && <motion.span layoutId="nav-pill" className="nav-pill" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
      <Icon id={icon} />
      <span>{n.label}</span>
    </button>
  );

  return (
    <div className="shell">
      <div className="scan" aria-hidden />
      <nav className="side" aria-label="Primary">
        <div className="brand" aria-hidden>
          <img src={lampUrl} alt="" />
          Jini
        </div>
        {HEAD.map((n) => item(n, n.id))}
        {exts.map((e) => (
          <button key={e.id} className={`nav ${tab === `ext:${e.id}` ? "act" : ""}`} onClick={() => setTab(`ext:${e.id}`)} aria-current={tab === `ext:${e.id}` ? "page" : undefined} title={e.title}>
            <span className="eico" aria-hidden>
              {e.icon}
            </span>
            <span>{e.title}</span>
          </button>
        ))}
        {TAIL.map((n) => item(n, n.id))}
      </nav>
      <div className="stage">
        <UpdateBar />
        <Strip />
        <main className={`main ${tab === "home" ? "bleed" : ""}`}>
          <div className="pane" hidden={tab !== "home"}>
            <ErrorBoundary name="Home">
              <Home />
            </ErrorBoundary>
          </div>
          <ErrorBoundary key={tab} name={tab.startsWith("ext:") ? "This extension" : tab.charAt(0).toUpperCase() + tab.slice(1)}>
          <div className={tab === "home" ? undefined : "page"}>
          {tab === "agents" && <Agents />}
          {tab === "tasks" && <Tasks />}
          {tab === "visual" && <Visual />}
          {tab === "integrations" && <Integrations />}
          {tab === "extensions" && <Extensions />}
          {tab === "browser" && <BrowserScreen />}
          {tab === "desktop" && <DesktopScreen />}
          {tab === "devices" && <Devices />}
          {tab === "activity" && <Activity />}
          {tab === "settings" && <Settings />}
          {ext && <ExtensionFrame key={ext.id} m={ext} />}
          </div>
          </ErrorBoundary>
        </main>
      </div>
      {queue.length > 0 && <Approval req={queue[0]} more={queue.length - 1} drop={drop} />}
    </div>
  );
}
