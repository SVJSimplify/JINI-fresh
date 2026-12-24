import { useState } from "react";
import { motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { Check, ChevronRight, Minus, X } from "lucide-react";
import { useAct } from "../hooks";
import { isMission } from "../hud/crew";
import { watch } from "../hud/watching";
import { count, isOpen, itemsOf, jobWord, stepWord, stopJob, tellJob, wantJob, type Job } from "../jobs";
import { go } from "../nav";
import { ease } from "./Page";
import { Steps } from "./Steps";
import { t } from "../look";

/** A job, small, above the message box. The chat goes on underneath. */
export function JobCard({ job, folded }: { job: Job; folded?: boolean }) {
  const act = useAct();
  const [open, setOpen] = useState(!folded);
  const { done, all } = count(job);
  const now = job.steps.find((s) => s.state === "doing");
  const planned = job.steps.length > 1;
  return (
    <motion.section className={`plan job job-${job.state}`} aria-label={`In the background: ${job.goal}`} layout="position" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: t(0.48), ease }}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronRight size={15} className={open ? "turned" : ""} aria-hidden />
        <span>{job.goal}</span>
        <small>{job.state === "working" && planned ? `${done} of ${all}` : job.state === "waiting" ? (job.asks ? "Asks you" : "Waiting") : jobWord(job)}</small>
        {planned && (
          <i className="plan-bar" aria-hidden>
            <b style={{ transform: `scaleX(${all ? done / all : 0})` }} />
          </i>
        )}
      </button>
      {open && (
        <div className="job-in">
          {job.waits && <p className="job-waits">{job.waits}</p>}
          {planned ? (
            <ol>
              {job.steps.map((s) => (
                <li key={s.id} className={`todo job-step-${s.replaced ? "skipped" : s.state}`}>
                  <span aria-label={stepWord(s)}>{s.state === "done" ? <Check size={12} strokeWidth={2.6} /> : s.state === "failed" ? <X size={12} strokeWidth={2.6} /> : s.state === "skipped" ? <Minus size={12} strokeWidth={2.6} /> : null}</span>
                  <div className="todo-text">
                    {s.text}
                    {s.who !== "Jini" && <small>{s.who}</small>}
                    {(s.tools.length > 0 || !!s.asides?.length) && <Steps items={itemsOf(s)} live={s.state === "doing"} since={s.tools[0]?.startedAt} small />}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            now && <div className="job-steps"><Steps items={itemsOf(now)} live since={job.createdAt} small /></div>
          )}
          <div className="job-acts">
            {job.draft && <Button label="Start" size="sm" variant="primary" onClick={() => void act(() => tellJob(job.id, "yes"))} />}
            {job.waits?.includes("mouse and keyboard") && <Button label="Go ahead" size="sm" onClick={() => void act(() => tellJob(job.id, "go ahead"))} />}
            {isOpen(job) && <Button label={job.draft ? "Leave it" : "Stop"} size="sm" variant="ghost" onClick={() => void act(() => stopJob(job.id))} />}
            {isMission(job) && <Button className="job-watch" label="Watch it" size="sm" variant="ghost" onClick={() => (watch(job.id), go("home"))} />}
            {planned && (
              <Button
                label="See the plan"
                size="sm"
                variant="ghost"
                onClick={() => {
                  wantJob(job.id);
                  go("visual");
                }}
              />
            )}
          </div>
        </div>
      )}
    </motion.section>
  );
}
