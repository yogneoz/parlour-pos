// CSV export for a ReportDocument. Starts with a UTF-8 BOM so Excel opens NPR text cleanly.

import type { ReportDocument } from "@/lib/reports/types";

function escapeCell(value: string): string {
  const text = value ?? "";
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function row(cells: string[]): string {
  return cells.map(escapeCell).join(",");
}

export function documentToCsv(doc: ReportDocument): string {
  const rows: string[][] = [];
  rows.push([doc.title]);
  if (doc.subtitle) rows.push([doc.subtitle]);
  for (const line of doc.meta) rows.push([line]);
  rows.push([]);

  for (const block of doc.blocks) {
    if (block.kind === "heading") {
      rows.push([block.text]);
      rows.push([]);
    } else if (block.kind === "note") {
      rows.push([block.text]);
    } else if (block.kind === "lines") {
      for (const l of block.rows) {
        rows.push([l.indent ? `  ${l.label}` : l.label, l.value]);
      }
      rows.push([]);
    } else {
      rows.push(block.columns.map((c) => c.label));
      if (block.rows.length === 0) {
        rows.push([block.emptyText ?? "No data."]);
      } else {
        for (const r of block.rows) rows.push(r);
      }
      for (const f of block.footer ?? []) rows.push(f);
      rows.push([]);
    }
  }

  return `\uFEFF${rows.map(row).join("\r\n")}\r\n`;
}
