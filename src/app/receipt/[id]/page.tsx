import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { CODES } from "@/lib/coa";
import { adToBs, formatAdReadable, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { companyTaxId, companyTaxIdLabel } from "@/lib/company";
import { companyBillingType } from "@/lib/tax";
import { formatQtyFromMilli } from "@/lib/quantity";
import { paymentModeLabel } from "@/lib/sales";
import { providerLabel } from "@/lib/payments";
import { ReceiptToolbar } from "./receipt-toolbar";

export const metadata: Metadata = { title: "Receipt" };

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ size?: string; print?: string }>;
}) {
  await requireUser();
  const { id } = await params;
  const { size, print } = await searchParams;
  const isA4 = size === "a4";
  const autoPrint = print === "1";

  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      customer: { select: { name: true, phone: true } },
      cashier: { select: { name: true } },
      items: true,
      payments: { include: { bankAccount: { select: { name: true } } } },
      voucher: {
        select: {
          voucherNo: true,
          status: true,
          reversedBy: { select: { voucherNo: true } },
        },
      },
    },
  });
  if (!sale) notFound();

  const company = await prisma.companyProfile.findUnique({ where: { id: 1 } });
  const billingType = companyBillingType(company);
  const taxId = companyTaxId(company);
  const taxIdLabel = companyTaxIdLabel(company);
  const docTitle = sale.vatPaisa > 0 || billingType === "VAT" ? "Tax Invoice" : "PAN Invoice";
  const lineDiscountTotal = sale.items.reduce((s, i) => s + i.discountPaisa, 0);
  const taxablePaisa = sale.totalPaisa - sale.vatPaisa;

  let remainingDuePaisa: number | null = null;
  if (sale.customerId) {
    const lines = await prisma.voucherLine.findMany({
      where: {
        partyType: "CUSTOMER",
        partyId: sale.customerId,
        account: { code: CODES.RECEIVABLE },
      },
      select: { debitPaisa: true, creditPaisa: true },
    });
    remainingDuePaisa = lines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
  }

  const css = `
    .rcpt-page { min-height: 100vh; background: #eef0f2; padding: 20px 12px 48px; display: flex; flex-direction: column; align-items: center; gap: 14px; font-family: ui-monospace, "Cascadia Mono", "Courier New", monospace; color: #111; }
    .rcpt-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; justify-content: center; font-family: ui-sans-serif, system-ui, sans-serif; }
    .rcpt-bar a, .rcpt-bar button { font-size: 13px; font-weight: 600; padding: 8px 14px; border-radius: 8px; border: 1px solid #d1d5db; background: #fff; color: #111; cursor: pointer; text-decoration: none; }
    .rcpt-bar button.primary { background: #9d174d; border-color: #9d174d; color: #fff7f5; }
    .rcpt { background: #fff; color: #111; width: 80mm; max-width: 100%; padding: 4mm 4mm 6mm; box-shadow: 0 10px 30px rgba(0,0,0,.10); font-size: 11.5px; line-height: 1.45; }
    .rcpt.a4 { width: 210mm; padding: 14mm 15mm 18mm; font-size: 13px; line-height: 1.55; box-shadow: 0 10px 30px rgba(0,0,0,.12); }
    .rcpt .receipt-logo { width: 16mm; height: 16mm; margin: 0 auto 6px; background-size: contain; background-position: center; background-repeat: no-repeat; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .rcpt h1 { font-size: 16px; margin: 0; text-align: center; letter-spacing: .02em; }
    .rcpt.a4 h1 { font-size: 22px; }
    .rcpt .shop-tagline { text-align: center; font-size: 10.5px; color: #555; margin-top: 2px; }
    .rcpt .shop-meta { text-align: center; font-size: 10.5px; margin-top: 2px; }
    .rcpt.a4 .shop-meta { font-size: 12px; }
    .rcpt .doc-title { text-align: center; font-weight: 700; margin: 8px 0 5px; text-transform: uppercase; letter-spacing: .1em; font-size: 12px; }
    .rcpt.a4 .doc-title { font-size: 14px; }
    .rcpt .rev-banner { margin: 6px 0 2px; border: 2px solid #b91c1c; color: #b91c1c; text-align: center; font-weight: 700; letter-spacing: .08em; padding: 4px 6px; font-size: 12px; }
    .rcpt .row { display: flex; justify-content: space-between; gap: 10px; }
    .rcpt .row span:last-child { text-align: right; }
    .rcpt .sep { border-top: 1px dashed #444; margin: 6px 0; }
    .rcpt table { width: 100%; border-collapse: collapse; }
    .rcpt th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid #333; padding: 3px 0; }
    .rcpt td { padding: 3px 0; vertical-align: top; }
    .rcpt th + th, .rcpt td + td { padding-left: 8px; }
    .rcpt .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .rcpt .item-sub { display: block; margin-top: 1px; font-size: 10px; color: #555; }
    .rcpt.a4 .item-sub { display: none; }
    .rcpt:not(.a4) .col-qty, .rcpt:not(.a4) .col-rate { display: none; }
    .rcpt .total-row { font-weight: 700; font-size: 13px; }
    .rcpt.a4 .total-row { font-size: 15px; }
    .rcpt .muted { color: #555; }
    .rcpt .foot { text-align: center; margin-top: 10px; font-size: 10.5px; }
    .rcpt.a4 .foot { font-size: 12px; }
    @media print {
      html, body { background: #fff !important; }
      .rcpt-page { padding: 0 !important; background: #fff !important; display: block !important; min-height: 0 !important; }
      .no-print { display: none !important; }
      .rcpt { box-shadow: none !important; width: auto !important; max-width: none !important; padding: 0 !important; margin: 0 !important; font-size: 11px; }
      .rcpt.a4 { font-size: 12.5px; }
      @page { size: ${isA4 ? "A4" : "80mm 297mm"}; margin: ${isA4 ? "12mm" : "3mm"}; }
    }
  `;

  return (
    <div className="rcpt-page">
      <style>{css}</style>
      <ReceiptToolbar auto={autoPrint} saleId={sale.id} size={isA4 ? "a4" : "80"} />

      <article className={isA4 ? "rcpt a4" : "rcpt"}>
        {company?.logoDataUrl ? (
          <div
            className="receipt-logo"
            role="img"
            aria-label={`${company.name} logo`}
            style={{ backgroundImage: `url("${company.logoDataUrl}")` }}
          />
        ) : null}
        <h1>{company?.name ?? "Parlour POS"}</h1>
        {company?.tagline ? <div className="shop-tagline">{company.tagline}</div> : null}
        <div className="shop-meta">
          {company?.address ? <div>{company.address}</div> : null}
          {company?.phone ? <div>Phone: {company.phone}</div> : null}
          {company?.email ? <div>{company.email}</div> : null}
          {company?.website ? <div>{company.website}</div> : null}
          {taxId ? <div>{taxIdLabel} {taxId}</div> : null}
          {company?.registrationNo ? <div>Reg. No.: {company.registrationNo}</div> : null}
        </div>

        <div className="doc-title">{docTitle}</div>
        {sale.voucher.status === "REVERSED" ? (
          <div className="rev-banner">
            REVERSED{sale.voucher.reversedBy ? ` by ${sale.voucher.reversedBy.voucherNo}` : ""}
          </div>
        ) : null}

        <div className="row"><span>Bill No.</span><span>{sale.invoiceNo}</span></div>
        <div className="row"><span>AD Date</span><span>{formatAdReadable(sale.adDate)}</span></div>
        <div className="row"><span>BS Date</span><span>{formatBsReadable(adToBs(sale.adDate))}</span></div>
        {sale.dueBsDate ? (
          <div className="row"><span>Due date</span><span>{formatBsReadable(sale.dueBsDate)} BS</span></div>
        ) : null}
        <div className="row"><span>Customer</span><span>{sale.customer ? sale.customer.name : "Walk-in"}</span></div>
        {sale.customer?.phone ? (
          <div className="row"><span>Phone</span><span>{sale.customer.phone}</span></div>
        ) : null}
        <div className="row"><span>Cashier</span><span>{sale.cashier.name}</span></div>

        <div className="sep" />

        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="num col-qty">Qty</th>
              <th className="num col-rate">Rate</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((item) => (
              <tr key={item.id}>
                <td>
                  {item.itemName}
                  {item.kind === "SERVICE" ? <span className="muted"> (service)</span> : null}
                  {item.staffName ? <span className="muted"> · {item.staffName}</span> : null}
                  {item.discountPaisa > 0 ? (
                    <span className="item-sub">Less discount: {formatNPR(item.discountPaisa)}</span>
                  ) : null}
                  <span className="item-sub">
                    {formatQtyFromMilli(item.qtyMilli)} {item.unit} × {formatNPR(item.unitPricePaisa)}
                  </span>
                </td>
                <td className="num col-qty">
                  {formatQtyFromMilli(item.qtyMilli)} {item.unit}
                </td>
                <td className="num col-rate">{formatNPR(item.unitPricePaisa)}</td>
                <td className="num">{formatNPR(item.lineTotalPaisa - item.discountPaisa)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="sep" />

        <div className="row"><span>Subtotal</span><span>{formatNPR(sale.subtotalPaisa)}</span></div>
        {lineDiscountTotal > 0 ? (
          <div className="row"><span>Line discounts</span><span>-{formatNPR(lineDiscountTotal)}</span></div>
        ) : null}
        {sale.discountPaisa > 0 ? (
          <div className="row"><span>Discount</span><span>-{formatNPR(sale.discountPaisa)}</span></div>
        ) : null}
        {sale.vatPaisa > 0 ? (
          <>
            <div className="row"><span>Taxable value</span><span>{formatNPR(taxablePaisa)}</span></div>
            <div className="row"><span>VAT ({sale.vatRatePercent}%)</span><span>{formatNPR(sale.vatPaisa)}</span></div>
          </>
        ) : null}
        <div className="row total-row"><span>Total</span><span>{formatNPR(sale.totalPaisa)}</span></div>

        <div className="sep" />

        <div className="row"><span>Payment</span><span /></div>
        {sale.payments.map((p) => (
          <div className="row" key={p.id}>
            <span>
              {paymentModeLabel(p.mode, p.bankAccount?.name)}
              {p.mode === "BANK" && p.provider ? (
                <span className="muted">
                  {" "}· {providerLabel(p.provider)}
                  {p.providerTxnId ? ` · ${p.providerTxnId}` : ""}
                </span>
              ) : null}
            </span>
            <span>
              {formatNPR(p.amountPaisa)}
              {p.feePaisa > 0 ? (
                <span className="muted">
                  {" "}(fee {formatNPR(p.feePaisa)}, net {formatNPR(p.amountPaisa - p.feePaisa)})
                </span>
              ) : null}
            </span>
          </div>
        ))}

        {sale.customer && remainingDuePaisa !== null ? (
          <>
            <div className="sep" />
            <div className="row">
              <span>Remaining due</span>
              <span>{formatNPR(remainingDuePaisa)}</span>
            </div>
          </>
        ) : null}

        <div className="sep" />

        <div className="foot">
          <div>Thank you! Please visit again.</div>
          <div className="muted">Voucher: {sale.voucher.voucherNo}</div>
        </div>
      </article>
    </div>
  );
}
