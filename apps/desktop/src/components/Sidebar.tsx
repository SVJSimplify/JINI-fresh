import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { IconButton } from "@astryxdesign/core/IconButton";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Ellipsis, OctagonX, Pencil, Search, SquarePen, Trash2, Zap } from "lucide-react";
import lampUrl from "../assets/brand/jini-mark-dark.svg";
import { client, statusLabel, type SessionInfo } from "../api";
import * as chats from "../chat";
import { isTauri, useAct, useStatus } from "../hooks";
import { LIVE_KEYS, shell } from "../shell";
import { useRemoteExtensions } from "../ext";
import { isOpen, useJobs } from "../jobs";
import { above, EVERYDAY, go, SETTINGS, usePlace, type Place } from "../nav";
import { useUpdater } from "../update";
import { Dot, ease } from "./Page";

function NavRow({ p, on }: { p: Place; on: boolean }) {
  const I = p.icon;
  return (
    <button className={`nav${on ? " on" : ""}`} onClick={() => go(p.id)} aria-current={on ? "page" : undefined}>
      {on && <motion.span layoutId="nav-on" className="nav-on" transition={{ duration: 0.28, ease }} />}
      <I size={16} strokeWidth={1.6} aria-hidden />
      <span>{p.label}</span>
    </button>
  );
}

