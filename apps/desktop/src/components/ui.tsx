import type { ReactNode } from "react";
import type { Loaded } from "../hooks";
import { useStatus } from "../hooks";

export function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <header className="panel-h">
        <span className="mono">{title}</span>
        <span>{right}</span>
      </header>
      <div className="panel-b">{children}</div>
    </section>
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="empty mono">{text}</div>;
}

export function Gate<T>({ r, empty, children }: { r: Loaded<T[]>; empty: string; children: (d: T[]) => ReactNode }) {
  const s = useStatus();
  if (s !== "connected") return <Empty text="// CORE OFFLINE — NO DATA. Connect in Settings." />;
  if (r.loading && !r.data) return <Empty text="// LOADING" />;
  if (r.err) return <Empty text={`// ERROR: ${r.err}`} />;
  if (!r.data || r.data.length === 0) return <Empty text={empty} />;
  return <>{children(r.data)}</>;
}
