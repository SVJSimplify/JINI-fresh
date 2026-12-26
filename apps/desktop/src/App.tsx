import type { Run } from "./runs";
import { PanelLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { client } from "./api";
import { Approval } from "./components/Approval";
import { Cards } from "./components/Cards";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Palette } from "./components/Palette";
import { Sidebar } from "./components/Sidebar";
import { remoteExtensions, useRemoteExtensions } from "./ext";
import { toggleFullscreen } from "./fullscreen";
import { isTauri, loadCoreToken, saveToken, storedToken, useCoreEvent, useOnline, usePermissionQueue } from "./hooks";
import * as chats from "./chat";
import { Now } from "./components/Now";
import { VoiceBar } from "./components/Voice";
import { listen as pilot } from "./pilot";
import { useVoice } from "./voice";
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
import { Yours } from "./screens/Yours";
import { Visual } from "./screens/Visual";
import { shell } from "./shell";
import { Terminal } from "./screens/Terminal";
import { GlobeScreen } from "./screens/Globe";
import { Check } from "./screens/Check";
import { Workshop } from "./screens/Workshop";
import { want, type Show } from "./workshop/now";

const SCREENS: Record<string, () => React.JSX.Element> = { reach: Reach, advanced: Advanced, tasks: Tasks, agents: Agents, memory: Memory, visual: Visual, integrations: Integrations, browser: BrowserScreen, desktop: DesktopScreen, devices: Devices, extensions: Extensions, activity: Activity, settings: Settings, yours: Yours, check: Check, workshop: Workshop, globe: GlobeScreen, terminal: Terminal };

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
      // Looked, and nothing was worth a word.
      if (run.ok && run.result === "Nothing new") return;
      const to = (e.automation as { sessionId?: string }).sessionId;
      const body = run.ok ? `Done: ${a.name}` : `"${a.name}" didn't work. ${run.result}`;
      toast({ body, type: run.ok ? "info" : "error", isAutoHide: true, autoHideDuration: 10000, endContent: <Button label="See it" size="sm" onClick={() => (run.ok ? (go("home"), void (to ? chats.open(to) : chats.main()).catch(() => chats.main())) : go("tasks"))} /> });
      // What went well is said as a message, and that comes with its own note.
      if (!run.ok) void notify(`${a.name} didn't work`, run.result);
    } else if (e.type === "permission.requested") void notify("Jini needs your OK", String((e.request as { action?: { description?: string } })?.action?.description ?? "").split("\n")[0]!);
    else if (e.type === "message" && e.news) void notify("Jini", String(e.spoken ?? e.text ?? ""));
    else if (e.type === "run.updated") {
      // Work given by hand has nobody waiting for the answer in a chat.
      const r = e.run as Run;
      if (!r.byHand || r.status === "running" || r.status === "stopped") return;
      const ok = r.status === "done";
      toast({ body: `${r.name} ${ok ? "is done" : "couldn't do it"}: ${r.task.split("\n")[0]!.slice(0, 90)}`, type: ok ? "info" : "error", isAutoHide: true, autoHideDuration: 12000, uniqueID: r.id, endContent: <Button label="See it" size="sm" onClick={() => go("agents")} /> });
      void notify(ok ? `${r.name} is done` : `${r.name} couldn't do it`, r.task);
    } else if (e.type === "extension.changed") void remoteExtensions.refresh();
    // Called by its name: the conversation is in the chat.
    else if (e.type === "voice.woke") {
      // One goes on where one is: what is said may be about this very screen. Only setting the voice up belongs to the chat.
      if (!e.ready) go("home");
    }
    // What Jini builds, and the terminal it opens, come to the front.
    else if (e.type === "workshop.show") (want(e as unknown as Show), go("workshop"));
    else if (e.type === "shell.opened") go("terminal");
    // "Use a better model" and the like: Jini opens the right screen.
    else if (e.type === "ui.go") {
      if (e.front && !document.hasFocus()) void shell("main_show").catch(() => undefined);
      go(e.place === "model" ? "settings" : String(e.place));
    }
  });
}

/** Tells the shell whether closing the window ends Jini or only puts it away. */
const CHANGES = new Set(["automation.created", "automation.fired", "globe.changed", "job.updated"]);
function useStay(online: boolean) {
  const soon = useRef(0);
  const look = () => {
    window.clearTimeout(soon.current);
    soon.current = window.setTimeout(() => void client.call<{ on: boolean }>("app.stay").then((s) => shell("keep_running", { on: s.on })).catch(() => undefined), 700);
  };
  useEffect(() => {
    if (online) look();
  }, [online]);
  useCoreEvent((e) => {
    const t = e.type === "changed" ? ((e.topics as string[] | undefined) ?? []) : [];
    if (CHANGES.has(e.type) || t.includes("schedule") || t.includes("settings")) look();
  });
}

export function App() {
  const at = usePlace();
  const online = useOnline();
  const { queue, drop } = usePermissionQueue();
  const { list } = useRemoteExtensions();
  const [find, setFind] = useState(false);
  const [slim, setSlim] = useState(() => {
    try {
      return localStorage.getItem("side.slim") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("side.slim", slim ? "1" : "0");
    } catch {
      /* only a convenience */
    }
  }, [slim]);
  const v = useVoice();
  useEffect(pilot, []);
  useCoreLink();
  useStay(online);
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
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSlim((o) => !o);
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
    <div className={`shell${slim ? " shell-slim" : ""}`}>
      <button className="side-flip" onClick={() => setSlim(!slim)} title={`${slim ? "Show" : "Hide"} the sidebar (Ctrl B)`} aria-label={slim ? "Show the sidebar" : "Hide the sidebar"}>
        <PanelLeft size={18} strokeWidth={1.7} aria-hidden />
      </button>
      <Sidebar onSearch={() => setFind(true)} />
      <main className="stage">
        {/* Chat stays mounted, so a half-written message is still there after a look around. */}
        <div className="stage-in" hidden={at !== "home"}>
          <ErrorBoundary name="Chat">
            <Home queue={queue} drop={drop} />
          </ErrorBoundary>
        </div>
        {at !== "home" && (
          <div className="stage-in stage-scroll" key={at}>
            <ErrorBoundary name="This screen">{ext ? <ExtensionPage ext={ext} /> : Screen ? <Screen /> : <Extensions />}</ErrorBoundary>
          </div>
        )}
        <ErrorBoundary name="The cards">
          <Cards />
        </ErrorBoundary>
      </main>
      {!["home", "workshop", "globe"].includes(at) && v.state !== "off" && v.mode === "talk" && <div className="voice-float"><VoiceBar /></div>}
      {slim && <Now tab />}
      <Palette isOpen={find} onOpenChange={setFind} />
      {/* In the chat the question stands above the message box. Everywhere else it comes as a card in the corner. */}
      {at !== "home" && <Approval queue={queue} drop={drop} />}
    </div>
  );
}
