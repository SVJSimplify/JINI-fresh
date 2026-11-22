import type { CSSProperties } from "react";
import { useUpdater } from "../update";

const bar: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "8px 14px",
  background: "rgba(0, 229, 255, 0.12)",
  borderBottom: "1px solid rgba(0, 229, 255, 0.4)",
  fontFamily: "'JetBrains Mono', monospace",
  fontSize: 13,
  color: "#d8f7ff"
};

const button: CSSProperties = {
  marginLeft: "auto",
  padding: "4px 12px",
  background: "transparent",
  color: "#00e5ff",
  border: "1px solid #00e5ff",
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: 12,
  letterSpacing: "0.08em"
};

export function UpdateBar() {
  const { state, install, dismiss } = useUpdater();

  if (state.kind === "idle") return null;

  if (state.kind === "available") {
    return (
      <div role="status" style={bar}>
        <span>Jini v{state.version} available</span>
        <button type="button" style={button} onClick={() => install()}>
          UPDATE NOW
        </button>
      </div>
    );
  }

  if (state.kind === "downloading") {
    const progress = state.percent === null ? "..." : `${state.percent}%`;
    return (
      <div role="status" style={bar}>
        <span>Downloading Jini v{state.version} {progress}</span>
      </div>
    );
  }

  if (state.kind === "installing") {
    return (
      <div role="status" style={bar}>
        <span>Installing Jini v{state.version} and restarting</span>
      </div>
    );
  }

  return (
    <div role="alert" style={bar}>
      <span>{state.message}</span>
      <button type="button" style={button} onClick={() => dismiss()}>
        DISMISS
      </button>
    </div>
  );
}
