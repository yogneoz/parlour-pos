// Minimal dependency-free PDF 1.4 writer for ReportDocument.
// Uses the built-in PDF Helvetica fonts (no embedding, no external files).
// Text is mapped to Latin-1 / WinAnsi-safe characters; the receipt and reports are English.

import type { ReportBlock, ReportColumn, ReportDocument, ReportLineRow } from "@/lib/reports/types";

const PAGE_W = 595.28; // A4 width in points
const PAGE_H = 841.89; // A4 height in points
const MARGIN = 40;
const BOTTOM = 48;
const CONTENT_W = PAGE_W - MARGIN * 2;

const CHAR_MAP: Record<string, string> = {
  "\u2013": "-",
  "\u2014": "-",
  "\u00d7": "x",
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u2026": "...",
  "\u20b9": "Rs.",
  "\u2022": "*",
  "\u00b7": "-",
};

/** Make text safe for a PDF literal string in a WinAnsi Helvetica font. */
function clean(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    if (code === 10 || code === 13 || code === 9) {
      out += " ";
    } else if (CHAR_MAP[ch]) {
      out += CHAR_MAP[ch];
    } else if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code >= 160 && code <= 255) {
      out += ch;
    } else {
      out += "?";
    }
  }
  return out;
}

function pdfString(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function charFactor(ch: string): number {
  if (ch === " ") return 0.28;
  if ("il.,:;!'|".includes(ch)) return 0.28;
  if ("mwMW".includes(ch)) return 0.86;
  if (ch >= "0" && ch <= "9") return 0.56;
  if (ch >= "A" && ch <= "Z") return 0.68;
  if (ch === "-") return 0.34;
  return 0.52;
}

/** Approximate Helvetica text width in points. Good enough for alignment and wrapping. */
function measure(text: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of text) units += charFactor(ch);
  return units * size * (bold ? 1.06 : 1);
}

function truncate(text: string, maxWidth: number, size: number, bold = false): string {
  if (measure(text, size, bold) <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && measure(`${s}...`, size, bold) > maxWidth) s = s.slice(0, -1);
  return `${s}...`;
}

