import mark from "../assets/brand/jini-mark-dark.svg";

/** Jini's lamp, with a thread of smoke while it waits. */
export function Lamp({ size = 32, busy }: { size?: number; busy?: boolean }) {
  return (
    <span className={`lamp${busy ? " lamp-busy" : ""}`} style={{ width: size, height: size }} aria-hidden>
      <img src={mark} alt="" width={size} height={size} />
      <svg viewBox="0 0 40 40" width={size} height={size}>
        <path pathLength={1} d="M33 20c4-4-3-6 0-11s-2-6 1-9" />
        <path pathLength={1} d="M33 20c-3-5 4-7 1-12s3-5 0-8" />
      </svg>
    </span>
  );
}
