import type { Tag } from "./stage";

/** Names beside a thing that is apart, each with a thin line to its part. Moved with every picture, so React stays out of it. */
export class Labels {
  private readonly lines: SVGSVGElement;
  private readonly all = new Map<string, { el: HTMLElement; line: SVGPolylineElement; dot: SVGCircleElement; left: boolean; y: number; on: boolean; wide: number }>();
  constructor(private readonly box: HTMLElement) {
    this.lines = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    box.append(this.lines);
  }

  put(tags: Tag[]): void {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    const seen = new Set(tags.map((x) => x.name));
    for (const [name, l] of this.all)
      if (!seen.has(name) && l.on) {
        l.on = false;
        l.el.classList.remove("on");
        l.line.classList.remove("on");
        l.dot.classList.remove("on");
      }
    if (!tags.length || !w) return;
    // The camera's picture stands at the right edge.
    const right = w - (this.box.parentElement?.classList.contains("shop-watched") ? 264 : 28);
    const mid = tags.reduce((s, x) => s + x.x, 0) / tags.length;
    for (const x of tags) {
      let l = this.all.get(x.name);
      if (!l) {
        const el = document.createElement("span");
        el.textContent = x.name;
        const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
        const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        dot.setAttribute("r", "2.5");
        this.lines.append(line, dot);
        this.box.append(el);
        l = { el, line, dot, left: x.x < mid, y: x.y, on: false, wide: el.offsetWidth };
        this.all.set(x.name, l);
      }
      // A part near the middle does not jump from one side to the other.
      if (x.x < mid - w * 0.07) l.left = true;
      else if (x.x > mid + w * 0.07) l.left = false;
      if (!l.on) {
        l.on = true;
        l.y = x.y;
        l.el.classList.add("on");
        l.line.classList.add("on");
        l.dot.classList.add("on");
      }
    }
    const [top, end, step] = [116, h - 176, 31];
    for (const left of [true, false]) {
      const col = tags.filter((x) => this.all.get(x.name)!.left === left).sort((a, b) => a.y - b.y);
      const ys = col.map((x) => Math.min(end, Math.max(top, x.y)));
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i]!, ys[i - 1]! + step);
      const past = (ys.at(-1) ?? 0) - end;
      if (past > 0) for (let i = ys.length - 1, lim = end; i >= 0; i--, lim -= step) ys[i] = Math.min(ys[i]!, lim);
      const edge = left ? Math.max(28, Math.min(...col.map((x) => x.x)) - 170) : Math.min(right, Math.max(...col.map((x) => x.x)) + 170);
      col.forEach((x, i) => {
        const l = this.all.get(x.name)!;
        l.y += (ys[i]! - l.y) * 0.18;
        // Measured once: asking for it in every picture makes the window lay itself out anew each time.
        const wide = (l.wide ||= l.el.offsetWidth);
        l.el.style.transform = `translate(${Math.round(left ? edge : edge - wide)}px, ${Math.round(l.y - 13)}px)`;
        const from = left ? edge + wide + 7 : edge - wide - 7;
        const knee = from + (left ? 18 : -18);
        l.line.setAttribute("points", `${from},${l.y} ${knee},${l.y} ${x.x},${x.y}`);
        l.dot.setAttribute("cx", String(x.x));
        l.dot.setAttribute("cy", String(x.y));
      });
    }
  }
  clear(): void {
    this.box.replaceChildren();
    this.all.clear();
  }
}
