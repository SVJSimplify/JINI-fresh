import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { ChevronDown, Ellipsis, Maximize, OctagonX, Pencil, Plus, Search, Smartphone, Trash2, Zap } from "lucide-react";
import { client, statusLabel, type SessionInfo } from "../api";
import * as chats from "../chat";
import { useRemoteExtensions } from "../ext";
import { toggleFullscreen } from "../fullscreen";
import { isTauri, useAct, useRpc, useStatus } from "../hooks";
import { isOpen, useJobs } from "../jobs";
import { ADVANCED, ALL, go, LOOK_BACK, SETTINGS, usePlace, YOURS, type Place } from "../nav";
import { LIVE_KEYS, shell } from "../shell";
import { useUpdater } from "../update";
import { useChatDialogs } from "./ChatDialogs";
import { Dot, ease } from "./Page";
import { t, useLook } from "../look";

function NavRow({ p, on }: { p: Place; on: boolean }) {
  const I = p.icon;
  return (
    <button className={`nav${on ? " on" : ""}`} onClick={() => go(p.id)} aria-current={on ? "page" : undefined}>
      {on && <motion.span layoutId="nav-on" className="nav-on" transition={{ duration: t(0.48), ease }} />}
      <I size={18} strokeWidth={1.7} aria-hidden />
      <span>{p.label}</span>
    </button>
  );
}

