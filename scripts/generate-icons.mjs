// Generates local PWA PNG icons with no external dependencies.
// Run: npm run icons

import zlib from "node:zlib";
import fs from "node:fs";
import path from "node:path";

const OUT_DIR = path.resolve(process.cwd(), "public", "icons");
fs.mkdirSync(OUT_DIR, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Bold 5x7 bitmap for the letter P.
const LETTER_P = [
  "11110",
  "10001",
  "10001",
  "11110",
  "10000",
  "10000",
  "10000",
];

function blend(dst, offset, r, g, b, a) {
  const alpha = a / 255;
  const inv = 1 - alpha;
  dst[offset] = Math.round(r * alpha + dst[offset] * inv);
  dst[offset + 1] = Math.round(g * alpha + dst[offset + 1] * inv);
  dst[offset + 2] = Math.round(b * alpha + dst[offset + 2] * inv);
}

function drawIcon(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const c1 = [157, 23, 77]; // rose-800
  const c2 = [219, 39, 119]; // pink-600
  const circleR = size * 0.40;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const t = (x / size + y / size) / 2;
      buf[i] = Math.round(c1[0] + (c2[0] - c1[0]) * t);
      buf[i + 1] = Math.round(c1[1] + (c2[1] - c1[1]) * t);
      buf[i + 2] = Math.round(c1[2] + (c2[2] - c1[2]) * t);
      buf[i + 3] = 255;

      // Soft light circle behind the letter.
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= circleR * circleR) {
        blend(buf, i, 255, 255, 255, 28);
      }
    }
  }

  // Draw the letter P centered.
  const scale = Math.floor((size * (maskable ? 0.30 : 0.36)) / 7);
  const letterW = 5 * scale;
  const letterH = 7 * scale;
  const startX = Math.floor((size - letterW) / 2);
  const startY = Math.floor((size - letterH) / 2);
  for (let row = 0; row < LETTER_P.length; row++) {
    for (let col = 0; col < LETTER_P[row].length; col++) {
      if (LETTER_P[row][col] !== "1") continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const x = startX + col * scale + dx;
          const y = startY + row * scale + dy;
          const i = (y * size + x) * 4;
          buf[i] = 255;
          buf[i + 1] = 247;
          buf[i + 2] = 245;
          buf[i + 3] = 255;
        }
      }
    }
  }

  return encodePng(size, size, buf);
}

const targets = [
  { file: "icon-192.png", size: 192, maskable: false },
  { file: "icon-512.png", size: 512, maskable: false },
  { file: "icon-maskable-512.png", size: 512, maskable: true },
];

for (const t of targets) {
  const png = drawIcon(t.size, { maskable: t.maskable });
  fs.writeFileSync(path.join(OUT_DIR, t.file), png);
  console.log(`Wrote public/icons/${t.file} (${png.length} bytes)`);
}
