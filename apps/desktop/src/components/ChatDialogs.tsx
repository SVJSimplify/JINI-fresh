import { useState } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { SessionInfo } from "../api";
import * as chats from "../chat";
import { useAct } from "../hooks";
import { go } from "../nav";

/** One rename and one delete dialog for the whole list. The last chat stays named while they close. */
export function useChatDialogs() {
  const act = useAct();
  const [open, setOpen] = useState<"" | "rename" | "delete" | "channel">("");
  const [who, setWho] = useState<SessionInfo | null>(null);
  const [title, setTitle] = useState("");
  const close = () => setOpen("");
  const [purpose, setPurpose] = useState("");
  const [folder, setFolder] = useState("");
  /** A new channel, or one that is there already. */
  const channel = (s?: SessionInfo) => {
    setWho(s ?? null);
    setTitle(s?.title ?? "");
    setPurpose(s?.purpose ?? "");
    setFolder(s?.folder ?? "");
    setOpen("channel");
  };
  const start = (what: "rename" | "delete", s: SessionInfo) => {
    setWho(s);
    setTitle(s.title);
    setOpen(what);
  };
  /** Nothing is there before the first one is wanted. */
  const [used, setUsed] = useState(false);
  if (open && !used) setUsed(true);
  const dialogs = used && (
    <>
      <Dialog isOpen={open === "channel"} onOpenChange={(o) => !o && close()} purpose="form" width={460}>
        <DialogHeader title={who ? `Change #${who.title}` : "New channel"} subtitle={who ? undefined : "For something that goes on for longer. It works by itself, next to your main chat"} onOpenChange={close} />
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            const p = { name: title.trim(), purpose: purpose.trim(), folder: folder.trim() };
            if (p.name) void act(() => (who ? chats.changeChannel(who.id, p) : chats.makeChannel(p))).then((ok) => ok && (close(), who || go("home")));
          }}
        >
          <TextInput label="Name" value={title} onChange={setTitle} hasAutoFocus width="100%" placeholder="website" />
          <TextInput label="What it is for" value={purpose} onChange={setPurpose} width="100%" placeholder="The company website: texts, pictures, new pages" isOptional />
          <TextInput label="Folder it works in" value={folder} onChange={setFolder} width="100%" placeholder={"D:\\sites\\solario"} isOptional />
          <div className="dialog-acts">
            <Button label="Cancel" variant="ghost" onClick={close} />
            <Button label={who ? "Save" : "Make it"} variant="primary" type="submit" isDisabled={!title.trim()} />
          </div>
        </form>
      </Dialog>
      <Dialog isOpen={open === "rename"} onOpenChange={(o) => !o && close()} purpose="form" width={420}>
        <DialogHeader title="Rename chat" onOpenChange={close} />
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim() && who) void act(() => chats.rename(who.id, title.trim())).then((ok) => ok && close());
          }}
        >
          <TextInput label="Name" value={title} onChange={setTitle} hasAutoFocus width="100%" />
          <div className="dialog-acts">
            <Button label="Cancel" variant="ghost" onClick={close} />
            <Button label="Save" variant="primary" type="submit" isDisabled={!title.trim()} />
          </div>
        </form>
      </Dialog>
      <AlertDialog isOpen={open === "delete"} onOpenChange={(o) => !o && close()} title={who?.kind === "channel" ? "Delete this channel?" : "Delete this chat?"} description={`"${who?.title}" and everything said in it will be gone for good.`} actionLabel="Delete" onAction={() => void act(async () => who && (await chats.remove(who.id))).then(close)} />
    </>
  );
  return { start, channel, dialogs };
}
