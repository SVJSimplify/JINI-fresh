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
  return <Empty tone="amber" text="Core offline" hint="No data is shown while the core is unreachable. Link a core token in Settings." />;
}

export function Gate<T>({ r, empty, children }: { r: Loaded<T[]>; empty: string; children: (d: T[]) => ReactNode }) {
  const s = useStatus();
  if (s !== "connected") return <Offline />;
  if (r.loading && !r.data) return <Empty text="Loading…" />;
  if (r.err) return <Empty tone="red" text="Request failed" hint={r.err} />;
  if (!r.data || r.data.length === 0) return <Empty text={empty} />;
  return <>{children(r.data)}</>;
}

const RISK_LABEL: Record<string, string> = { automatic: "Automatic", controlled: "Asks first", critical: "Critical", low: "Low risk", medium: "Medium risk", high: "High risk" };
const RISK_CLASS: Record<string, string> = { automatic: "automatic", low: "automatic", controlled: "controlled", medium: "controlled", critical: "critical", high: "critical" };

/** Accepts a permission level ("controlled") or a capability risk object ({ level: "medium" }). */
export function RiskBadge({ risk }: { risk: RiskLevel | { level?: string } | string | undefined }) {
  const key = typeof risk === "string" ? risk : risk && typeof risk === "object" && typeof risk.level === "string" ? risk.level : "";
  const label = RISK_LABEL[key];
  if (!label) return <span className="badge">Risk unknown</span>;
  return (
    <span className={`badge risk-${RISK_CLASS[key]}`} aria-label={label}>
      {label}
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
