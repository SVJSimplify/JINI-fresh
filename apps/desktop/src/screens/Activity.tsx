import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { client } from "../api";
import { Done } from "../components/Beside";
import { Blank, Dot, Gate, Page, Rows, RowText, Section, when, type Tone } from "../components/Page";
import { useAct, useRpc } from "../hooks";
import { isOpen, useJobs } from "../jobs";
import { sentence, toolWords } from "../words";

interface Act {
  id: number;
  at: number;
  what: string;
  detail: string;
  why?: string;
  who: "you" | "jini" | "background" | "agent";
  ok: boolean;
  allowed: "everyday" | "you" | "rule" | "refused" | "unanswered";
}
interface Undoable {
  id: number;
  at: number;
  what: string;
}

const ALLOWED: Record<Act["allowed"], string> = { everyday: "Everyday", you: "You said yes", rule: "Allowed by your rule", refused: "You said no, so it was not done", unanswered: "Nobody answered, so it was not done" };
const tone = (a: Act): Tone => (a.allowed === "refused" || a.allowed === "unanswered" ? "warn" : a.ok ? "ok" : "bad");
const NEWS = ["changed:activity", "message", "turn.finished", "permission.decided", "job.updated", "undo.changed", "automation.fired", "world.changed"];

function dayOf(ts: number): string {
  const diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : new Date(ts).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

export function Activity() {
  const [show, setShow] = useState("all");
  const r = useRpc(() => client.call<Act[]>("activity.list"), [], NEWS);
  const finished = (useJobs() ?? []).filter((j) => !isOpen(j)).slice(0, 6);
  return (
    <Page
      title="What Jini did"
      about="Each thing, what you had asked for, and why it was allowed. Everyday things need no question"
      actions={
        <SegmentedControl label="Show" size="sm" value={show} onChange={setShow}>
          <SegmentedControlItem value="all" label="Everything" />
          <SegmentedControlItem value="bad" label="Not done" />
        </SegmentedControl>
      }
    >
      {show === "all" && <Back />}
      {show === "all" && finished.length > 0 && (
        <Section title="Bigger jobs" about="Open one to see how Jini checked its own work" flush>
          <ul className="beside-list">
            {finished.map((j) => (
              <Done key={j.id} j={j} />
            ))}
          </ul>
        </Section>
      )}
      <Gate r={r} empty={<Blank title="Nothing yet" hint="As soon as Jini does something for you, it is listed here with the reason" />}>
        {(d) => <Days all={show === "bad" ? d.filter((a) => tone(a) !== "ok") : d} />}
      </Gate>
    </Page>
  );
}

/** Only what Jini can truly reverse. For anything else there is no button. */
function Back() {
  const act = useAct();
  const r = useRpc(() => client.call<Undoable[]>("undo.list"), [], ["undo.changed"]);
  const [all, setAll] = useState(false);
  if (!r.data?.length) return null;
  return (
    <Section title="Can be put back" about="Files Jini saved, its memory, settings, reminders and agents. What was sent or done in other apps cannot be undone" flush>
      <Rows items={all ? r.data : r.data.slice(0, 3)} id={(u) => String(u.id)}>
        {(u) => (
          <>
            <RowText title={u.what} meta={when(u.at)} />
            <Button label={`Put back: ${u.what}`} size="sm" clickAction={async () => void (await act(() => client.call("undo.run", { id: u.id }), "Put back").then(r.reload))}>
              Put back
            </Button>
          </>
        )}
      </Rows>
      {r.data.length > 3 && (
        <div className="more">
          <Button label={all ? "Show fewer" : `Show all ${r.data.length}`} size="sm" variant="ghost" onClick={() => setAll((x) => !x)} />
        </div>
      )}
    </Section>
  );
}

function Days({ all }: { all: Act[] }) {
  // One block for each thing the person asked for, newest first.
  const days = useMemo(() => {
    const out: { day: string; asks: { why: string; acts: Act[] }[] }[] = [];
    for (const a of all) {
      const day = dayOf(a.at);
      let d = out.at(-1);
      if (d?.day !== day) out.push((d = { day, asks: [] }));
      const why = a.why?.trim() ?? "";
      const last = d.asks.at(-1);
      if (last && last.why === why) last.acts.push(a);
      else d.asks.push({ why, acts: [a] });
    }
    return out;
  }, [all]);
  if (!days.length) return <Blank title="Nothing was refused and nothing failed" />;
  return (
    <>
      {days.map(({ day, asks }) => (
        <Section key={day} title={day} flush>
          {asks.map(({ why, acts }) => (
            <div key={acts[0]!.id} className="ask-block">
              <p>{why ? <>You asked: “{why.length > 160 ? `${why.slice(0, 160)}…` : why}”</> : acts[0]!.who === "you" ? "You did this in the app" : "By itself"}</p>
              <ol className="log-list">
                {acts.map((a) => (
                  <li key={a.id}>
                    <time>{new Date(a.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
                    <Dot tone={tone(a)} />
                    <div>
                      <p>{/^(ok|done)?\.?$/i.test(a.detail) ? toolWords(a.what) : sentence(a.detail)}</p>
                    </div>
                    <small>{!a.ok && (a.allowed === "everyday" || a.allowed === "you" || a.allowed === "rule") ? "Didn't work" : ALLOWED[a.allowed]}</small>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </Section>
      ))}
    </>
  );
}
