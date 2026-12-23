import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { client } from "./api";
import { Approval } from "./components/Approval";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Palette } from "./components/Palette";
import { Sidebar } from "./components/Sidebar";
import { remoteExtensions, useRemoteExtensions } from "./ext";
import { toggleFullscreen } from "./fullscreen";
import { isTauri, loadCoreToken, saveToken, storedToken, useCoreEvent, useOnline, usePermissionQueue } from "./hooks";
import { go, usePlace } from "./nav";
import { notify } from "./notify";
import { Activity } from "./screens/Activity";
import { Advanced } from "./screens/Advanced";
import { Agents } from "./screens/Agents";
import { BrowserScreen } from "./screens/Browser";
import { DesktopScreen } from "./screens/Desktop";
import { Devices } from "./screens/Devices";
import { Extensions, ExtensionPage } from "./screens/Extensions";
import { Home } from "./screens/Home";
import { Integrations } from "./screens/Integrations";
import { Memory } from "./screens/Memory";
import { Reach } from "./screens/Reach";
import { Settings } from "./screens/Settings";
import { Tasks } from "./screens/Tasks";
import { Visual } from "./screens/Visual";

const SCREENS: Record<string, () => React.JSX.Element> = { reach: Reach, advanced: Advanced, tasks: Tasks, agents: Agents, memory: Memory, visual: Visual, integrations: Integrations, browser: BrowserScreen, desktop: DesktopScreen, devices: Devices, extensions: Extensions, activity: Activity, settings: Settings };

/** Keeps the window linked to the core: finds its token, and picks up the new one when the core restarts. */
export function useCoreLink() {
  useEffect(() => {
    let live = true;
    let cur = "";
    let timer: number | undefined;
    const tick = async () => {
      const t = (await loadCoreToken()) ?? (isTauri() ? null : storedToken() || null);
      if (!live) return;
      if (t && t !== cur) {
        cur = t;
        saveToken(t);
        client.start(t);
      }
      if (isTauri()) timer = window.setTimeout(() => void tick(), cur ? 2000 : 300);
    };
    void tick();
    return () => {
      live = false;
      window.clearTimeout(timer);
      client.stop();
    };
  }, []);
}

/** Reminders and scheduled work have to reach the person wherever they are. */
function useNews() {
  const toast = useToast();
  useCoreEvent((e) => {
    if (e.type === "reminder") {
      const text = String(e.text ?? "");
      toast({ body: <span className="reminder"><b>Reminder</b>{text}</span>, isAutoHide: false, uniqueID: `r${e.id}` });
      void notify("Reminder", text);
    } else if (e.type === "automation.fired") {
      const a = e.automation as { name: string; action?: { type: string } };
      const run = e.run as { ok: boolean; result: string };
      if (a.action?.type === "notify" && run.ok) return;
      const body = run.ok ? `Done: ${a.name}` : `"${a.name}" didn't work. ${run.result}`;
      toast({ body, type: run.ok ? "info" : "error", isAutoHide: true, autoHideDuration: 10000, endContent: <Button label="See it" size="sm" onClick={() => go("tasks")} /> });
      void notify(run.ok ? a.name : `${a.name} didn't work`, run.result);
    } else if (e.type === "permission.requested") void notify("Jini needs your OK", String((e.request as { action?: { description?: string } })?.action?.description ?? "").split("\n")[0]!);
    else if (e.type === "message" && e.news) void notify("Jini", String(e.spoken ?? e.text ?? ""));
    else if (e.type === "extension.changed") void remoteExtensions.refresh();
    // "Use a better model" and the like: Jini opens the right screen.
    else if (e.type === "ui.go") go(e.place === "model" ? "settings" : String(e.place));
  });
}

export function App() {
  const at = usePlace();
  const online = useOnline();
  const { queue, drop } = usePermissionQueue();
  const { list } = useRemoteExtensions();
  const [find, setFind] = useState(false);
  useCoreLink();
  useNews();

  useEffect(() => {
    if (online) void remoteExtensions.refresh();
  }, [online]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        void toggleFullscreen();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFind((o) => !o);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ".") {
        e.preventDefault();
        void client.call("stop.everything").catch(() => undefined);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const Screen = SCREENS[at];
  const ext = at.startsWith("ext:") ? list.find((x) => `ext:${x.id}` === at) : undefined;
  return (
    <div className="shell">
      <Sidebar onSearch={() => setFind(true)} />
      <main className="stage">
        {/* Chat stays mounted, so a half-written message is still there after a look around. */}
        <div className="stage-in" hidden={at !== "home"}>
          <ErrorBoundary name="Chat">
            <Home />
          </ErrorBoundary>
        </div>
        {at !== "home" && (
          <div className="stage-in stage-scroll" key={at}>
            <ErrorBoundary name="This screen">{ext ? <ExtensionPage ext={ext} /> : Screen ? <Screen /> : <Extensions />}</ErrorBoundary>
          </div>
        )}
      </main>
      <Palette isOpen={find} onOpenChange={setFind} />
      <Approval queue={queue} drop={drop} />
    </div>
  );
}
