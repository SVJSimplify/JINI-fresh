import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { client, type PermissionRequest } from "../api";
import { plain, useOnline } from "../hooks";
import { scheduleWords, sentence } from "../words";
import { ease } from "./Page";

/** Long enough that a double click on one question cannot answer the next. */
const ARM_MS = 450;

const LABEL: Record<string, string> = { url: "Address", query: "Search", app: "App", keys: "Keys", text: "Text", title: "Window", process: "Program", name: "Name", path: "Path", command: "Command", args: "Arguments", task: "Task", source: "From", version: "Version", publisher: "By", schedule: "When" };
const SKIP = new Set(["handle", "pid", "cmd", "kind", "id"]);

const show = (v: unknown): string => (typeof v === "string" ? v : (scheduleWords(v) ?? (Array.isArray(v) ? v.map(show).join(", ") : JSON.stringify(v, null, 1))));
const nice = (type: string) => type.replace(/^(desktop|browser|mcp)[._]/, "").replace(/[._]/g, " ");

/**
 * Questions come as a card in the corner. It never takes the keyboard or covers the chat, so the
 * person can finish what they were typing and answer when they like.
 */
export function Approval({ queue, drop }: { queue: PermissionRequest[]; drop: (id: string) => void }) {
  const now = queue[0];
  return <AnimatePresence>{now && <Card key={now.id} req={now} more={queue.length - 1} drop={drop} />}</AnimatePresence>;
}

function Card({ req, more, drop }: { req: PermissionRequest; more: number; drop: (id: string) => void }) {
  const online = useOnline();
  const toast = useToast();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState<"" | "yes" | "always" | "no">("");

  useEffect(() => {
    const t = window.setTimeout(() => setArmed(true), ARM_MS);
    return () => window.clearTimeout(t);
  }, []);

  const answer = async (approved: boolean, always = false) => {
    if (!armed || busy) return;
    setBusy(approved ? (always ? "always" : "yes") : "no");
    try {
      const { id } = req;
      // The core answers false when the question has already expired.
      if ((await client.permissionRespond({ requestId: id, approved, always })) as unknown === false) toast({ body: "That question had already timed out, so nothing was done" });
      drop(id);
    } catch (e) {
      toast({ body: plain(e), type: "error", isAutoHide: true });
      setBusy("");
    }
  };

  const critical = req.risk === "critical";
  const facts = Object.entries(req.action.params ?? {}).filter(([k, v]) => !SKIP.has(k) && v !== undefined && v !== null && v !== "" && typeof v !== "boolean");
  const [head, ...rest] = sentence(req.action.description).split("\n");
  const off = !armed || !online || !!busy;
  return (
    <motion.section className={`ask-card${critical ? " ask-critical" : ""}`} role="region" aria-label="Jini needs your OK" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.26, ease }}>
      <header aria-live="polite">
        <h2>{critical ? "This one needs care" : "Can I do this?"}</h2>
        {more > 0 && <small>{more} more after this</small>}
      </header>
      <div className="ask">
        <p className="ask-what">{head}</p>
        {rest.length > 0 && <pre>{rest.join("\n")}</pre>}
        {!rest.length && facts.length > 0 && (
          <dl>
            {facts.slice(0, 6).map(([k, v]) => (
              <div key={k}>
                <dt>{LABEL[k] ?? nice(k)}</dt>
                <dd>{show(v).slice(0, 600)}</dd>
              </div>
            ))}
          </dl>
        )}
        {critical && <p className="ask-care">It touches passwords or security settings. Say yes only if you asked for it.</p>}
        {!online && <p className="ask-care">The connection dropped. You can answer once it is back.</p>}
        <div className="dialog-acts">
          <Button label="No" onClick={() => void answer(false)} isDisabled={off} isLoading={busy === "no"} />
          {req.canRemember !== false && !critical && <Button label={`Always allow ${nice(req.action.type)}`} variant="ghost" onClick={() => void answer(true, true)} isDisabled={off} isLoading={busy === "always"} />}
          <Button label="Yes, do it" variant={critical ? "destructive" : "primary"} onClick={() => void answer(true)} isDisabled={off} isLoading={busy === "yes"} />
        </div>
      </div>
    </motion.section>
  );
}
