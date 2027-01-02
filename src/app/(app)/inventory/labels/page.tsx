import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { companyTaxId } from "@/lib/company";
import { companyBillingType } from "@/lib/tax";
import { formatQtyFromMilli } from "@/lib/quantity";
import { BarcodeSvg } from "@/components/barcode-svg";
import { LabelPrintButton } from "./print-button";

export const metadata: Metadata = { title: "SKU & Batch Labels" };

const css = `
.lbl-page { max-width: 1100px; margin: 0 auto; }
.lbl-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 16px; }
.lbl-tab { display: inline-flex; align-items: center; padding: 6px 12px; border: 1px solid #d8c7ca; border-radius: 8px; background: #fff; color: #3d2a2f; font-size: 13px; font-weight: 600; text-decoration: none; }
.lbl-tab.active { background: #9d174d; border-color: #9d174d; color: #fff7f5; }
.lbl-grid { display: grid; gap: 4mm; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.lbl-grid.batch-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lbl-card { border: 1px solid #b9a3a8; border-radius: 2mm; padding: 3mm; color: #111; background: #fff; break-inside: avoid; page-break-inside: avoid; }
.lbl-card h2 { margin: 0; font-size: 12px; line-height: 1.25; font-weight: 700; }
.lbl-sku { margin-top: 1mm; font-family: ui-monospace, monospace; font-size: 10px; font-weight: 700; letter-spacing: .03em; }
.lbl-meta { margin-top: 0.5mm; font-size: 9px; color: #333; }
.lbl-price { margin-top: 1mm; font-family: ui-monospace, monospace; font-size: 14px; font-weight: 800; }
.lbl-code { margin-top: 1.5mm; }
.lbl-card.shelf { min-height: 32mm; }
.lbl-card.item { padding: 4mm; }
.lbl-card.item h2 { font-size: 14px; }
.lbl-card.batch { padding: 4mm; }
.lbl-batch-no { margin-top: 1mm; font-family: ui-monospace, monospace; font-size: 13px; font-weight: 800; }
.lbl-print-head { display: none; }
@media (max-width: 700px) { .lbl-grid, .lbl-grid.batch-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media print {
  @page { size: A4; margin: 8mm; }
  body { background: #fff !important; }
  .lbl-print-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; margin-bottom: 4mm; padding-bottom: 2mm; border-bottom: 1px solid #b9a3a8; font-size: 10px; color: #111; }
  .lbl-print-head strong { font-size: 12px; }
  .lbl-page { max-width: none; }
  .lbl-grid { gap: 3mm; }
  .lbl-card { box-shadow: none; }
}
`;

