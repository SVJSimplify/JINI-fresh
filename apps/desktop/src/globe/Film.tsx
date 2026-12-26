import { useEffect, useRef, useState } from "react";
import type { Mark } from "./stage";

type What = NonNullable<Mark["film"]>;

/** Moving pictures from a camera, without sound until somebody wants it. */
export function Film({ film, name, onGone }: { film: What; name: string; onGone?: () => void }) {
  if (film.kind === "hls") return <Stream src={film.src} name={name} onGone={onGone} />;
  const src = film.kind === "youtube" ? `https://www.youtube-nocookie.com/embed/${film.src}?autoplay=1&mute=1&playsinline=1&rel=0` : film.src;
  return <iframe className="film" src={src} title={name} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />;
}

function Stream({ src, name, onGone }: { src: string; name: string; onGone?: () => void }) {
  const at = useRef<HTMLVideoElement>(null);
  const [runs, setRuns] = useState(false);
  useEffect(() => {
    const v = at.current!;
    let off = (): void => undefined;
    let over = false;
    // Many of these cameras are switched off for a while. Then their last picture is shown instead.
    const late = window.setTimeout(() => !over && v.readyState < 2 && onGone?.(), 14_000);
    void import("hls.js/light").then(({ default: Hls }) => {
      if (over) return;
      if (!Hls.isSupported()) return void (v.src = src);
      const h = new Hls({ enableWorker: false, liveSyncDurationCount: 2, maxBufferLength: 12, backBufferLength: 5 });
      let tries = 0;
      h.on(Hls.Events.ERROR, (_, e) => {
        if (!e.fatal || over) return;
        if (e.type === Hls.ErrorTypes.MEDIA_ERROR && tries++ < 2) return h.recoverMediaError();
        onGone?.();
      });
      h.loadSource(src);
      h.attachMedia(v);
      off = () => h.destroy();
    }, () => onGone?.());
    return () => ((over = true), window.clearTimeout(late), off());
  }, [src]);
  return (
    <span className="film">
      <video ref={at} muted autoPlay playsInline disablePictureInPicture aria-label={name} onPlaying={() => setRuns(true)} />
      {!runs && <em>Connecting to the camera</em>}
    </span>
  );
}
