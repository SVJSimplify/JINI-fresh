import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { client } from "../api";
import { ease } from "../components/Page";
import { t } from "../look";
import { Panorama } from "./panorama";
import type { Street } from "./useGlobe";

/** A photo from the street in front of the globe: all around it can be looked about in, and one can drive on from it. */
export function StreetView({ s }: { s: Street }) {
  const box = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const round = useRef<Panorama>(undefined);
  const p = s.photo;
  const [picture, setPicture] = useState<{ id: string; url: string; round: boolean; way?: number }>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => void client.call("globe.street", { what: "off" }).catch(() => undefined), []);

  useEffect(() => {
    if (!p) return void setPicture(undefined);
    let live = true;
    void client.call<string>("globe.photo", { id: p.id }, 30_000).then((url) => live && setPicture({ id: p.id, url, round: p.round, way: p.way }), (e: Error) => live && setNote(e.message));
    return () => void (live = false);
  }, [p?.id]);
  useEffect(() => {
    if (!picture?.round || !canvas.current) return;
    let live = true;
    const i = new Image();
    i.onload = () => {
      if (!live) return;
      try {
        round.current ??= new Panorama(canvas.current!);
        round.current.show(i, picture.way);
      } catch {
        // Without 3D it is still a picture, only unrolled.
        setPicture({ ...picture, round: false });
      }
    };
    i.src = picture.url;
    return () => void (live = false);
  }, [picture]);
  useEffect(() => () => round.current?.close(), []);

  const step = useCallback(async (by: 1 | -1) => {
    setBusy(true);
    setNote("");
    try {
      if (!(await client.call<boolean>("globe.street", { what: "step", by }, 40_000))) setNote(by > 0 ? "The drive ends here" : "The drive starts here");
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") void step(1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") void step(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, step]);

  const google = () => void client.call("link.open", { url: s.google });
  return (
    <motion.section ref={box} tabIndex={-1} className="street" aria-label={`The street at ${s.name}`} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: t(0.4), ease }}>
      {p ? (
        <>
          <canvas ref={canvas} hidden={!picture?.round} onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => e.buttons & 1 && round.current?.turn(e.movementX, e.movementY)} onWheel={(e) => round.current?.zoom(Math.exp(e.deltaY * 0.001))} />
          {picture && !picture.round && <img key={picture.id} src={picture.url} alt={`The street at ${s.name}`} />}
          {!picture && <p className="street-wait">{note || "Getting the photo"}</p>}
          <button className="street-go street-back" onClick={() => void step(-1)} disabled={busy} aria-label="Back along the drive" title="Back"><ChevronLeft size={24} /></button>
          <button className="street-go street-on" onClick={() => void step(1)} disabled={busy} aria-label="On along the drive" title="On"><ChevronRight size={24} /></button>
        </>
      ) : (
        <div className="street-none">
          <b>No free photo of this street yet</b>
          <p>Photos here come from people who drove past and shared them. Google may have one.</p>
          <button className="shop-btn" onClick={google}><ExternalLink size={15} aria-hidden /> Open Google Street View</button>
        </div>
      )}
      <header>
        <div>
          <b>{s.name}</b>
          {p && <p>{[p.taken && new Date(p.taken).toLocaleDateString("en-GB", { month: "long", year: "numeric" }), `© ${p.by ? `${p.by}, ` : ""}${p.from} contributors`, p.licence].filter(Boolean).join(", ")}</p>}
        </div>
        {p && <button className="shop-btn" onClick={google} title="Opens in your browser"><ExternalLink size={15} aria-hidden /> Google Street View</button>}
        <button className="shop-btn shop-icon" onClick={close} aria-label="Back to the map" title="Back to the map"><X size={17} /></button>
      </header>
      {note && picture && <p className="street-note" role="status">{note}</p>}
    </motion.section>
  );
}
