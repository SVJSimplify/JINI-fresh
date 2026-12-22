import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@astryxdesign/core/Button";
import { client, type PairingStart } from "../api";
import { Blank, Dot, Gate, Offline, Page, Rows, RowText, Section, Sure, when } from "../components/Page";
import { plain, useAct, useCoreEvent, useOnline, useRpc } from "../hooks";

function Code({ p, onExpire }: { p: PairingStart; onExpire: () => void }) {
  const [img, setImg] = useState("");
  const [err, setErr] = useState("");
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((p.expiresAt - Date.now()) / 1000)));
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(p.qr, { margin: 0, width: 480, errorCorrectionLevel: "M", color: { dark: "#0c0d0d", light: "#ecefec" } }).then(
      (u) => live && setImg(u),
      (e) => live && setErr(plain(e))
    );
    return () => {
      live = false;
    };
  }, [p.qr]);
  useEffect(() => {
    const t = window.setInterval(() => {
      const s = Math.max(0, Math.ceil((p.expiresAt - Date.now()) / 1000));
      setLeft(s);
      if (!s) onExpire();
    }, 500);
    return () => window.clearInterval(t);
  }, [p.expiresAt, onExpire]);
  if (err) return <Blank tone="bad" title="The code could not be drawn" hint={err} />;
  return (
    <div className="pair">
      <div className="qr">{img && <img src={img} width={220} height={220} alt="Pairing code for the Jini phone app" />}</div>
      <div>
        <strong role="timer" className={left <= 15 ? "soon" : ""}>
          {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
        </strong>
        <p>Open Jini on your phone and scan this. It works once, for one phone.</p>
      </div>
    </div>
  );
}

export function Devices() {
  const online = useOnline();
  const act = useAct();
  const devs = useRpc(() => client.pairingDevices());
  const tun = useRpc(() => client.pairingTunnel());
  const [pair, setPair] = useState<PairingStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useCoreEvent((e) => {
    if (e.type === "tunnel.status") tun.reload();
    if (e.type === "device.paired" || e.type === "device.revoked") {
      devs.reload();
      tun.reload();
      if (e.type === "device.paired") setPair(null);
    }
  });
  useEffect(() => {
    if (!online) setPair(null);
  }, [online]);
  const expire = useCallback(() => setPair(null), []);
  const start = async () => {
    setBusy(true);
    setErr("");
    try {
      setPair(await client.pairingStart());
    } catch (e) {
      setErr(plain(e));
    }
    setBusy(false);
  };
  const t = tun.data;
  return (
    <Page title="Phone" about="Use Jini from your Android phone, wherever you are" actions={t && <Dot tone={t.state === "up" ? "live" : t.state === "starting" ? "warn" : "off"}>{t.state === "up" ? "Reachable" : t.state === "starting" ? "Connecting" : "Not reachable"}</Dot>}>
      {t?.changed && <p className="care">Jini's address has changed since your phones were paired. Scan a new code with each phone.</p>}
      <Section title="Pair a phone" actions={<Button label={pair ? "New code" : "Show a code"} size="sm" variant={pair ? "secondary" : "primary"} onClick={() => void start()} isLoading={busy} isDisabled={!online} />}>
        {!online ? <Offline /> : pair ? <Code key={pair.qr} p={pair} onExpire={expire} /> : <Blank tone={err ? "bad" : undefined} title={err ? "Pairing didn't start" : busy ? "Opening a private tunnel" : "No code showing"} hint={err || (busy ? "This can take up to half a minute" : "Each code works once and runs out by itself")} />}
      </Section>
      <Section title="Paired phones" about="Phones can chat and see tasks. Installing things and changing permissions stays on this PC" flush>
        <Gate r={devs} empty={<Blank title="No phones paired" />}>
          {(d) => (
            <Rows items={d} id={(x) => x.id}>
              {(x) => (
                <>
                  <RowText title={x.name} meta={`Paired ${when(x.pairedAt)}. Last seen ${when(x.lastSeen)}`} />
                  <Sure label={`Unpair ${x.name}`} action="Unpair" title={`Unpair ${x.name}?`} description="It loses access straight away. To use it again, scan a new code." onYes={() => act(() => client.pairingRevoke(x.id), `${x.name} is unpaired`).then(devs.reload)} />
                </>
              )}
            </Rows>
          )}
        </Gate>
      </Section>
    </Page>
  );
}
