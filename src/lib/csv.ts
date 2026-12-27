// Minimal CSV parser with no dependencies. Supports quoted fields, escaped quotes ("")
// and commas or newlines inside quotes. Returns rows of raw strings.

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += ch;
      }
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error("CSV has an unclosed quote.");
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

export type CsvTable = { headers: string[]; rows: Array<{ rowNumber: number; values: Record<string, string> }> };

/** Parse CSV with a header row. Header names are trimmed and lower-cased. */
export function parseCsvTable(input: string): CsvTable {
  const rows = parseCsv(input);
  if (rows.length === 0) throw new Error("The CSV file is empty.");
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  if (headers.some((h) => !h)) throw new Error("A column header is empty.");
  if (new Set(headers).size !== headers.length) throw new Error("CSV has duplicate column headers.");
  const data: CsvTable["rows"] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const values: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) values[headers[c]] = (r[c] ?? "").trim();
    data.push({ rowNumber: i + 1, values });
  }
  return { headers, rows: data };
}
