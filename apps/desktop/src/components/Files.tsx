import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { FileText, FileUp, Image, Paperclip, X } from "lucide-react";
import { client } from "../api";
import { filesFor, setFiles, type FileRef } from "../chat";
import { plain, useOnline } from "../hooks";
import { ease } from "./Page";
import { t } from "../look";

const MOST = 10;
const MAX = 10 * 1024 * 1024;

const base64 = (f: File) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => no(new Error("That file could not be read"));
    r.readAsDataURL(f);
  });

export const sizeOf = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} kB` : `${(n / 1e6).toFixed(1)} MB`);

/** Files on their way into a message: chosen, dropped anywhere on the window, or pasted. */
export function useFiles(id: string, say: (problem: string) => void) {
  const online = useOnline();
  const [files, put] = useState<FileRef[]>(() => filesFor(id));
  const [busy, setBusy] = useState(0);
  const [over, setOver] = useState(false);
  const now = useRef(files);
  const set = (f: FileRef[]) => {
    now.current = f;
    setFiles(id, f);
    put(f);
  };
  const add = async (list: Iterable<File>) => {
    window.dispatchEvent(new Event("files-coming"));
    for (const f of list) {
      if (now.current.length >= MOST) return say(`${MOST} files fit in one message`);
      if (f.size > MAX) {
        say(`"${f.name}" is over 10 MB, which is too much for a chat`);
        continue;
      }
      setBusy((n) => n + 1);
      try {
        // What is pasted has no name of its own.
        const name = f.name && f.name !== "image.png" ? f.name : `Picture ${new Date().toLocaleTimeString("en-GB").replace(/:/g, ".")}.png`;
        const got = await client.call<FileRef>("files.attach", { name, data: await base64(f) }, 60000);
        set([...now.current, got]);
      } catch (e) {
        say(plain(e));
      } finally {
        setBusy((n) => n - 1);
      }
    }
  };
  const drop = (f: FileRef) => {
    set(now.current.filter((x) => x.id !== f.id));
    void client.call("files.detach", { id: f.id }).catch(() => undefined);
  };
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    if (!online) return;
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const seen = () => !document.querySelector(".stage-in[hidden]");
    const enter = (e: DragEvent) => has(e) && seen() && (depth++, setOver(true));
    const leave = (e: DragEvent) => has(e) && --depth <= 0 && ((depth = 0), setOver(false));
    // Without this the window would open the file in place of Jini.
    const hold = (e: DragEvent) => has(e) && e.preventDefault();
    const let_go = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      if (seen()) void latest.current([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", hold);
    window.addEventListener("drop", let_go);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", let_go);
    };
  }, [online]);
  return { files, busy: busy > 0, over, add, drop, clear: () => set([]) };
}

export function FileChips({ files, busy, onDrop }: { files: FileRef[]; busy?: boolean; onDrop?: (f: FileRef) => void }) {
  if (!files.length && !busy) return null;
  return (
    <ul className="files" aria-label="Files">
      <AnimatePresence initial={false}>
        {files.map((f) => (
          <motion.li key={f.id} layout="position" initial={{ opacity: 0, y: 8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.94 }} transition={{ duration: t(0.38), ease }}>
            {f.kind === "image" ? <Image size={16} strokeWidth={1.7} aria-hidden /> : f.kind === "text" ? <FileText size={16} strokeWidth={1.7} aria-hidden /> : <Paperclip size={16} strokeWidth={1.7} aria-hidden />}
            <span title={f.name}>{f.name}</span>
            <small>{f.kind === "other" ? "no text inside" : sizeOf(f.size)}</small>
            {onDrop && (
              <button type="button" className="mini" aria-label={`Take out ${f.name}`} title="Take it out" onClick={(e) => (e.stopPropagation(), onDrop(f))}>
                <X size={14} />
              </button>
            )}
          </motion.li>
        ))}
        {busy && (
          <motion.li key="busy" className="files-busy" role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <span className="shine">Reading it</span>
          </motion.li>
        )}
      </AnimatePresence>
    </ul>
  );
}

export function DropHere({ on }: { on: boolean }) {
  return createPortal(
    <AnimatePresence>
      {on && (
        <motion.div className="drop-here" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.3), ease }}>
          <motion.div initial={{ scale: 0.96, y: 8 }} animate={{ scale: 1, y: 0 }} transition={{ duration: t(0.42), ease }}>
            <FileUp size={26} strokeWidth={1.6} aria-hidden />
            <b>Let go to add it</b>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.getElementById("root")!
  );
}