function ChatRow({ s, on, working, onRename, onDelete }: { s: SessionInfo; on: boolean; working: boolean; onRename: () => void; onDelete: () => void }) {
  const act = useAct();
  return (
    <motion.div layout="position" className={`chat-row${on ? " on" : ""}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.22, ease }}>
      <button
        className="chat-name"
        onClick={() => {
          go("home");
          void act(() => chats.open(s.id));
        }}
        title={s.title}
        aria-current={on ? "true" : undefined}
      >
        {working && <Dot tone="live" />}
        <span>{s.title}</span>
      </button>
      <DropdownMenu
        renderTrigger={(p) => <IconButton {...p} label={`Options for ${s.title}`} icon={<Ellipsis size={15} />} size="sm" variant="ghost" />}
        alignment="end"
        items={[
          { label: "Rename", icon: <Pencil size={15} />, onClick: onRename },
          { label: "Delete", icon: <Trash2 size={15} />, onClick: onDelete }
        ]}
      />
    </motion.div>
  );
}

/** One rename and one delete dialog for the whole list. The last chat stays named while they close. */
function useChatDialogs() {
  const act = useAct();
  const [open, setOpen] = useState<"" | "rename" | "delete">("");
  const [who, setWho] = useState<SessionInfo | null>(null);
  const [title, setTitle] = useState("");
  const close = () => setOpen("");
  const start = (what: "rename" | "delete", s: SessionInfo) => {
    setWho(s);
    setTitle(s.title);
    setOpen(what);
  };
  const dialogs = who && (
    <>
      <Dialog isOpen={open === "rename"} onOpenChange={(o) => !o && close()} purpose="form" width={420}>
        <DialogHeader title="Rename chat" onOpenChange={close} />
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) void act(() => chats.rename(who.id, title.trim())).then((ok) => ok && close());
          }}
        >
          <TextInput label="Name" value={title} onChange={setTitle} hasAutoFocus width="100%" />
          <div className="dialog-acts">
            <Button label="Cancel" variant="ghost" onClick={close} />
            <Button label="Save" variant="primary" type="submit" isDisabled={!title.trim()} />
          </div>
        </form>
      </Dialog>
      <AlertDialog isOpen={open === "delete"} onOpenChange={(o) => !o && close()} title="Delete this chat?" description={`"${who.title}" and everything said in it will be gone for good.`} actionLabel="Delete" onAction={() => void act(() => chats.remove(who.id)).then(close)} />
    </>
  );
  return { start, dialogs };
}

/** Chats under the day they were last used. */
function byDay(all: SessionInfo[]): [string, SessionInfo[]][] {
  const start = new Date().setHours(0, 0, 0, 0);
  const name = (t: number) => (t >= start ? "Today" : t >= start - 86400000 ? "Yesterday" : t >= start - 7 * 86400000 ? "Last 7 days" : "Older");
  const out = new Map<string, SessionInfo[]>();
  for (const s of [...all].sort((a, b) => b.updatedAt - a.updatedAt)) out.set(name(s.updatedAt), [...(out.get(name(s.updatedAt)) ?? []), s]);
  return [...out];
}

export function Sidebar({ onSearch }: { onSearch: () => void }) {
  const at = usePlace();
  const status = useStatus();
  const act = useAct();
  const { sessions, current, chats: all } = chats.useChats();
  const { list: tabs } = useRemoteExtensions();
  const jobs = useJobs() ?? [];
  const busy = jobs.some((j) => j.state === "working") || Object.values(all).some((c) => c.live);
  const { state: update, restart } = useUpdater(jobs.some(isOpen) || busy);
  const { start, dialogs } = useChatDialogs();
  const used = sessions.filter((s) => s.messageCount > 0 || all[s.id]?.live || all[s.id]?.lines.length);
  return (
    <nav className="side" aria-label="Main">
      <div className="side-top">
        <img src={lampUrl} alt="" />
        <b>Jini</b>
        <IconButton label="Search and jump" tooltip="Search and jump (Ctrl K)" icon={<Search size={16} />} size="sm" variant="ghost" onClick={onSearch} />
      </div>
      <div className="side-scroll">
        <div className="side-group">
          <button
            className="nav nav-new"
            disabled={status !== "connected"}
            onClick={() => {
              go("home");
              void act(chats.create);
            }}
          >
            <SquarePen size={16} strokeWidth={1.7} aria-hidden />
            <span>New chat</span>
          </button>
          {EVERYDAY.filter((p) => p.id !== "home").map((p) => <NavRow key={p.id} p={p} on={at === p.id || above(at)?.id === p.id} />)}
        </div>
        {isTauri() && (
          <button className="nav side-live" onClick={() => void act(() => shell("live_show"))} title={`A small bar over your other windows. Say what to do in the app underneath (${LIVE_KEYS})`}>
            <Zap size={16} strokeWidth={1.7} aria-hidden />
            <span>Live control</span>
            <kbd>{LIVE_KEYS}</kbd>
          </button>
        )}
        {tabs.length > 0 && <h2>My tabs</h2>}
        <div className="side-group">
          {tabs.map((t) => (
            <button key={t.id} className={`nav${at === `ext:${t.id}` ? " on" : ""}`} onClick={() => go(`ext:${t.id}`)} title={t.description} aria-current={at === `ext:${t.id}` ? "page" : undefined}>
              {at === `ext:${t.id}` && <motion.span layoutId="nav-on" className="nav-on" transition={{ duration: 0.28, ease }} />}
              <span>{t.title}</span>
            </button>
          ))}
        </div>
        {byDay(used).map(([day, list]) => (
          <div key={day} className="side-group">
          <h2>{day}</h2>
          <AnimatePresence initial={false}>
            {list.map((s) => (
              <ChatRow key={s.id} s={s} on={at === "home" && s.id === current} working={!!all[s.id]?.live} onRename={() => start("rename", s)} onDelete={() => start("delete", s)} />
            ))}
          </AnimatePresence>
          </div>
        ))}
      </div>
      <AnimatePresence initial={false}>
        {busy && (
          <motion.button key="stop" className="side-stop" title="Stop everything (Ctrl .)" onClick={() => void act(() => client.call("stop.everything"), "Everything is stopped")} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.2, ease }}>
            <OctagonX size={16} strokeWidth={1.8} aria-hidden />
            Stop everything
          </motion.button>
        )}
        {update.kind !== "idle" && (
          <motion.div key="update" className="side-update" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease }}>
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
      <div className="side-group side-foot">
        <NavRow p={SETTINGS} on={at === SETTINGS.id || (!!above(at) && above(at)?.id !== "home" && !at.startsWith("ext:"))} />
        {status !== "connected" && (
          <button className="side-status" onClick={() => go("advanced")}>
            <Dot tone={status === "connecting" ? "warn" : "bad"}>{status === "connecting" ? "Starting up" : statusLabel[status]}</Dot>
          </button>
        )}
      </div>
      {dialogs}
    </nav>
  );
}
