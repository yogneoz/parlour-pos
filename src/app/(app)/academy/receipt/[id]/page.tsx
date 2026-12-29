import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatDualDate } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/reports/print-button";

export const metadata: Metadata = { title: "Fee Receipt" };

export default async function AcademyReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const [receipt, company] = await Promise.all([
    prisma.studentFeeReceipt.findUnique({
      where: { id },
      include: {
        student: { select: { name: true, studentNo: true, phone: true } },
        enrollment: {
          include: { batch: { include: { course: { select: { name: true } } } } },
        },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true, voucherNo: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.companyProfile.findUnique({ where: { id: 1 } }),
  ]);
  if (!receipt) notFound();
  const reversed = receipt.voucher.status === "REVERSED";

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button asChild variant="outline" size="sm">
          <Link href="/academy/fees">
            <ArrowLeft className="h-4 w-4" /> Fees &amp; Dues
          </Link>
        </Button>
        <PrintButton />
      </div>

      <div className="rounded-xl border bg-white p-8 text-sm text-slate-900 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-xl font-bold">{company?.name ?? "Parlour POS"}</h1>
            <p className="text-xs text-slate-600">{company?.address ?? ""}</p>
            {company?.phone && <p className="text-xs text-slate-600">Phone: {company.phone}</p>}
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">Academy Fee Receipt</p>
            <p className="font-mono text-xs">{receipt.receiptNo}</p>
            <p className="text-xs">{formatDualDate(receipt.adDate)}</p>
            {reversed && <Badge variant="warning">Reversed</Badge>}
          </div>
        </div>

        <div className="mt-5 grid gap-2 text-sm">
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <span className="font-semibold">Student</span>
            <span>
              {receipt.student.name} (<span className="font-mono">{receipt.student.studentNo}</span>)
            </span>
          </div>
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <span className="font-semibold">Phone</span>
            <span>{receipt.student.phone || "—"}</span>
          </div>
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <span className="font-semibold">Payment for</span>
            <span>
              {receipt.kind === "ADVANCE"
                ? "Fee advance"
                : `${receipt.enrollment?.batch.course.name ?? "Course"} — ${receipt.enrollment?.batch.name ?? ""} (${receipt.enrollment?.invoiceNo ?? ""})`}
            </span>
          </div>
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <span className="font-semibold">Received in</span>
            <span>{receipt.mode === "BANK" ? receipt.bankAccount?.name ?? "Bank" : "Cash"}</span>
          </div>
          {receipt.note && (
            <div className="grid grid-cols-[140px_1fr] gap-2">
              <span className="font-semibold">Note</span>
              <span>{receipt.note}</span>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between rounded-md bg-slate-100 px-4 py-3">
          <span className="font-semibold">Amount received</span>
          <span className="font-mono text-lg font-bold">{formatNPR(receipt.amountPaisa)}</span>
        </div>

        <p className="mt-4 text-[11px] text-slate-600">
          Voucher {receipt.voucher.voucherNo}. Received by {receipt.createdBy.name}.{" "}
          {receipt.kind === "ADVANCE"
            ? "Held as a fee advance until applied to an admission invoice."
            : "Credited against the student fee receivable."}
        </p>

        <div className="mt-10 grid grid-cols-2 gap-8 text-xs">
          <div className="border-t pt-1">Student / guardian signature</div>
          <div className="border-t pt-1">Authorised signature</div>
        </div>
      </div>
    </div>
  );
}
