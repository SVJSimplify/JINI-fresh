import { useId, useMemo, type Ref } from "react";
import raw from "../assets/brand/echo.svg?raw";

export type EchoMood = "idle" | "thinking" | "offline";

/** Where the lamp's spout is inside Echo's box, so smoke can start there. */
export const SPOUT: [number, number] = [0.678, 0.8];

// The drawing has two hooks, g.genie and g.eyes. Motion lives in app.css.
// It wears the person's colours: the drawing is the same, the paint comes from look.ts.
const BODY = raw
  .replace(/<metadata>[\s\S]*?<\/metadata>/, "")
  .replace(/stop-color="#B8FF9C"/gi, 'style="stop-color:var(--genie2)"')
  .replace(/stop-color="#(?:5BFF35|39FF14)"/gi, 'style="stop-color:var(--genie)"')
  .replace(/fill="none" stroke="#39FF14"/gi, 'fill="none" style="stroke:var(--genie)"')
  .replace(/fill="(#\w+)" stroke="#39FF14"/gi, 'fill="$1" style="stroke:var(--genie)"')
  .replace(/fill="#39FF14"/gi, 'style="fill:var(--genie)"');

/** Echo, Jini's mascot: a genie rising from the lamp. It breathes and blinks, and reads left to right while Jini works. */
export function Echo({ size = 96, mood = "idle", label, rise = false, ref }: { size?: number; mood?: EchoMood; label?: string; rise?: boolean; ref?: Ref<HTMLSpanElement> }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  // Gradient ids must be unique per instance, or two Echoes on one page share one paint.
  const svg = useMemo(() => BODY.replace(/id="(\w+)"/g, `id="$1${id}"`).replace(/url\(#(\w+)\)/g, `url(#$1${id})`), [id]);
  return (
    <span
      ref={ref}
      className={`echo echo-${mood}${rise ? " echo-rise" : ""}`}
      style={{ width: size, height: size * 1.2 }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
