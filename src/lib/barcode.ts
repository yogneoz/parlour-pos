// Dependency-free Code 39 barcode helper for printable SKU and batch labels.
// Narrow = 1 unit, wide = 3 units. Characters outside Code 39 become '-'.

export const CODE39_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*";

const PATTERNS: Record<string, string> = {
  "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn",
  "4": "nnnwwnnnw", "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw",
  "8": "wnnwnnwnn", "9": "nnwwnnwnn", A: "wnnnnwnnw", B: "nnwnnwnnw",
  C: "wnwnnwnnn", D: "nnnnwwnnw", E: "wnnnwwnnn", F: "nnwnwwnnn",
  G: "nnnnnwwnw", H: "wnnnnwwnn", I: "nnwnnwwnn", J: "nnnnwwwnn",
  K: "wnnnnnnww", L: "nnwnnnnww", M: "wnwnnnnwn", N: "nnnnwnnww",
  O: "wnnnwnnwn", P: "nnwnwnnwn", Q: "nnnnnnwww", R: "wnnnnnwwn",
  S: "nnwnnnwwn", T: "nnnnwnwwn", U: "wwnnnnnnw", V: "nwwnnnnnw",
  W: "wwwnnnnnn", X: "nwnnwnnnw", Y: "wwnnwnnnn", Z: "nwwnwnnnn",
  "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", $: "nwnwnwnnn",
  "/": "nwnwnnnwn", "+": "nwnnnwnwn", "%": "nnnwnwnwn", "*": "nwnnwnwnn",
};

export function cleanBarcodeValue(value: string): string {
  const text = value
    .trim()
    .toUpperCase()
    .replace(/_/g, "-")
    .replace(/[^0-9A-Z\-. $/+%]/g, "-");
  return text || "ITEM";
}

export type BarcodeBar = { x: number; width: number };

export function code39Bars(value: string): { bars: BarcodeBar[]; width: number; text: string } {
  const text = cleanBarcodeValue(value);
  const full = `*${text}*`;
  const bars: BarcodeBar[] = [];
  let x = 0;
  for (let ci = 0; ci < full.length; ci++) {
    const pattern = PATTERNS[full[ci]];
    if (!pattern) continue;
    for (let i = 0; i < pattern.length; i++) {
      const w = pattern[i] === "w" ? 3 : 1;
      if (i % 2 === 0) bars.push({ x, width: w });
      x += w;
    }
    // Inter-character narrow space.
    x += 1;
  }
  return { bars, width: Math.max(1, x), text };
}