function ChatRow({ s, on, working, onRename, onDelete }: { s: SessionInfo; on: boolean; working: boolean; onRename: () => void; onDelete: () => void }) {
  const act = useAct();
  return (
    <motion.div layout="position" className={`chat-row${on ? " on" : ""}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: t(0.37), ease }}>
      <button
        className="chat-name"
        onClick={() => {
          go("home");
          void act(() => chats.open(s.id));
        }}
        title={s.title}
        aria-current={on ? "true" : undefined}
      >
        <span>{s.title}</span>
        {working && <Dot tone="live" />}
      </button>
      <DropdownMenu
        renderTrigger={(p) => <button {...p} className="tool" aria-label={`Options for ${s.title}`}><Ellipsis size={16} /></button>}
        alignment="end"
        items={[
          { label: "Rename", icon: <Pencil size={16} />, onClick: onRename },
          { type: "divider" },
          { label: "Delete", icon: <Trash2 size={16} />, variant: "destructive", onClick: onDelete }
        ]}
      />
    </motion.div>
  );
}

const shutKey = "side.recents";
function useShut(): [boolean, () => void] {
  const [shut, setShut] = useState(() => {
    try {
      return localStorage.getItem(shutKey) === "1";
    } catch {
      return false;
    }
  });
  return [
    shut,
    () => {
      setShut(!shut);
      try {
        localStorage.setItem(shutKey, shut ? "0" : "1");
      } catch {
        /* only a convenience */
      }
    }
  ];
}

export function Sidebar({ onSearch }: { onSearch: () => void }) {
  const side = useLook().side;
  const at = usePlace();
  const status = useStatus();
  const act = useAct();
  const { sessions, current, chats: all } = chats.useChats();
  const { list: tabs } = useRemoteExtensions();
  const jobs = useJobs() ?? [];
  // A reply has its own stop button. This one is for work that goes on out of sight.
  const working = jobs.some((j) => j.state === "working");
  const busy = working || Object.values(all).some((c) => c.live);
  const { state: update, restart } = useUpdater(jobs.some(isOpen) || busy);
  const { start, dialogs } = useChatDialogs();
  const [shut, flip] = useShut();
  const me = useRpc(() => client.call<{ callMe: string }>("profile.get"), [], ["world.changed", "changed:settings"]).data?.callMe;
  const used = sessions.filter((s) => s.messageCount > 0 || all[s.id]?.live || all[s.id]?.lines.length).sort((a, b) => b.updatedAt - a.updatedAt);
  const fresh = at === "home" && !used.some((s) => s.id === current);
  return (
    <nav className="side" aria-label="Main">
      <div className="side-top">
        <b>Jini</b>
      </div>
      <div className="side-scroll">
        <div className="side-group">
          <button
            className={`nav${fresh ? " on" : ""}`}
            disabled={status !== "connected"}
            onClick={() => {
              go("home");
              void act(chats.create);
            }}
          >
            {fresh && <motion.span layoutId="nav-on" className="nav-on" transition={{ duration: t(0.41), ease }} />}
            <Plus size={18} strokeWidth={1.8} aria-hidden />
            <span>New</span>
          </button>
          <button className="nav" onClick={onSearch}>
            <Search size={18} strokeWidth={1.7} aria-hidden />
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          {side.flatMap((id) => ALL.find((p) => p.id === id && p.id !== "home") ?? []).map((p) => <NavRow key={p.id} p={p} on={at === p.id} />)}
          {isTauri() && (
            <button className="nav" onClick={() => void act(() => shell("live_show"))} title={`A small bar over your other windows. Say what to do in the app underneath (${LIVE_KEYS})`}>
              <Zap size={18} strokeWidth={1.7} aria-hidden />
              <span>Live control</span>
              <kbd>{LIVE_KEYS.replace(/ ?\+ ?/g, " ")}</kbd>
            </button>
          )}
        </div>
        {tabs.length > 0 && <h2>My tabs</h2>}
        <div className="side-group">
          {tabs.map((tab) => (
            <button key={tab.id} className={`nav${at === `ext:${tab.id}` ? " on" : ""}`} onClick={() => go(`ext:${tab.id}`)} title={tab.description} aria-current={at === `ext:${tab.id}` ? "page" : undefined}>
              {at === `ext:${tab.id}` && <motion.span layoutId="nav-on" className="nav-on" transition={{ duration: t(0.41), ease }} />}
              <span>{tab.title}</span>
            </button>
          ))}
        </div>
        {used.length > 0 && (
          <h2>
            <button onClick={flip} aria-expanded={!shut}>
              Recents
              <ChevronDown size={13} className={shut ? "tucked" : ""} aria-hidden />
            </button>
          </h2>
        )}
        <AnimatePresence initial={false}>
          {!shut && (
            <motion.div key="recents" className="side-group side-recents" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: t(0.41), ease }}>
              <AnimatePresence initial={false}>
                {used.map((s) => (
                  <ChatRow key={s.id} s={s} on={at === "home" && s.id === current} working={!!all[s.id]?.live} onRename={() => start("rename", s)} onDelete={() => start("delete", s)} />
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence initial={false}>
        {working && (
          <motion.button key="stop" className="side-stop" title="Stop everything (Ctrl .)" onClick={() => void act(() => client.call("stop.everything"), "Everything is stopped")} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: t(0.34), ease }}>
            <OctagonX size={16} strokeWidth={1.8} aria-hidden />
            Stop everything
          </motion.button>
        )}
        {(update.kind === "ready" || update.kind === "waiting" || update.kind === "installing" || (update.kind === "error" && update.version)) && (
          <motion.div key="update" className="side-update" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.34), ease }}>
            <p>
              {update.kind === "ready" && `Jini ${update.version} is here`}
              {update.kind === "waiting" && "Restarts as soon as the running work is done"}
              {update.kind === "installing" && "Updating. Jini opens again by itself"}
              {update.kind === "error" && `The update didn't work. ${update.message}`}
            </p>
            {(update.kind === "ready" || update.kind === "error") && <Button label={update.kind === "ready" ? "Restart to update" : "Try again"} size="sm" onClick={restart} />}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="side-foot">
        <DropdownMenu
          menuMaxHeight={460}
          renderTrigger={(p) => (
            <button {...p} className="who">
              <span className="who-pic" aria-hidden>{(me || "You").slice(0, 1).toUpperCase()}</span>
              <span className="who-name">{me || "You"}</span>
              {status !== "connected" && <Dot tone={status === "connecting" ? "warn" : "bad"}>{status === "connecting" ? "Starting up" : statusLabel[status]}</Dot>}
              <ChevronDown size={14} aria-hidden />
            </button>
          )}
          placement="above"
          alignment="start"
          items={[
            { label: YOURS.label, icon: <YOURS.icon size={17} />, onClick: () => go("yours") },
            { label: "Settings", icon: <SETTINGS.icon size={17} />, onClick: () => go("settings") },
            ...LOOK_BACK.map((p) => ({ label: p.label, icon: <p.icon size={17} />, onClick: () => go(p.id) })),
            { type: "divider" as const },
            { label: "Advanced", icon: <ADVANCED.icon size={17} />, onClick: () => go("advanced") },
            { label: "Full screen", icon: <Maximize size={17} />, endContent: <kbd>F11</kbd>, onClick: () => void toggleFullscreen() }
          ]}
        />
        <button className="tool" onClick={() => go("devices")} title="Use Jini on your phone" aria-label="Use Jini on your phone"><Smartphone size={17} strokeWidth={1.7} /></button>
      </div>
      {dialogs}
    </nav>
  );
}
