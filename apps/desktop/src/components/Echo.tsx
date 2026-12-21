import { useEffect, useId, useMemo, useRef, useState } from "react";
import raw from "../assets/brand/echo.svg?raw";

export type EchoMood = "idle" | "thinking" | "listening" | "offline";

// The still drawing has two hooks, g.genie and g.eyes. Motion lives in magic.css so it
// can follow Jini's state and respect reduced motion in one place.
const BODY = raw.replace(/<metadata>[\s\S]*?<\/metadata>/, "");

/**
 * Echo, Jini's mascot: a genie rising from the lamp. It floats and blinks, scans with
 * its eyes while thinking, and rises with a short glitch when Jini wakes to listen.
 */
export function Echo({ size = 96, mood = "idle", label, wake = false }: { size?: number; mood?: EchoMood; label?: string; wake?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  // Gradient ids must be unique per instance, or two Echoes on one page share one paint.
  const svg = useMemo(() => BODY.replace(/id="(\w+)"/g, `id="$1${id}"`).replace(/url\(#(\w+)\)/g, `url(#$1${id})`), [id]);
  const [waking, setWaking] = useState(wake);
  const prev = useRef(mood);
  useEffect(() => {
    if (waking) {
      const t = setTimeout(() => setWaking(false), 1600);
      return () => clearTimeout(t);
    }
  }, [waking]);
  useEffect(() => {
    if (mood === "listening" && prev.current !== "listening") setWaking(true);
    prev.current = mood;
  }, [mood]);
  return (
    <span
      className={`echo echo-${mood} ${waking ? "echo-wake" : ""}`}
      style={{ width: size, height: size * 1.2 }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
