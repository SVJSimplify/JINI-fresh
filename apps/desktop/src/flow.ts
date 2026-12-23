import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Text that arrives in lumps, shown as a steady stream: it catches up quickly when much is waiting and slowly
 * when little is, so the words seem to be written.
 */
export function useSteady(text: string): string {
  const [n, setN] = useState(text.length);
  const want = useRef(text);
  want.current = text;
  const at = useRef(n);
  useEffect(() => {
    if (text.length < at.current) {
      at.current = 0;
      setN(0);
    }
    let id = 0;
    let last = performance.now();
    const step = (t: number) => {
      const left = want.current.length - at.current;
      if (left <= 0) return;
      const dt = Math.min(64, t - last);
      if (dt >= 15) {
        last = t;
        at.current = Math.min(want.current.length, at.current + Math.max(1, (left * dt) / 320 + (dt * 45) / 1000));
        setN(Math.floor(at.current));
      }
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [text]);
  return text.slice(0, n);
}

const LEVELS = 7;
const FADE_MS = 700;

/** New words come out of the dark. Painted as highlights, so the text itself is never touched. */
export function useGlowIn(box: RefObject<HTMLElement | null>, length: number, on: boolean): void {
  const born = useRef<{ upTo: number; at: number }[]>([]);
  useLayoutEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const Range_ = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!on || !reg || !Range_ || !box.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const size = (box.current.textContent ?? "").length;
    const seen = born.current.at(-1)?.upTo ?? 0;
    if (size < seen) born.current = [];
    if (size > (born.current.at(-1)?.upTo ?? 0)) born.current.push({ upTo: size, at: performance.now() });
    let id = 0;
    const paint = () => {
      const el = box.current;
      if (!el) return;
      const now = performance.now();
      while (born.current.length > 1 && now - born.current[0]!.at > FADE_MS && now - born.current[1]!.at > FADE_MS) born.current.shift();
      const ranges: Range[][] = Array.from({ length: LEVELS }, () => []);
      let start = born.current[0] && now - born.current[0].at > FADE_MS ? born.current[0].upTo : 0;
      let busy = false;
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walk.nextNode() as Text | null;
      let passed = 0;
      for (const b of born.current) {
        if (b.upTo <= start) continue;
        const age = (now - b.at) / FADE_MS;
        if (age < 1) {
          busy = true;
          const level = Math.min(LEVELS - 1, Math.floor(age * LEVELS));
          let from = start;
          while (node && from < b.upTo) {
            const end = passed + node.length;
            if (end <= from) {
              passed = end;
              node = walk.nextNode() as Text | null;
              continue;
            }
            const r = document.createRange();
            r.setStart(node, from - passed);
            r.setEnd(node, Math.min(node.length, b.upTo - passed));
            ranges[level]!.push(r);
            from = Math.min(end, b.upTo);
          }
        }
        start = b.upTo;
      }
      ranges.forEach((r, i) => reg.set(`glow-${i}`, new Range_(...r)));
      if (busy) id = requestAnimationFrame(paint);
    };
    paint();
    return () => {
      cancelAnimationFrame(id);
    };
  }, [length, on]);
  useEffect(
    () => () => {
      const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
      for (let i = 0; i < LEVELS; i++) reg?.delete(`glow-${i}`);
    },
    []
  );
}
