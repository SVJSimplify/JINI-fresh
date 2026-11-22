import { statusLabel } from "../api";
import { useAmbient, useClock, useStatus } from "../hooks";

function Meter({ label, v }: { label: string; v: number }) {
  return (
    <span className="rd" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}>
      <span className="dim">{label}</span>
      <span className="mt" aria-hidden>
        <i style={{ width: `${v}%` }} />
      </span>
      <b>{v}%</b>
    </span>
  );
}

export function Strip() {
  const s = useStatus();
  const a = useAmbient();
  const d = useClock();
  return (
    <header className="strip mono small" aria-label="System readout">
      <span className={`rd conn ${s}`}>
        <i aria-hidden />
        <b>{statusLabel[s]}</b>
      </span>
      {a.cpu !== null && <Meter label="CPU" v={a.cpu} />}
      {a.ram !== null && <Meter label="RAM" v={a.ram} />}
      {a.active !== null && a.total !== null && (
        <span className="rd" aria-label={`${a.active} of ${a.total} agents active`}>
          <span className="dim">AGENTS</span>
          <b className={a.active > 0 ? "cy" : ""}>
            {a.active}/{a.total}
          </b>
        </span>
      )}
      <span className="rd clock" aria-label="Local time">
        <b>{d.toLocaleTimeString([], { hour12: false })}</b>
        <span className="dim">{d.toLocaleDateString([], { month: "short", day: "2-digit" }).toUpperCase()}</span>
      </span>
    </header>
  );
}
