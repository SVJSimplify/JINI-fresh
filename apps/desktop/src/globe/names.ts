import { corners, type Box } from "./boxes";

export interface Name {
  text: string;
  x: number;
  y: number;
  /** Bigger comes first when two would lie on top of each other. */
  weight: number;
  tone?: "loud" | "quiet" | "faint";
  /** Beside its point, or on it. */
  on?: boolean;
}

/** Names over the picture. They are drawn, not laid out, so sixty of them cost less than one that is laid out. */
export class Names {
  private readonly g: CanvasRenderingContext2D;
  private px = 1;
  private readonly wide = new Map<string, number>();
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly font: string
  ) {
    this.g = canvas.getContext("2d")!;
  }
  get source(): HTMLCanvasElement {
    return this.canvas;
  }
  resize(w: number, h: number): void {
    this.px = Math.min(2, window.devicePixelRatio || 1);
    [this.canvas.width, this.canvas.height] = [Math.round(w * this.px), Math.round(h * this.px)];
  }
  /** `keep`: corners where other words stand. */
  put(all: Name[], colour: string, keep: [number, number, number, number][] = [], boxes: Box[] = []): void {
    const { g, px } = this;
    g.setTransform(px, 0, 0, px, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const taken = [...keep];
    g.textBaseline = "middle";
    g.lineJoin = "round";
    if (boxes.length) this.frames(boxes, taken);
    for (const n of all.sort((a, b) => b.weight - a.weight)) {
      const size = n.tone === "loud" ? 14 : 12;
      const key = `${size}${n.text}`;
      g.font = `${n.tone === "loud" ? 500 : 400} ${size}px ${this.font}`;
      let w = this.wide.get(key);
      if (w === undefined) this.wide.set(key, (w = g.measureText(n.text).width)), this.wide.size > 900 && this.wide.clear();
      const x = n.on ? n.x - w / 2 : n.x + 11;
      const box: [number, number, number, number] = [x - 3, n.y - size * 0.7, x + w + 3, n.y + size * 0.7];
      if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      g.strokeStyle = "#0b0d0ccc";
      g.lineWidth = 3;
      g.strokeText(n.text, x, n.y);
      g.fillStyle = n.tone === "loud" ? "#ffffff" : n.tone === "quiet" ? "#c9c8c1" : n.tone === "faint" ? "#8f918b" : colour;
      g.fillText(n.text, x, n.y);
    }
  }
  /** All corners of one colour in one stroke. The words after them, where there is room. */
  private frames(boxes: Box[], taken: [number, number, number, number][]): void {
    const { g } = this;
    const by = new Map<string, Box[]>();
    for (const b of boxes) (by.get(b.colour) ?? by.set(b.colour, []).get(b.colour)!).push(b);
    for (const [w, ink] of [[3, "#0009"], [1.25, ""]] as const)
      for (const [colour, all] of by) {
        g.beginPath();
        for (const b of all) corners(g, b);
        g.lineWidth = w;
        g.strokeStyle = ink || colour;
        g.stroke();
      }
    g.font = `500 11px ui-monospace, "Cascadia Mono", Consolas, monospace`;
    const one = g.measureText("0").width;
    for (const b of boxes) {
      const [name, more] = [b.name.toUpperCase(), b.more];
      const [w, w2] = [name.length * one, more.length * one];
      const x = b.x + b.half + 5;
      const y = b.y - b.half + 5;
      const box: [number, number, number, number] = [x - 2, y - 7, x + w + (more ? w2 + 8 : 0) + 2, y + 7];
      if (!b.loud && taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      g.strokeStyle = "#000b";
      g.lineWidth = 3;
      g.strokeText(name, x, y);
      g.fillStyle = b.loud ? "#fff" : b.colour;
      g.fillText(name, x, y);
      if (!more) continue;
      g.strokeText(more, x + w + 6, y);
      g.fillStyle = "#c3c9c4";
      g.fillText(more, x + w + 6, y);
    }
  }
}
