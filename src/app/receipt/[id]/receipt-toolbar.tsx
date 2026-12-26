"use client";

import { useEffect } from "react";
import { Printer } from "lucide-react";

export function ReceiptToolbar({
  auto,
  saleId,
  size,
}: {
  auto: boolean;
  saleId: string;
  size: "80" | "a4";
}) {
  useEffect(() => {
    if (!auto) return;
    const t = setTimeout(() => {
      try {
        window.print();
      } catch {
        // Printing is not available in this browser; the Print button still works.
      }
    }, 500);
    return () => clearTimeout(t);
  }, [auto]);

  return (
    <div className="rcpt-bar no-print">
      <button type="button" className="primary" onClick={() => window.print()}>
        <Printer className="mr-1 inline h-3.5 w-3.5" />
        Print receipt
      </button>
      <a href={`/receipt/${saleId}?size=80`} aria-current={size === "80" ? "page" : undefined}>
        80mm thermal {size === "80" ? "✓" : ""}
      </a>
      <a href={`/receipt/${saleId}?size=a4`} aria-current={size === "a4" ? "page" : undefined}>
        A4 sheet {size === "a4" ? "✓" : ""}
      </a>
      <a href="/pos">New sale (POS)</a>
      <a href="/sales">Sales list</a>
    </div>
  );
}