function wrap(text: string, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, size) <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function num(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

export function documentToPdf(doc: ReportDocument): Uint8Array {
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = PAGE_H - MARGIN;

  const addText = (raw: string, x: number, baseline: number, size: number, bold = false) => {
    const text = clean(raw);
    ops.push(
      `BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(baseline)} Td (${pdfString(text)}) Tj ET`,
    );
  };
  const addLine = (x1: number, yy1: number, x2: number, yy2: number, width = 0.6) => {
    ops.push(`${num(width)} w ${num(x1)} ${num(yy1)} m ${num(x2)} ${num(yy2)} l S`);
  };
  const newPage = () => {
    pages.push(ops);
    ops = [];
    y = PAGE_H - MARGIN;
  };
  const ensure = (height: number) => {
    if (y - height < BOTTOM) newPage();
  };
  const rightX = (raw: string, size: number, bold: boolean) =>
    PAGE_W - MARGIN - measure(clean(raw), size, bold);

  // ---- Title block ----
  addText(doc.title, MARGIN, y - 16, 16, true);
  y -= 22;
  addText(doc.subtitle, MARGIN, y, 9.5);
  y -= 13;
  for (const meta of doc.meta) {
    addText(meta, MARGIN, y, 8);
    y -= 10.5;
  }
  y -= 2;
  addLine(MARGIN, y, PAGE_W - MARGIN, y, 0.8);
  y -= 14;

  const drawTable = (
    columns: ReportColumn[],
    rows: string[][],
    footer?: string[][],
    emptyText?: string,
  ) => {
    const count = columns.length;
    const natural = columns.map((col, i) => {
      let w = measure(clean(col.label), 8, true);
      for (const r of rows) w = Math.max(w, measure(clean(r[i] ?? ""), 8));
      for (const r of footer ?? []) w = Math.max(w, measure(clean(r[i] ?? ""), 8, true));
      return Math.max(w + 12, 24);
    });
    const sum = natural.reduce((a, b) => a + b, 0);
    // When the table is too wide, keep short columns (dates, voucher numbers,
    // amounts) at full width and shrink only the long text columns, down to 60pt each.
    let widths: number[];
    const shortLimit = 100;
    const longCount = natural.filter((w) => w > shortLimit).length;
    const shortSum = natural.reduce((acc, w) => (w > shortLimit ? acc : acc + w), 0);
    const longSum = natural.reduce((acc, w) => (w > shortLimit ? acc + w : acc), 0);
    const remaining = CONTENT_W - shortSum;
    if (sum <= CONTENT_W) {
      widths = natural.map((w) => (w / sum) * CONTENT_W);
    } else if (longCount > 0 && remaining >= longCount * 60) {
      widths = natural.map((w) => (w > shortLimit ? (w * remaining) / longSum : w));
    } else {
      widths = natural.map((w) => (w / sum) * CONTENT_W);
    }
    const xs: number[] = [];
    widths.reduce((acc, w) => {
      xs.push(acc);
      return acc + w;
    }, MARGIN);

    const drawRow = (cells: string[], bold: boolean, size: number) => {
      for (let i = 0; i < count; i += 1) {
        const col = columns[i];
        const avail = widths[i] - 4;
        const cell = truncate(clean(cells[i] ?? ""), avail, size, bold);
        const x = col.align === "right" ? xs[i] + widths[i] - 2 - measure(cell, size, bold) : xs[i];
        addText(cell, x, y - 9, size, bold);
      }
      y -= 12;
    };

    const drawHeader = () => {
      ensure(20);
      drawRow(
        columns.map((c) => c.label),
        true,
        8,
      );
      addLine(MARGIN, y + 1.5, PAGE_W - MARGIN, y + 1.5, 0.6);
      y -= 4;
    };

    drawHeader();
    if (rows.length === 0) {
      ensure(14);
      addText(emptyText ?? "No data.", MARGIN, y - 9, 8.5);
      y -= 12;
    }
    for (const r of rows) {
      if (y - 12 < BOTTOM) {
        newPage();
        drawHeader();
      }
      drawRow(r, false, 8);
    }
    if (footer && footer.length > 0) {
      ensure(footer.length * 13 + 6);
      addLine(MARGIN, y + 2.5, PAGE_W - MARGIN, y + 2.5, 0.6);
      y -= 4;
      for (const f of footer) {
        if (y - 12 < BOTTOM) newPage();
        drawRow(f, true, 8);
      }
    }
    y -= 6;
  };

  const drawLines = (rows: ReportLineRow[]) => {
    for (const row of rows) {
      ensure(14);
      const size = row.bold ? 9.5 : 9;
      const x = MARGIN + (row.indent ? 12 : 0);
      addText(row.label, x, y - 9, size, row.bold);
      if (row.value) {
        addText(row.value, rightX(row.value, size, !!row.bold), y - 9, size, row.bold);
      }
      y -= row.bold ? 15 : 13;
    }
    y -= 4;
  };

  // ---- Blocks ----
  for (const block of doc.blocks as ReportBlock[]) {
    if (block.kind === "heading") {
      ensure(26);
      y -= 4;
      addText(block.text, MARGIN, y - 9, 10.5, true);
      y -= 15;
      addLine(MARGIN, y + 3, PAGE_W - MARGIN, y + 3, 0.5);
      y -= 8;
    } else if (block.kind === "note") {
      for (const line of wrap(block.text, 8.5, CONTENT_W)) {
        ensure(12);
        addText(line, MARGIN, y - 8, 8.5);
        y -= 11;
      }
      y -= 4;
    } else if (block.kind === "lines") {
      drawLines(block.rows);
    } else {
      drawTable(block.columns, block.rows, block.footer, block.emptyText);
    }
  }
  pages.push(ops);

  // ---- Footer on every page ----
  const total = pages.length;
  pages.forEach((pageOps, index) => {
    ops = pageOps;
    y = 24;
    addText("Parlour POS", MARGIN, y, 7.5);
    const label = `Page ${index + 1} of ${total}`;
    addText(label, rightX(label, 7.5, false), y, 7.5);
  });

  // ---- Assemble PDF objects ----
  const objects: string[] = [];
  const fontRegular = 3;
  const fontBold = 4;
  const firstPageId = 5;
  const pageIds = pages.map((_, i) => firstPageId + i * 2);
  const lastId = firstPageId + pages.length * 2 - 1;

  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[fontRegular] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[fontBold] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  pages.forEach((pageOps, i) => {
    const pageId = pageIds[i];
    const contentId = pageId + 1;
    const content = pageOps.join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> ` +
      `/Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let id = 1; id <= lastId; id += 1) {
    offsets[id] = pdf.length;
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${lastId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= lastId; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${lastId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
