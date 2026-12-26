import type { ReportDocument } from "@/lib/reports/types";

const PRINT_CSS = `@media print {
  @page { size: A4; margin: 14mm; }
  html, body { background: #ffffff !important; }
  main { padding: 0 !important; }
}`;

/** Printable A4 report sheet rendered from a ReportDocument. */
export function ReportSheet({ doc }: { doc: ReportDocument }) {
  return (
    <article className="report-sheet mx-auto w-full max-w-5xl rounded-xl border bg-white p-5 text-sm text-slate-900 shadow-sm sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <style>{PRINT_CSS}</style>

      <header className="mb-6 flex flex-col justify-between gap-3 border-b-2 border-slate-900 pb-3 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">
            {doc.meta[0] ?? "Parlour POS"}
          </p>
          <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{doc.title}</h2>
          {doc.subtitle && <p className="mt-1 text-xs leading-relaxed text-slate-600">{doc.subtitle}</p>}
        </div>
        <div className="shrink-0 text-left text-[11px] leading-relaxed text-slate-500 sm:text-right">
          {doc.meta.slice(1).map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      </header>

      <div className="space-y-4">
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
                        ? "mt-1 flex items-baseline justify-between gap-4 border-t border-slate-200 py-1.5 text-sm font-semibold first:mt-0 first:border-t-0"
                        : "flex items-baseline justify-between gap-4 py-1 text-sm"
                    }
                  >
                    <span className={row.indent ? "pl-4 text-slate-700" : ""}>{row.label}</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums sm:text-sm">{row.value}</span>
                  </div>
                ))}
              </div>
            );
          }

          return (
            <div key={index} className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-slate-800">
                    {block.columns.map((col, c) => (
                      <th
                        key={c}
                        scope="col"
                        className={
                          col.align === "right"
                            ? "px-2 py-1.5 text-right font-semibold whitespace-nowrap"
                            : "px-2 py-1.5 text-left font-semibold"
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
                      <td colSpan={block.columns.length} className="px-2 py-6 text-center text-slate-500">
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
                                ? "px-2 py-1.5 text-right font-mono whitespace-nowrap tabular-nums"
                                : "px-2 py-1.5"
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
                                ? "px-2 py-1.5 text-right font-mono whitespace-nowrap tabular-nums"
                                : "px-2 py-1.5"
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

      <footer className="mt-6 flex items-center justify-between border-t border-slate-200 pt-2 text-[10px] text-slate-400">
        <span>Parlour POS · Local offline accounting</span>
        <span>Amounts in NPR (Rs.)</span>
      </footer>
    </article>
  );
}
