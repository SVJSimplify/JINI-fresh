import { Fragment, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft } from "lucide-react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { above, go, usePlace } from "../nav";
import { useOnline, useStatus, type Loaded } from "../hooks";
import { Echo } from "./Echo";
import { t } from "../look";

export const ease = [0.22, 1, 0.36, 1] as const;

export function Page({ title, about, actions, children, wide }: { title: string; about?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  const up = above(usePlace());
  return (
    <div className={`page${wide ? " page-wide" : ""}`}>
      <header className="page-head">
        <div>
          {up && (
            <button className="page-up" onClick={() => go(up.id)}>
              <ChevronLeft size={14} aria-hidden />
              {up.label}
            </button>
          )}
          <h1>{title}</h1>
          {about && <p>{about}</p>}
        </div>
        {actions && <div className="page-acts">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Section({ title, about, actions, children, flush, guard }: { title: string; about?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; /** Decides what Jini may do, so a model may not touch it. */ guard?: boolean }) {
  return (
    <section className="section" aria-label={title} data-guard={guard || undefined}>
      <header className="section-head">
        <div>
          <h2>{title}</h2>
          {about && <p>{about}</p>}
        </div>
        {actions && <div className="page-acts">{actions}</div>}
      </header>
      <div className={flush ? "section-body flush" : "section-body"}>{children}</div>
    </section>
  );
}

export function Blank({ title, hint, action, tone }: { title: string; hint?: string; action?: ReactNode; tone?: "offline" | "bad" }) {
  return (
    <div className={`blank${tone === "bad" ? " blank-bad" : ""}`} role="status">
      <Echo size={52} mood={tone === "offline" ? "offline" : "idle"} />
      <div>
        <strong>{title}</strong>
        {hint && <p>{hint}</p>}
        {action && <div className="blank-act">{action}</div>}
      </div>
    </div>
  );
}

export function Offline() {
  const wrong = useStatus() === "unauthorized";
  return (
    <Blank
      tone="offline"
      title={wrong ? "The core turned down this token" : "Jini's core is offline"}
      hint={wrong ? "Paste the token the core printed when it started" : "This fills in by itself once it is back"}
      action={wrong && <Button label="Connection settings" size="sm" onClick={() => go("advanced")} />}
    />
  );
}

export function Waiting({ rows = 3 }: { rows?: number }) {
  return (
    <div className="waiting" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={44} radius={3} index={i} />
      ))}
    </div>
  );
}

/** Offline, loading, failed, empty, or the data. */
export function Gate<T>({ r, empty, children }: { r: Loaded<T[]>; empty: ReactNode; children: (d: T[]) => ReactNode }) {
  if (!useOnline()) return <Offline />;
  if (r.err && !r.data) return <Blank tone="bad" title="That didn't load" hint={r.err} action={<Button label="Try again" size="sm" onClick={r.reload} />} />;
  if (!r.data) return <Waiting />;
  if (!r.data.length) return <>{empty}</>;
  return <>{children(r.data)}</>;
}

/** A list whose rows slide in and out, so a change is seen where it happens. */
export function Rows<T>({ items, id, children }: { items: T[]; id: (x: T) => string; children: (x: T) => ReactNode }) {
  return (
    <ul className="rows">
      <AnimatePresence initial={false}>
        {items.map((x) => (
          <motion.li key={id(x)} layout="position" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: t(0.37), ease }} className="row">
            {children(x)}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

export function RowText({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="row-text">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {meta && <small>{meta}</small>}
    </div>
  );
}

export type Tone = "live" | "ok" | "warn" | "bad" | "off";

export function Dot({ tone, children }: { tone: Tone; children?: ReactNode }) {
  return (
    <span className={`dot dot-${tone}`}>
      <i aria-hidden />
      {children}
    </span>
  );
}

/** A button that checks first. For anything that cannot be undone. */
export function Sure({ label, title, description, action = "Remove", onYes, isDisabled, size = "sm" }: { label: string; title: string; description: string; action?: string; onYes: () => Promise<unknown> | void; isDisabled?: boolean; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [used, setUsed] = useState(false);
  return (
    <Fragment>
      <Button label={label} size={size} variant="ghost" isDisabled={isDisabled} onClick={() => (setUsed(true), setOpen(true))}>
        {action}
      </Button>
      {used && <AlertDialog
        isOpen={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        actionLabel={action}
        isActionLoading={busy}
        onAction={async () => {
          setBusy(true);
          await onYes();
          setBusy(false);
          setOpen(false);
        }}
      />}
    </Fragment>
  );
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function when(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "never";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0);
  if (day === 0) return `today at ${time}`;
  if (day === 86400000) return `yesterday at ${time}`;
  if (day === -86400000) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
