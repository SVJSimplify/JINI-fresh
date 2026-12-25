import { useEffect, useRef } from "react";
import { go } from "../nav";
import { useGlobe } from "./useGlobe";

/** The globe beside the genie, while something is told about the world. A press opens the big one. */
export function GlobeCard() {
  const [canvas, over] = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const g = useGlobe(canvas, over, { small: true });
  useEffect(() => {
    if (!g.ready) return;
    const c = canvas.current!;
    const fit = () => g.stage.current?.resize(c.clientWidth, c.clientHeight, 0);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, [g.ready]);
  return (
    <div className="globe-card">
      <canvas ref={canvas} aria-label="The world right now" />
      <canvas ref={over} aria-hidden />
      <button className="card-from" onClick={() => go("globe")}>Open the globe</button>
    </div>
  );
}
