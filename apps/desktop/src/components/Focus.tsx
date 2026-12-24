import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { IconButton } from "@astryxdesign/core/IconButton";
import { X } from "lucide-react";
import { ease } from "./Page";
import { t } from "../look";

/** One card in front, with everything else out of focus. Esc, the cross or a press beside it closes it. */
export function Focus({ open, title, about, onClose, children }: { open: boolean; title: string; about?: string; onClose: () => void; children: ReactNode }) {
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="focus" className="focus-veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.36), ease }} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
          <Card title={title} about={about} onClose={onClose}>
            {children}
          </Card>
        </motion.div>
      )}
    </AnimatePresence>,
    document.getElementById("root")!
  );
}

function Card({ title, about, onClose, children }: { title: string; about?: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const shell = document.querySelector<HTMLElement>(".shell");
    box.current?.focus();
    // Keys and screen readers stay with the card too.
    if (shell) shell.inert = true;
    const onKey = (e: KeyboardEvent) => {
      // A question on top of the card closes first.
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (shell) shell.inert = false;
      back?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <motion.section ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="focus-card" initial={{ opacity: 0, y: 22, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.985 }} transition={{ duration: t(0.46), ease }}>
      <header>
        <div>
          <h2>{title}</h2>
          {about && <p>{about}</p>}
        </div>
        <IconButton label="Close" icon={<X size={18} />} size="sm" variant="ghost" onClick={onClose} />
      </header>
      <div className="focus-in">{children}</div>
    </motion.section>
  );
}