export default async function LabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; itemId?: string; batchId?: string }>;
}) {
  await requirePermission("stock.labels");
  const sp = await searchParams;
  const type = sp.type === "item" || sp.type === "batch" ? sp.type : "shelf";
  const itemId = (sp.itemId ?? "").trim();
  const batchId = (sp.batchId ?? "").trim();

  const [items, batches, company] = await Promise.all([
    prisma.item.findMany({
      where: {
        active: true,
        kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] },
        ...(itemId ? { id: itemId } : {}),
      },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        sku: true,
        barcode: true,
        supplierItemCode: true,
        unit: true,
        salePricePaisa: true,
      },
    }),
    prisma.itemBatch.findMany({
      where: {
        remainingQtyMilli: { gt: 0 },
        ...(itemId ? { itemId } : {}),
        ...(batchId ? { id: batchId } : {}),
      },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
      include: {
        item: {
          select: { id: true, name: true, sku: true, barcode: true, supplierItemCode: true, unit: true, salePricePaisa: true },
        },
      },
    }),
    prisma.companyProfile.findUnique({ where: { id: 1 } }),
  ]);
  const billingType = companyBillingType(company);
  const taxId = companyTaxId(company);

  const qs = (nextType: string) => {
    const p = new URLSearchParams({ type: nextType });
    if (itemId) p.set("itemId", itemId);
    if (batchId) p.set("batchId", batchId);
    return `/inventory/labels?${p.toString()}`;
  };

  return (
    <div className="lbl-page">
      <style>{css}</style>
      <div className="lbl-print-head">
        <div>
          <strong>{company?.name ?? "Parlour POS"}</strong>
          {company?.address ? <span> · {company.address}</span> : null}
        </div>
        <div>
          {billingType === "VAT" ? "VAT" : "PAN"} No.: {taxId || "—"} ·{" "}
          {billingType === "VAT" ? `VAT ${company?.vatRatePercent ?? 0}%` : "No VAT"}
        </div>
      </div>
      <div className="no-print mb-4 flex flex-col gap-1">
        <h1 className="text-xl font-bold tracking-tight">SKU &amp; Batch Labels</h1>
        <p className="text-sm text-muted-foreground">
          Print shelf labels, item labels and batch tags with SKU and a scannable Code 39 barcode.
          Use your browser print dialog or a label printer.
        </p>
      </div>
      <div className="lbl-toolbar no-print">
        <Link href={qs("shelf")} className={`lbl-tab${type === "shelf" ? " active" : ""}`}>
          Shelf labels
        </Link>
        <Link href={qs("item")} className={`lbl-tab${type === "item" ? " active" : ""}`}>
          Item labels
        </Link>
        <Link href={qs("batch")} className={`lbl-tab${type === "batch" ? " active" : ""}`}>
          Batch tags
        </Link>
        <LabelPrintButton />
        <Link href="/inventory/labels" className="lbl-tab">
          All items
        </Link>
        <Link href="/inventory/expiry" className="lbl-tab">
          Back to expiry
        </Link>
      </div>

      {type === "batch" ? (
        batches.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            No open batches to tag. Add a batch on Expiry &amp; Batches or record a purchase.
          </p>
        ) : (
          <div className="lbl-grid batch-grid">
            {batches.map((b) => {
              const sku = b.item.sku || b.item.id;
              const codeValue = `${sku}-${b.batchNo || b.id.slice(-6)}`;
              return (
                <article key={b.id} className="lbl-card batch">
                  <h2>{b.item.name}</h2>
                  <p className="lbl-sku">SKU {sku}</p>
                  <p className="lbl-batch-no">BATCH {b.batchNo || "(no number)"}</p>
                  <p className="lbl-meta">
                    Expiry:{" "}
                    {b.expiryDate
                      ? `${formatAdDate(b.expiryDate)}${b.expiryBsDate ? ` / ${formatBsReadable(b.expiryBsDate)} BS` : ""}`
                      : "No expiry"}
                  </p>
                  <p className="lbl-meta">
                    Pack: {formatQtyFromMilli(b.remainingQtyMilli)} {b.item.unit}
                    {b.item.supplierItemCode ? ` · Supplier code ${b.item.supplierItemCode}` : ""}
                  </p>
                  <div className="lbl-code">
                    <BarcodeSvg value={b.batchNo ? codeValue : sku} height={40} />
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          No active stock items to label. Add retail products or salon consumables first.
        </p>
      ) : (
        <div className="lbl-grid">
          {items.map((item) => {
            const sku = item.sku || item.id;
            const barcodeValue = item.barcode || sku;
            if (type === "item") {
              return (
                <article key={item.id} className="lbl-card item">
                  <h2>{item.name}</h2>
                  <p className="lbl-sku">SKU {sku}</p>
                  <p className="lbl-meta">
                    {item.supplierItemCode ? `Supplier code: ${item.supplierItemCode}` : "Item label"}
                  </p>
                  <p className="lbl-price">
                    {item.salePricePaisa > 0 ? formatNPR(item.salePricePaisa) : "Not for sale"}
                  </p>
                  <p className="lbl-meta">Unit: {item.unit}</p>
                  <div className="lbl-code">
                    <BarcodeSvg value={barcodeValue} height={42} />
                  </div>
                </article>
              );
            }
            return (
              <article key={item.id} className="lbl-card shelf">
                <h2>{item.name}</h2>
                <p className="lbl-sku">SKU {sku}</p>
                <p className="lbl-price">
                  {item.salePricePaisa > 0 ? formatNPR(item.salePricePaisa) : `Per ${item.unit}`}
                </p>
                <div className="lbl-code">
                  <BarcodeSvg value={barcodeValue} height={32} />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
