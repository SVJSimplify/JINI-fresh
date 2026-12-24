import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { Hand, ShieldAlert, SquareTerminal } from "lucide-react";
import { client, type PermissionRequest } from "../api";
import { plain, useOnline } from "../hooks";
import { scheduleWords, sentence } from "../words";
import { ease } from "./Page";
import { t } from "../look";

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
export function Approval({ queue, drop, docked }: { queue: PermissionRequest[]; drop: (id: string) => void; docked?: boolean }) {
  const now = queue[0];
  return <AnimatePresence>{now && <Card key={now.id} req={now} more={queue.length - 1} drop={drop} docked={docked} />}</AnimatePresence>;
}

function Card({ req, more, drop, docked }: { req: PermissionRequest; more: number; drop: (id: string) => void; docked?: boolean }) {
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
      else if (always) toast({ body: `Always allowed: ${req.remember ?? nice(req.action.type)}. You can take it back in Settings`, isAutoHide: true });
      drop(id);
    } catch (e) {
      toast({ body: plain(e), type: "error", isAutoHide: true });
      setBusy("");
    }
  };

  const critical = req.risk === "critical";
  const p = req.action.params ?? {};
  const command = req.action.type === "run_command" && typeof p.command === "string" ? p.command : undefined;
  const facts = Object.entries(p).filter(([k, v]) => !SKIP.has(k) && v !== undefined && v !== null && v !== "" && typeof v !== "boolean");
  const [head, ...lines] = sentence(req.action.description).split("\n");
  const why = lines.find((l) => /^I ask about this one/.test(l));
  const rest = command ? [] : lines.filter((l) => l !== why);
  const title = command ? head!.replace(/^Run this command:? ?/, "") || "Run a command" : head!;
  const off = !armed || !online || !!busy;
  const can = req.canRemember !== false && !critical;
  return (
    <motion.section
      className={`ask-card${critical ? " ask-critical" : ""}${docked ? " ask-docked" : ""}`}
      role="region"
      aria-label="Jini needs your OK"
      initial={{ opacity: 0, y: docked ? 14 : 0, x: docked ? 0 : 24 }}
      animate={{ opacity: 1, y: 0, x: 0 }}
      exit={{ opacity: 0, y: docked ? 8 : 0, x: docked ? 0 : 24 }}
      transition={{ duration: t(0.41), ease }}
    >
      <header aria-live="polite">
        <small>
          {critical ? <ShieldAlert size={14} aria-hidden /> : command ? <SquareTerminal size={14} aria-hidden /> : <Hand size={14} aria-hidden />}
          {command ? "Jini wants to run a command" : "Jini asks first"}
        </small>
        {more > 0 && <small>{more} more after this</small>}
      </header>
      <h2>{title}</h2>
      {command && (
        <figure className="box">
          <pre>{command}</pre>
          {typeof p.folder === "string" && <figcaption>In {p.folder}</figcaption>}
        </figure>
      )}
      {rest.length > 0 && <p className="ask-more">{rest.join("\n")}</p>}
      {!command && !lines.length && facts.length > 0 && (
        <dl>
          {facts.slice(0, 6).map(([k, v]) => (
            <div key={k}>
              <dt>{LABEL[k] ?? nice(k)}</dt>
              <dd>{show(v).slice(0, 600)}</dd>
            </div>
          ))}
        </dl>
      )}
      {why && <p className="ask-care">{why.replace(/^I ask about this one( every time)? because/, "I ask$1 because").replace(/ Window: .*$/, "")}</p>}
      {critical && !why && <p className="ask-care">It touches passwords or security settings. Say yes only if you asked for it.</p>}
      {!online && <p className="ask-care">The connection dropped. You can answer once it is back.</p>}
      <footer>
        {can && <p title={req.remember}>Always allow covers {req.remember ?? nice(req.action.type)}</p>}
        <div>
          <Button label="Don't allow" variant="ghost" size="sm" onClick={() => void answer(false)} isDisabled={off} isLoading={busy === "no"} />
          {can && <Button label="Always allow" size="sm" onClick={() => void answer(true, true)} isDisabled={off} isLoading={busy === "always"} />}
          <Button label={can ? "Allow once" : "Allow"} size="sm" variant={critical ? "destructive" : "primary"} onClick={() => void answer(true)} isDisabled={off} isLoading={busy === "yes"} />
        </div>
      </footer>
    </motion.section>
  );
}
