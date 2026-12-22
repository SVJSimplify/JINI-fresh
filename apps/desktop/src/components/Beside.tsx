import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight } from "lucide-react";
import { client } from "../api";
import { useRpc } from "../hooks";
import { isOpen, jobWord, useJobs, wantJob, type Job } from "../jobs";
import { go } from "../nav";
import { JobCard } from "./Jobs";
import { Dot, ease, when } from "./Page";

const DAY = 86400000;

/** What is going on next to the talk: running work, what comes up, and what got done, with the proof. */
export function useBeside() {
  const jobs = useJobs() ?? [];
  const autos = useRpc(() => client.automations(), [], ["automation.created", "automation.fired", "world.changed", "undo.changed"]);
  const running = jobs.filter(isOpen);
  const done = jobs.filter((j) => !isOpen(j) && Date.now() - j.updatedAt < 2 * DAY).slice(0, 4);
  const next = (autos.data ?? [])
    .filter((a) => a.enabled && a.nextRun)
    .sort((a, b) => Number(a.nextRun) - Number(b.nextRun))
    .slice(0, 3);
  return { running, done, next, any: running.length + done.length + next.length > 0 };
}

export function Beside({ running, done, next }: ReturnType<typeof useBeside>) {
  return (
    <aside className="beside" aria-label="Going on now">
      {running.length > 0 && (
        <section aria-label="Working on">
          <h2>Working on</h2>
          <AnimatePresence initial={false}>
            {running.map((j, i) => (
              <JobCard key={j.id} job={j} folded={i > 0 || !!j.loose} />
            ))}
          </AnimatePresence>
        </section>
      )}
      {next.length > 0 && (
        <section aria-label="Coming up">
          <h2>Coming up</h2>
          <ul className="beside-list">
            {next.map((a) => (
              <li key={a.id}>
                <button onClick={() => go("tasks")}>
                  <span>{a.name}</span>
                  <small>{when(a.nextRun as number)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {done.length > 0 && (
        <section aria-label="Done lately">
          <h2>Done lately</h2>
          <ul className="beside-list">
            {done.map((j) => (
              <Done key={j.id} j={j} />
            ))}
          </ul>
        </section>
      )}
      <button className="link beside-more" onClick={() => go("activity")}>
        Everything Jini did
      </button>
    </aside>
  );
}

export function Done({ j }: { j: Job }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Dot tone={j.state === "done" ? "ok" : j.state === "partly" ? "warn" : j.state === "stopped" ? "off" : "bad"} />
        <span>{j.goal}</span>
        <ChevronRight size={14} className={open ? "turned" : ""} aria-hidden />
      </button>
      {open && (
        <motion.div className="proof" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease }}>
          <small>
            {jobWord(j)}, {when(j.updatedAt)}
          </small>
          {j.evidence && (
            <p>
              <b>How Jini checked: </b>
              {j.evidence}
            </p>
          )}
          {!j.evidence && j.state === "done" && <p>There was nothing to check it against</p>}
          <button
            className="link"
            onClick={() => {
              wantJob(j.id);
              go("visual");
            }}
          >
            See each step
          </button>
        </motion.div>
      )}
    </li>
  );
}
