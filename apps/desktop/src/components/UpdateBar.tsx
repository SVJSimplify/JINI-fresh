import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { useUpdater } from "../update";
import { ease } from "./Page";

export function UpdateBar() {
  const { state, install, dismiss } = useUpdater();
  const pct = state.kind === "downloading" ? state.percent : null;
  return (
    <AnimatePresence>
      {state.kind !== "idle" && (
        <motion.div className="update" role={state.kind === "error" ? "alert" : "status"} initial={{ y: "-100%" }} animate={{ y: 0 }} exit={{ y: "-100%" }} transition={{ duration: 0.3, ease }}>
          <span>
            {state.kind === "available" && `Jini ${state.version} is ready to install`}
            {state.kind === "downloading" && `Downloading Jini ${state.version}${pct === null ? "" : `, ${pct}%`}`}
            {state.kind === "installing" && `Installing Jini ${state.version}. It will reopen by itself`}
            {state.kind === "error" && state.message}
          </span>
          {state.kind === "available" && <Button label="Update now" size="sm" variant="primary" onClick={install} />}
          {(state.kind === "available" || state.kind === "error") && <Button label={state.kind === "error" ? "Close" : "Later"} size="sm" variant="ghost" onClick={dismiss} />}
          {pct !== null && <i style={{ transform: `scaleX(${pct / 100})` }} />}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
