import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { client, type AuditEntry } from "../api";
import { Blank, Dot, Gate, Page, Section, type Tone } from "../components/Page";
import { useOnline, useRpc } from "../hooks";
import { sentence, toolWords } from "../words";

const TONE: Record<string, Tone> = { executed: "ok", approved: "ok", auto: "off", denied: "warn", failed: "bad" };
const WORD: Record<string, string> = { executed: "Done", approved: "You allowed it", auto: "Allowed by rule", denied: "Not allowed", failed: "Failed" };

/** Jini's own bookkeeping, not something it did for anyone. */
const HOUSEKEEPING = new Set(["chat.reply", "info", "todo_write", "skill", "result_query"]);

function dayOf(ts: number): string {
  const d = new Date(ts);
  const diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

export function Activity() {
  const online = useOnline();
  const [show, setShow] = useState("acts");
  const r = useRpc(() => client.call<AuditEntry[]>("audit.list", { limit: 300 }));
  return (
    <Page
      title="Activity"
      about="Every action Jini took or was refused"
      actions={
        <>
          <SegmentedControl label="Show" size="sm" value={show} onChange={setShow}>
            <SegmentedControlItem value="acts" label="Actions" />
            <SegmentedControlItem value="bad" label="Problems" />
            <SegmentedControlItem value="all" label="Everything" />
          </SegmentedControl>
          <Button label="Refresh" size="sm" variant="ghost" onClick={r.reload} isDisabled={!online} />
        </>
      }
    >
      <Gate r={r} empty={<Blank title="Nothing yet" hint="Actions show up here as they happen" />}>
        {(d) => <Log all={d} show={show} />}
      </Gate>
    </Page>
  );
}

function Log({ all, show }: { all: AuditEntry[]; show: string }) {
  const list = useMemo(() => {
    const quiet = (x: AuditEntry) => x.decision === "auto" || HOUSEKEEPING.has(x.action);
    return all.filter((x) => (show === "all" ? true : show === "bad" ? x.decision === "failed" || x.decision === "denied" : !quiet(x)));
  }, [all, show]);
  const top = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of all) if (x.decision === "executed" && !HOUSEKEEPING.has(x.action)) m.set(x.action, (m.get(x.action) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [all]);
  const days = useMemo(() => {
    const m = new Map<string, AuditEntry[]>();
    for (const x of list) {
      const k = dayOf(Number(x.ts));
      m.set(k, [...(m.get(k) ?? []), x]);
    }
    return [...m.entries()];
  }, [list]);

  return (
    <>
      {top.length > 1 && (
        <Section title="Used most">
          <ul className="ranked">
            {top.map(([k, n]) => (
              <li key={k}>
                <span>{toolWords(k)}</span>
                <i aria-hidden>
                  <b style={{ transform: `scaleX(${n / top[0]![1]})` }} />
                </i>
                <small>{n}</small>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!list.length && <Blank title={show === "bad" ? "No problems" : "No actions yet"} hint={show === "bad" ? "Nothing failed and nothing was refused" : "Only chat so far"} />}
      {days.map(([day, xs]) => (
        <Section key={day} title={day} flush>
          <ol className="log-list">
            {xs.map((x) => (
              <li key={x.id}>
                <time>{new Date(Number(x.ts)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
                <Dot tone={TONE[String(x.decision)] ?? "off"} />
                <div>
                  <strong>{toolWords(x.action)}</strong>
                  {x.detail && <p>{sentence(x.detail)}</p>}
                </div>
                <small>{WORD[String(x.decision)] ?? String(x.decision ?? "")}</small>
              </li>
            ))}
          </ol>
        </Section>
      ))}
    </>
  );
}
