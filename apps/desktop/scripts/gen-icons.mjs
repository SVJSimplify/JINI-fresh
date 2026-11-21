import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "icons");
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (t, d) => {
  const l = Buffer.alloc(4);
  l.writeUInt32BE(d.length);
  const td = Buffer.concat([Buffer.from(t), d]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([l, td, c]);
};

function png(s) {
  const raw = Buffer.alloc((s * 4 + 1) * s);
  const cx = (s - 1) / 2;
  for (let y = 0; y < s; y++) {
    raw[y * (s * 4 + 1)] = 0;
    for (let x = 0; x < s; x++) {
      const d = Math.hypot(x - cx, y - cx) / (s / 2);
      let r = 4, g = 9, b = 12, a = d <= 1 ? 255 : 0;
      const ring = (r0, w) => Math.abs(d - r0) < w;
      if (ring(0.88, 0.035) || ring(0.66, 0.03)) [r, g, b] = [39, 230, 255];
      else if (ring(0.5, 0.03)) [r, g, b] = [255, 179, 38];
      else if (d < 0.3) {
        const t = 1 - d / 0.3;
        [r, g, b] = [Math.round(39 + 150 * t), Math.round(230 + 17 * t), 255];
      }
      const i = y * (s * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const h = Buffer.alloc(13);
  h.writeUInt32BE(s, 0);
  h.writeUInt32BE(s, 4);
  h[8] = 8; h[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", h), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function ico(sizes) {
  const imgs = sizes.map(png);
  const head = Buffer.alloc(6 + 16 * imgs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(imgs.length, 4);
  let off = head.length;
  imgs.forEach((im, i) => {
    const s = sizes[i];
    const o = 6 + 16 * i;
    head[o] = s >= 256 ? 0 : s;
    head[o + 1] = s >= 256 ? 0 : s;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(im.length, o + 8);
    head.writeUInt32LE(off, o + 12);
    off += im.length;
  });
  return Buffer.concat([head, ...imgs]);
}

writeFileSync(join(out, "32x32.png"), png(32));
writeFileSync(join(out, "128x128.png"), png(128));
writeFileSync(join(out, "128x128@2x.png"), png(256));
writeFileSync(join(out, "icon.png"), png(512));
writeFileSync(join(out, "icon.ico"), ico([16, 32, 48, 256]));
