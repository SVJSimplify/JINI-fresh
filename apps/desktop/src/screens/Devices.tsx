import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { client, type PairingStart } from "../api";
import { useCoreEvent, useRpc, useStatus } from "../hooks";
import { Empty, Gate, Offline, Panel } from "../components/ui";

function fmt(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "Never";
  const d = typeof v === "number" ? new Date(v) : new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

function Pairing({ p, onExpire }: { p: PairingStart; onExpire: () => void }) {
  const [img, setImg] = useState("");
  const [err, setErr] = useState("");
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((p.expiresAt - Date.now()) / 1000)));

  useEffect(() => {
    let live = true;
    setImg("");
    setErr("");
    QRCode.toDataURL(p.qr, { margin: 1, width: 240, errorCorrectionLevel: "M", color: { dark: "#04070d", light: "#cfefff" } })
      .then((u) => {
        if (live) setImg(u);
      })
      .catch((e: Error) => {
        if (live) setErr(e.message);
      });
    return () => {
      live = false;
    };
  }, [p.qr]);

  useEffect(() => {
    const tick = () => {
      const s = Math.max(0, Math.ceil((p.expiresAt - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) onExpire();
    };
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [p.expiresAt, onExpire]);

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");

  return (
    <div className="pair">
      <div className="qr trace">
        <i className="br tl" aria-hidden />
        <i className="br tr" aria-hidden />
        <i className="br bl" aria-hidden />
        <i className="br brr" aria-hidden />
        {img ? <img src={img} width={240} height={240} alt="Pairing QR code. Scan it with the Jini mobile app." /> : err ? <Empty tone="red" text="QR FAILED" hint={err} /> : <Empty text="Rendering…" />}
      </div>
      <div className="stack tight">
        <div className="mono small dim">Expires in</div>
        <div className={`count mono ${left <= 15 ? "amber" : "cy"}`} role="timer" aria-label={`Pairing code expires in ${left} seconds`}>
          {mm}:{ss}
        </div>
        <p className="dim small">Scan with the Jini mobile app. The code works once and then expires.</p>
      </div>
    </div>
  );
}

export function Devices() {
  const s = useStatus();
  const devs = useRpc(() => client.pairingDevices());
  const tun = useRpc(() => client.pairingTunnel());
  const [pair, setPair] = useState<PairingStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [revoking, setRevoking] = useState("");

  useCoreEvent((e) => {
    if (e.type === "tunnel.status") tun.reload();
    if (e.type === "device.paired") {
      tun.reload();
      devs.reload();
      setPair(null);
    }
  });

  useEffect(() => {
    if (s !== "connected") setPair(null);
  }, [s]);

  const start = async () => {
    setBusy(true);
    setErr("");
    try {
      const p = await client.pairingStart();
      if (typeof p.qr !== "string" || typeof p.expiresAt !== "number") throw new Error("malformed pairing response");
      setPair(p);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const expire = useCallback(() => setPair(null), []);

  const revoke = async (id: string) => {
    setRevoking(id);
    setErr("");
    try {
      await client.pairingRevoke(id);
      devs.reload();
    } catch (e) {
      setErr(`REVOKE FAILED: ${(e as Error).message}`);
    } finally {
      setRevoking("");
    }
  };

  return (
    <div className="stack">
      <Panel
        title="Pair a device"
        right={
          <button className="btn primary" onClick={() => void start()} disabled={s !== "connected" || busy}>
            {pair ? "NEW CODE" : "Start pairing…"}
          </button>
        }
      >
        {s !== "connected" ? <Offline /> : pair ? <Pairing p={pair} onExpire={expire} /> : <Empty text={busy ? "Requesting code" : "NO ACTIVE PAIRING"} hint="Start pairing to show a one-time QR code for the mobile app." />}
        {err && (
          <div className="err mono small" role="alert">
            {err}
          </div>
        )}
      </Panel>

      <Panel title="Tunnel address">
        {s !== "connected" ? (
          <Offline />
        ) : tun.data ? (
          <div className="stack tight">
            <div className={`mono small ${tun.data.state === "up" ? "cy" : tun.data.state === "unavailable" ? "err" : "amber"}`}>STATUS {tun.data.state.toUpperCase()}</div>
            <div className="mono small">{tun.data.url ?? "NO ADDRESS YET. START PAIRING TO OPEN THE TUNNEL."}</div>
            {tun.data.error && <div className="mono small err">{tun.data.error}</div>}
            {tun.data.changed && (
              <div className="amber mono small" role="alert">
                Address changed since your phones paired. each phone must scan a new QR code.
              </div>
            )}
          </div>
        ) : (
          <Empty text="Tunnel status unavailable" />
        )}
      </Panel>

      <Panel
        title="Paired devices"
        right={
          <button className="btn" onClick={devs.reload} disabled={s !== "connected"}>
            Refresh
          </button>
        }
      >
        <Gate r={devs} empty="NO DEVICES PAIRED">
          {(d) => (
            <div className="tblw">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Paired</th>
                    <th>Last seen</th>
                    <th>
                      <span className="sr">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.map((x) => (
                    <tr key={x.id}>
                      <td>{x.name}</td>
                      <td className="mono small">{fmt(x.pairedAt)}</td>
                      <td className="mono small">{fmt(x.lastSeen)}</td>
                      <td>
                        <button className="btn danger" onClick={() => void revoke(x.id)} disabled={revoking !== ""} aria-label={`Revoke ${x.name}`}>
                          {revoking === x.id ? "..." : "Revoke"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Gate>
      </Panel>
    </div>
  );
}
