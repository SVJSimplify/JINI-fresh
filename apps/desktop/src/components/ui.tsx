import type { ReactNode } from "react";
import type { Loaded } from "../hooks";
import { useStatus } from "../hooks";
import type { RiskLevel } from "../api";

export function Panel({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel trace ${className ?? ""}`} aria-label={title}>
      <i className="br tl" aria-hidden />
      <i className="br tr" aria-hidden />
      <i className="br bl" aria-hidden />
      <i className="br brr" aria-hidden />
      <header className="panel-h">
        <h2 className="mono">{title}</h2>
        <span className="panel-r">{right}</span>
      </header>
      <div className="panel-b">{children}</div>
    </section>
  );
}

export function Empty({ text, hint, tone }: { text: string; hint?: string; tone?: "amber" | "red" }) {
  return (
    <div className={`empty ${tone ?? ""}`} role="status">
      <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden>
        <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="4 5" />
        <circle cx="24" cy="24" r="9" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d="M24 2v7M24 39v7M2 24h7M39 24h7" stroke="currentColor" strokeWidth="1" />
      </svg>
      <div className="mono empty-t">{text.replace(/^\/\/\s*/, "")}</div>
      {hint && <div className="empty-h">{hint}</div>}
    </div>
  );
}

export function Offline() {
  return <Empty tone="amber" text="CORE OFFLINE" hint="No data is shown while the core is unreachable. Link a core token in Settings." />;
}

export function Gate<T>({ r, empty, children }: { r: Loaded<T[]>; empty: string; children: (d: T[]) => ReactNode }) {
  const s = useStatus();
  if (s !== "connected") return <Offline />;
  if (r.loading && !r.data) return <Empty text="LOADING" />;
  if (r.err) return <Empty tone="red" text="REQUEST FAILED" hint={r.err} />;
  if (!r.data || r.data.length === 0) return <Empty text={empty} />;
  return <>{children(r.data)}</>;
}

const RISK_LABEL: Record<RiskLevel, string> = { automatic: "AUTOMATIC", controlled: "CONTROLLED", critical: "CRITICAL" };

export function RiskBadge({ risk }: { risk: RiskLevel | undefined }) {
  if (!risk) return <span className="badge mono" aria-label="Risk unknown">RISK ?</span>;
  return (
    <span className={`badge mono risk-${risk}`} aria-label={`Risk ${RISK_LABEL[risk].toLowerCase()}`}>
      {RISK_LABEL[risk]}
    </span>
  );
}

export function Stat({ k, v, tone }: { k: string; v: ReactNode; tone?: "cyan" | "amber" | "red" }) {
  return (
    <>
      <span className="dim mono small">{k}</span>
      <span className={`mono ${tone ?? ""}`}>{v}</span>
    </>
  );
}
