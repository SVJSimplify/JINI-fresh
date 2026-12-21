import { statusLabel } from "../api";
import { useClock, useStatus } from "../hooks";
import { toggleFullscreen } from "../fullscreen";

export function Strip() {
  const s = useStatus();
  const d = useClock();
  return (
    <header className="strip small" aria-label="System readout">
      <span className={`rd conn ${s}`}>
        <i aria-hidden />
        <b>{statusLabel[s]}</b>
      </span>
      <span className="rd clock" aria-label="Local time">
        <b>{d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b>
        <span className="dim">{d.toLocaleDateString([], { month: "short", day: "numeric" })}</span>
      </span>
      <button className="icon-btn" onClick={() => void toggleFullscreen()} title="Full screen (F11)" aria-label="Toggle full screen">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />
        </svg>
      </button>
    </header>
  );
}
