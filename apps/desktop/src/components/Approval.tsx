import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { useToast } from "@astryxdesign/core/Toast";
import { client, type PermissionRequest } from "../api";
import { plain, useOnline } from "../hooks";
import { scheduleWords, sentence } from "../words";

/** Long enough that a double click on one question cannot answer the next. */
const ARM_MS = 450;

const LABEL: Record<string, string> = { url: "Address", query: "Search", app: "App", keys: "Keys", text: "Text", title: "Window", process: "Program", name: "Name", path: "Path", command: "Command", args: "Arguments", task: "Task", source: "From", version: "Version", publisher: "By", schedule: "When" };
const SKIP = new Set(["handle", "pid", "cmd", "kind", "id"]);

const show = (v: unknown): string => (typeof v === "string" ? v : (scheduleWords(v) ?? (Array.isArray(v) ? v.map(show).join(", ") : JSON.stringify(v, null, 1))));
const nice = (type: string) => type.replace(/^(desktop|browser|mcp)[._]/, "").replace(/[._]/g, " ");

export function Approval({ queue, drop }: { queue: PermissionRequest[]; drop: (id: string) => void }) {
  const online = useOnline();
  const toast = useToast();
  const now = queue[0];
  // The last question stays drawn while the dialog closes.
  const last = useRef<PermissionRequest | undefined>(undefined);
  if (now) last.current = now;
  const req = now ?? last.current;
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState<"" | "yes" | "always" | "no">("");
  const deny = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!now) return;
    setArmed(false);
    setBusy("");
    const t = window.setTimeout(() => {
      setArmed(true);
      deny.current?.focus();
    }, ARM_MS);
    return () => window.clearTimeout(t);
  }, [now?.id]);

  const answer = async (approved: boolean, always = false) => {
    if (!now || !armed || busy) return;
    setBusy(approved ? (always ? "always" : "yes") : "no");
    try {
      const { id } = now;
      // The core answers false when the question has already expired.
      if ((await client.permissionRespond({ requestId: id, approved, always })) as unknown === false) toast({ body: "That question had already timed out, so nothing was done" });
      drop(id);
    } catch (e) {
      toast({ body: plain(e), type: "error", isAutoHide: true });
      setBusy("");
    }
  };

  if (!req) return null;
  const critical = req.risk === "critical";
  const facts = Object.entries(req.action.params ?? {}).filter(([k, v]) => !SKIP.has(k) && v !== undefined && v !== null && v !== "" && typeof v !== "boolean");
  const [head, ...rest] = sentence(req.action.description).split("\n");
  const off = !armed || !online || !!busy;
  return (
    <Dialog isOpen={!!now} onOpenChange={() => undefined} purpose="required" width={520} aria-label="Jini needs your OK">
      <DialogHeader title={critical ? "This one needs care" : "Can I do this?"} subtitle={queue.length > 1 ? `${queue.length - 1} more after this` : undefined} />
      <div className="ask" key={req.id}>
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
          <Button ref={deny} label="No" onClick={() => void answer(false)} isDisabled={off} isLoading={busy === "no"} />
          {req.canRemember !== false && !critical && <Button label={`Always allow ${nice(req.action.type)}`} variant="ghost" onClick={() => void answer(true, true)} isDisabled={off} isLoading={busy === "always"} />}
          <Button label="Yes, do it" variant={critical ? "destructive" : "primary"} onClick={() => void answer(true)} isDisabled={off} isLoading={busy === "yes"} />
        </div>
      </div>
    </Dialog>
  );
}
