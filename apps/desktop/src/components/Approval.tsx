import { useEffect, useRef, useState } from "react";
import { client, type PermissionRequest } from "../api";
import { useStatus } from "../hooks";
import { getPrefs } from "../prefs";
import { voice } from "../voice";
import { RiskBadge } from "./ui";

function summary(p: Record<string, unknown>): string {
  try {
    const s = JSON.stringify(p, null, 2);
    return s.length > 700 ? `${s.slice(0, 700)}\n...` : s;
  } catch {
    return "";
  }
}

export function Approval({ req, more, drop }: { req: PermissionRequest; more: number; drop: (id: string) => void }) {
  const status = useStatus();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const deny = useRef<HTMLButtonElement>(null);
  const approve = useRef<HTMLButtonElement>(null);
  const live = status === "connected";

  useEffect(() => {
    setErr("");
    setBusy(false);
    deny.current?.focus();
    const a = getPrefs().address;
    voice.speak(`${a}, approval required. ${req.action.description}. Approve or deny?`);
    return () => voice.cancelSpeech();
  }, [req.id, req.action.description]);

  const respond = async (approved: boolean) => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await client.permissionRespond({ requestId: req.id, approved });
      drop(req.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const first = deny.current;
    const last = approve.current;
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const params = summary(req.action.params);

  return (
    <div className="approval" role="alertdialog" aria-modal="true" aria-labelledby="ap-t" aria-describedby="ap-d" onKeyDown={trap}>
      <div className="ap-card trace">
        <i className="br tl" aria-hidden />
        <i className="br tr" aria-hidden />
        <i className="br bl" aria-hidden />
        <i className="br brr" aria-hidden />
        <div className="ap-top mono">
          <span id="ap-t">AUTHORIZATION REQUIRED</span>
          <RiskBadge risk={req.risk} />
        </div>
        <p id="ap-d" className="ap-desc">
          {req.action.description}
        </p>
        <div className="kv ap-kv">
          <span className="dim mono small">ACTOR</span>
          <span className="mono">{req.actor}</span>
          <span className="dim mono small">ACTION</span>
          <span className="mono">{req.action.type}</span>
        </div>
        {params && params !== "{}" && <pre className="ap-pre mono small">{params}</pre>}
        {!live && <div className="mono small ap-warn">LINK LOST. Reconnect to respond.</div>}
        {err && <div className="mono small ap-warn">RESPONSE FAILED: {err}</div>}
        <div className="ap-btns">
          <button ref={deny} className="btn big deny" onClick={() => void respond(false)} disabled={busy || !live}>
            DENY
          </button>
          <button ref={approve} className="btn big go" onClick={() => void respond(true)} disabled={busy || !live}>
            APPROVE
          </button>
        </div>
        {more > 0 && <div className="mono small dim ap-more">{more} MORE PENDING</div>}
      </div>
    </div>
  );
}
