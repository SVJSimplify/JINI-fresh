import { useState } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { SessionInfo } from "../api";
import * as chats from "../chat";
import { useAct } from "../hooks";

/** One rename and one delete dialog for the whole list. The last chat stays named while they close. */
export function useChatDialogs() {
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
