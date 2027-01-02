import {
  reportAddressLine,
  reportContactLine,
  reportTaxLine,
} from "@/lib/reports/company-header";
import type { ReportCompany, ReportDocument } from "@/lib/reports/types";

const PRINT_CSS = `@media print {
  @page { size: A4; margin: 14mm; }
  html, body { background: #ffffff !important; }
  main { padding: 0 !important; }
}`;

/** Printable A4 report sheet rendered from a ReportDocument. */
export function ReportSheet({ doc }: { doc: ReportDocument }) {
  const company: ReportCompany = doc.company ?? {
    name: doc.meta[0] ?? "Parlour POS",
    tagline: "",
    address: "",
    city: "",
    phone: "",
    email: "",
    website: "",
    taxLabel: "",
    taxId: "",
    registrationNo: "",
    logoDataUrl: "",
  };
  const addressLine = reportAddressLine(company);
  const contactLine = reportContactLine(company);
  const taxLine = reportTaxLine(company);
  const metaLines = doc.company
    ? doc.meta.filter((line) => line !== company.name)
    : doc.meta.slice(1);

  return (
    <article className="report-sheet w-full rounded-lg border bg-white p-4 text-sm text-slate-900 shadow-sm sm:p-6 print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <style>{PRINT_CSS}</style>

      <header className="mb-4 border-b-2 border-slate-900 pb-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="flex min-w-0 items-start gap-3">
            {company.logoDataUrl ? (
              <span
                role="img"
                aria-label={`${company.name} logo`}
                className="h-12 w-12 shrink-0 rounded-md border bg-white bg-contain bg-center bg-no-repeat [-webkit-print-color-adjust:exact] [print-color-adjust:exact]"
                style={{ backgroundImage: `url("${company.logoDataUrl}")` }}
              />
            ) : null}
            <div className="min-w-0">
              <p className="text-base font-bold leading-tight tracking-tight text-slate-900 sm:text-lg">
                {company.name}
              </p>
              {company.tagline ? (
                <p className="mt-0.5 text-xs text-slate-600">{company.tagline}</p>
              ) : null}
              {addressLine || contactLine || taxLine ? (
                <div className="mt-1 space-y-0.5 text-[11px] leading-relaxed text-slate-600">
                  {addressLine ? <p>{addressLine}</p> : null}
                  {contactLine ? <p>{contactLine}</p> : null}
                  {taxLine ? <p className="font-medium text-slate-700">{taxLine}</p> : null}
                </div>
              ) : null}
            </div>
          </div>
          <div className="shrink-0 text-left text-[11px] leading-relaxed text-slate-500 sm:text-right">
            {metaLines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        </div>

        <div className="mt-3 border-t border-slate-200 pt-2">
          <h2 className="text-lg font-bold tracking-tight sm:text-xl">{doc.title}</h2>
          {doc.subtitle && (
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{doc.subtitle}</p>
          )}
        </div>
      </header>

      <div className="space-y-3">
        {doc.blocks.map((block, index) => {
          if (block.kind === "heading") {
            return (
              <h3
                key={index}
                className="border-b border-slate-200 pb-1 text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                {block.text}
              </h3>
            );
          }

          if (block.kind === "note") {
            return (
              <p key={index} className="text-xs leading-relaxed text-slate-500">
                {block.text}
              </p>
            );
          }

          if (block.kind === "lines") {
            return (
              <div key={index} className="py-0.5">
                {block.rows.map((row, r) => (
                  <div
                    key={r}
                    className={
                      row.bold
                        ? "mt-1 flex items-baseline justify-between gap-4 border-t border-slate-200 py-1 text-sm font-semibold first:mt-0 first:border-t-0"
                        : "flex items-baseline justify-between gap-4 py-0.5 text-sm"
                    }
                  >
                    <span className={row.indent ? "pl-4 text-slate-700" : ""}>{row.label}</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums sm:text-sm">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            );
          }

          return (
            <div key={index} className="overflow-x-auto">
              <table
                className={
                  block.columns.length >= 4
                    ? "w-full min-w-[560px] border-collapse text-xs sm:min-w-0"
                    : "w-full border-collapse text-xs"
                }
              >
                <thead>
                  <tr className="border-b-2 border-slate-800">
                    {block.columns.map((col, c) => (
                      <th
                        key={c}
                        scope="col"
                        className={
                          col.align === "right" || col.nowrap
                            ? "px-1.5 py-1 font-semibold whitespace-nowrap" +
                              (col.align === "right" ? " text-right" : " text-left")
                            : "px-1.5 py-1 text-left font-semibold"
                        }
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={block.columns.length}
                        className="px-2 py-4 text-center text-slate-500"
                      >
                        {block.emptyText ?? "No data."}
                      </td>
                    </tr>
                  ) : (
                    block.rows.map((row, r) => (
                      <tr key={r} className="border-b border-slate-100 align-top">
                        {row.map((cell, c) => (
                          <td
                            key={c}
                            className={
                              block.columns[c]?.align === "right"
                                ? "px-1.5 py-1 text-right font-mono whitespace-nowrap tabular-nums"
                                : block.columns[c]?.nowrap
                                  ? "px-1.5 py-1 whitespace-nowrap"
                                  : "px-1.5 py-1"
                            }
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
                {block.footer && block.rows.length > 0 && (
                  <tfoot>
                    {block.footer.map((row, f) => (
                      <tr key={f} className="border-t-2 border-slate-800 font-semibold">
                        {row.map((cell, c) => (
                          <td
                            key={c}
                            className={
                              block.columns[c]?.align === "right"
                                ? "px-1.5 py-1 text-right font-mono whitespace-nowrap tabular-nums"
                                : block.columns[c]?.nowrap
                                  ? "px-1.5 py-1 whitespace-nowrap"
                                  : "px-1.5 py-1"
                            }
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tfoot>
                )}
              </table>
            </div>
          );
        })}
      </div>

      <footer className="mt-4 flex items-center justify-between border-t border-slate-200 pt-2 text-[10px] text-slate-400">
        <span>{company.name} · Local offline accounting</span>
        <span>Amounts in NPR (Rs.)</span>
      </footer>
    </article>
  );
}
