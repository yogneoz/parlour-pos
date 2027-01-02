// CSV export for a ReportDocument. Starts with a UTF-8 BOM so Excel opens NPR text cleanly.
// The company letterhead (address, tax ID, contact details) is written as header rows
// before the report title so the sheet matches the on-screen report and PDF.

import { reportAddressLine } from "@/lib/reports/company-header";
import type { ReportDocument } from "@/lib/reports/types";

// Spreadsheet apps can treat a cell that starts with =, +, -, @, tab or a line break
// as a formula. Prefix such cells with an apostrophe so CSV exports stay plain text.
function needsFormulaGuard(text: string): boolean {
  if (!text) return false;
  if (/^[\t\r\n]/.test(text)) return true;
  return /^\s*[=+\-@]/.test(text);
}

function escapeCell(value: string): string {
  const raw = value ?? "";
  const text = needsFormulaGuard(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function row(cells: string[]): string {
  return cells.map(escapeCell).join(",");
}

export function documentToCsv(doc: ReportDocument): string {
  const rows: string[][] = [];

  if (doc.company) {
    const company = doc.company;
    rows.push([company.name]);
    if (company.tagline) rows.push([company.tagline]);
    const addressLine = reportAddressLine(company);
    if (addressLine) rows.push([`Address: ${addressLine}`]);
    if (company.phone) rows.push([`Phone: ${company.phone}`]);
    if (company.email) rows.push([`Email: ${company.email}`]);
    if (company.website) rows.push([`Website: ${company.website}`]);
    if (company.taxId) rows.push([`${company.taxLabel}: ${company.taxId}`]);
    if (company.registrationNo) rows.push([`Registration No.: ${company.registrationNo}`]);
    if (company.logoDataUrl) rows.push(["Logo: uploaded"]);
    rows.push([]);
  }

  rows.push([doc.title]);
  if (doc.subtitle) rows.push([doc.subtitle]);
  for (const line of doc.meta) {
    if (doc.company && line === doc.company.name) continue;
    rows.push([line]);
  }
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
