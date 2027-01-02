import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Plus } from "lucide-react";
import { requirePermission, userHasPermission } from "@/lib/auth/current-user";
import { studentAdvanceBalancePaisa } from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
import { formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { enrollmentDuePaisa, enrollmentPaidPaisa } from "@/lib/academy-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import { pageOffset, parsePage } from "@/lib/pagination";
import {
  REGISTER_SEARCH_MAX,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import {
  ApplyAdvanceForm,
  CollectFeeForm,
  FeeAdvanceForm,
  RefundFeeForm,
  WaiveFeeForm,
} from "../fee-forms";

export const metadata: Metadata = { title: "Fees & Dues" };

const ADJUSTMENT_LABELS: Record<string, string> = {
  WAIVER: "Waiver",
  REFUND: "Refund",
  ADVANCE_APPLY: "Advance applied",
};

const DONE_LABELS: Record<string, string> = {
  advance: "Advance applied to the student fee.",
  waiver: "Fee waiver posted.",
  refund: "Fee refund posted.",
};

export default async function AcademyFeesPage({
  searchParams,
}: {
  searchParams: Promise<{
    collected?: string;
    student?: string;
    enrollment?: string;
    done?: string;
    rpage?: string;
    apage?: string;
    action?: string;
    q?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  const user = await requirePermission("academy.fees");
  const canAdjustFees = await userHasPermission(user, "academy.fee_adjustments");
  const params = await searchParams;
  const {
    collected,
    student: selectedStudent,
    enrollment: selectedEnrollment,
    done,
    rpage,
    apage,
    action,
  } = params;
  const receiptPage = parsePage(rpage);
  const adjustmentPage = parsePage(apage);
  const PAGE_SIZE = 20;
  const q = filterText(params.q);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const adRange = registerDateRange(dateFilter);
  const receiptWhere: Prisma.StudentFeeReceiptWhereInput = {};
  if (q) {
    receiptWhere.OR = [
      { receiptNo: { contains: q } },
      { note: { contains: q } },
      { student: { is: { name: { contains: q } } } },
    ];
  }
  if (adRange) receiptWhere.adDate = adRange;
  const adjustmentWhere: Prisma.FeeAdjustmentWhereInput = {};
  if (q) {
    adjustmentWhere.OR = [
      { adjustmentNo: { contains: q } },
      { note: { contains: q } },
      { student: { is: { name: { contains: q } } } },
    ];
  }
  if (adRange) adjustmentWhere.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = (q ? 1 : 0) + dateFilter.activeCount;
  const listSearch = {
    ...filterQuery,
    rpage: rpage || undefined,
    apage: apage || undefined,
  };
  const closeParams = new URLSearchParams();
  if (rpage) closeParams.set("rpage", rpage);
  if (apage) closeParams.set("apage", apage);
  for (const [key, value] of Object.entries(filterQuery)) {
    if (value) closeParams.set(key, value);
  }
  const closeHref = closeParams.size > 0 ? `/academy/fees?${closeParams.toString()}` : "/academy/fees";
  const actionHref = (name: string) => {
    const params = new URLSearchParams(closeParams);
    params.set("action", name);
    return `/academy/fees?${params.toString()}`;
  };
  const collectForDuesHref = (studentId: string, enrollmentId: string) => {
    const params = new URLSearchParams(closeParams);
    params.set("student", studentId);
    params.set("enrollment", enrollmentId);
    params.set("action", "collect");
    return `/academy/fees?${params.toString()}`;
  };

  const [students, enrollments, banks, receipts, totalReceipts, adjustments, totalAdjustments] =
    await Promise.all([
    prisma.student.findMany({ orderBy: { name: "asc" } }),
    prisma.enrollment.findMany({
      where: { status: { not: "DROPPED" } },
      orderBy: { adDate: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        batch: { include: { course: { select: { name: true } } } },
      },
    }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true }, type: { not: "QR_SETTLEMENT" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.studentFeeReceipt.findMany({
      where: receiptWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(receiptPage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        student: { select: { name: true } },
        enrollment: { select: { invoiceNo: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.studentFeeReceipt.count({ where: receiptWhere }),
    prisma.feeAdjustment.findMany({
      where: adjustmentWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(adjustmentPage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        student: { select: { name: true } },
        enrollment: { select: { invoiceNo: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.feeAdjustment.count({ where: adjustmentWhere }),
  ]);

  const today = nepalToday();
  const { rows, advances } = await prisma.$transaction(async (tx) => {
    const advanceRows: Array<{ studentId: string; advancePaisa: number }> = [];
    for (const s of students) {
      advanceRows.push({
        studentId: s.id,
        advancePaisa: Math.max(0, await studentAdvanceBalancePaisa(tx, s.id)),
      });
    }
    const list = [];
    for (const e of enrollments) {
      const duePaisa = Math.max(0, await enrollmentDuePaisa(tx, e.id));
      const paidPaisa = Math.max(0, await enrollmentPaidPaisa(tx, e.id));
      if (duePaisa <= 0 && paidPaisa <= 0) continue;
      list.push({
        id: e.id,
        studentId: e.studentId,
        studentName: e.student.name,
        courseName: e.batch.course.name,
        batchName: e.batch.name,
        invoiceNo: e.invoiceNo,
        bsDate: e.bsDate,
        dueBsDate: e.dueBsDate,
        dueAdDate: e.dueAdDate,
        status: e.status,
        netPayablePaisa: e.netPayablePaisa,
        duePaisa,
        paidPaisa,
      });
    }
    return { rows: list, advances: advanceRows };
  });

  const advanceByStudent = new Map(advances.map((a) => [a.studentId, a.advancePaisa]));
  const dues = rows
    .filter((r) => r.duePaisa > 0)
    .map((r) => ({
      ...r,
      overdueDays: r.dueAdDate
        ? Math.max(0, Math.floor((today.getTime() - r.dueAdDate.getTime()) / 86_400_000))
        : 0,
      label: `${r.studentName} — ${r.courseName} (${r.batchName}) · ${r.invoiceNo}`,
    }))
    .sort((a, b) => b.overdueDays - a.overdueDays || b.duePaisa - a.duePaisa);
  const totalDue = dues.reduce((s, d) => s + d.duePaisa, 0);

  const collectOptions = dues.map((d) => ({
    id: d.id,
    studentId: d.studentId,
    label: d.label,
    duePaisa: d.duePaisa,
  }));
  const activeStudents = students
    .filter((s) => s.status === "ACTIVE")
    .map((s) => ({ id: s.id, name: s.name }));
  const advanceStudents = students
    .filter((s) => (advanceByStudent.get(s.id) ?? 0) > 0)
    .map((s) => ({ id: s.id, name: s.name, advancePaisa: advanceByStudent.get(s.id) ?? 0 }));
  const refundOptions = rows
    .filter((r) => r.paidPaisa > 0)
    .map((r) => ({
      id: r.id,
      label: `${r.studentName} — ${r.courseName} (${r.batchName}) · ${r.invoiceNo}`,
      paidPaisa: r.paidPaisa,
    }));
  const defaultEnrollmentId = dues.find((d) => d.id === selectedEnrollment)?.id;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Fees &amp; Dues</h1>
          <p className="text-sm text-muted-foreground">
            Collect academy fees by cash or bank. Outstanding total:{" "}
            <span className="font-semibold text-foreground">{formatNPR(totalDue)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {collectOptions.length > 0 ? (
            <Button asChild>
              <Link href={actionHref("collect")} scroll={false}>
                <Plus className="h-4 w-4" /> Collect fee
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="No outstanding fee to collect right now.">
              <Plus className="h-4 w-4" /> Collect fee
            </Button>
          )}
          {activeStudents.length > 0 ? (
            <Button asChild>
              <Link href={actionHref("advance")} scroll={false}>
                <Plus className="h-4 w-4" /> Fee advance
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="No active students. Add a student profile first.">
              <Plus className="h-4 w-4" /> Fee advance
            </Button>
          )}
          {canAdjustFees &&
            (collectOptions.length > 0 ? (
              <Button asChild>
                <Link href={actionHref("waive")} scroll={false}>
                  <Plus className="h-4 w-4" /> Waive fee
                </Link>
              </Button>
            ) : (
              <Button type="button" disabled title="No unpaid fee to waive.">
                <Plus className="h-4 w-4" /> Waive fee
              </Button>
            ))}
          {canAdjustFees &&
            (advanceStudents.length > 0 ? (
              <Button asChild>
                <Link href={actionHref("apply-advance")} scroll={false}>
                  <Plus className="h-4 w-4" /> Apply advance
                </Link>
              </Button>
            ) : (
              <Button type="button" disabled title="No advance fee balance to apply.">
                <Plus className="h-4 w-4" /> Apply advance
              </Button>
            ))}
          {canAdjustFees &&
            (refundOptions.length > 0 ? (
              <Button asChild>
                <Link href={actionHref("refund")} scroll={false}>
                  <Plus className="h-4 w-4" /> Refund fee
                </Link>
              </Button>
            ) : (
              <Button type="button" disabled title="No paid fee to refund.">
                <Plus className="h-4 w-4" /> Refund fee
              </Button>
            ))}
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/students">Students</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/courses">Courses &amp; Batches</Link>
          </Button>
          {selectedStudent && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/academy/students/${selectedStudent}`}>Open student profile</Link>
            </Button>
          )}
        </div>
      </div>

      {collected && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Receipt {collected} posted. Student fee balance is updated.
        </div>
      )}
      {done && DONE_LABELS[done] && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> {DONE_LABELS[done]}
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Outstanding fees</CardTitle>
            <Badge variant="secondary">{dues.length}</Badge>
          </div>
          <CardDescription>Unpaid student fee invoices. Overdue days use the fee due date.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {dues.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No outstanding student fees. Admissions will appear here.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Student</th>
                    <th className="px-3 py-1.5 font-medium">Course / batch</th>
                    <th className="px-3 py-1.5 font-medium">Invoice</th>
                    <th className="px-3 py-1.5 font-medium">Due date</th>
                    <th className="px-3 py-1.5 text-right font-medium">Overdue</th>
                    <th className="px-3 py-1.5 text-right font-medium">Net payable</th>
                    <th className="px-3 py-1.5 text-right font-medium">Paid</th>
                    <th className="px-3 py-1.5 text-right font-medium">Due</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {dues.map((d) => (
                    <tr key={d.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-medium">{d.studentName}</td>
                      <td className="px-3 py-1.5 text-xs">
                        <p>{d.courseName}</p>
                        <p className="text-muted-foreground">{d.batchName}</p>
                      </td>
                      <td className="px-3 py-1.5 font-mono text-xs">{d.invoiceNo}</td>
                      <td className="px-3 py-1.5 text-xs">
                        {d.dueBsDate ? formatBsReadable(d.dueBsDate) : "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right text-xs">
                        {d.overdueDays > 0 ? (
                          <span className="font-semibold text-destructive">{d.overdueDays} days</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(d.netPayablePaisa)}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(d.paidPaisa)}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">{formatNPR(d.duePaisa)}</td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={collectForDuesHref(d.studentId, d.id)} scroll={false}>
                            Collect
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {!canAdjustFees && (
        <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
          A role with Fee Adjustments permission can post fee waivers, apply advance fees and
          make refunds.
        </p>
      )}

      <RegisterFilterCard
        action="/academy/fees"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalReceipts + totalAdjustments}
        resultLabel="fee records"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Receipt no., voucher no., student or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent fee receipts</CardTitle>
              <Badge variant="secondary">{totalReceipts}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {receipts.length === 0 ? (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">
                {activeFilterCount > 0 ? (
                  <>
                    No fee receipts match these filters.{" "}
                    <Link href="/academy/fees" className="font-medium text-primary hover:underline">
                      Clear filters
                    </Link>
                  </>
                ) : dateFilter.isDefault ? (
                  "No fee receipts in the current fiscal year. Change the BS date range, month or quarter."
                ) : (
                  "No fee receipts yet."
                )}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Receipt</th>
                      <th className="px-3 py-1.5 font-medium">Student</th>
                      <th className="px-3 py-1.5 font-medium">For</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-1.5 font-medium">Mode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipts.map((r) => (
                      <tr key={r.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">
                          <Link href={`/academy/receipt/${r.id}`} className="font-mono underline-offset-2 hover:underline">
                            {r.receiptNo}
                          </Link>
                          <span className="block text-muted-foreground">{formatBsReadable(r.bsDate)}</span>
                        </td>
                        <td className="px-3 py-1.5 text-xs">{r.student.name}</td>
                        <td className="px-3 py-1.5 text-xs">
                          {r.kind === "ADVANCE" ? "Fee advance" : r.enrollment?.invoiceNo ?? "—"}
                          {r.voucher.status === "REVERSED" && (
                            <span className="block text-[11px] text-muted-foreground">Reversed</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(r.amountPaisa)}</td>
                        <td className="px-3 py-1.5 text-xs">
                          {r.mode === "BANK" ? r.bankAccount?.name ?? "Bank" : "Cash"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={receiptPage}
              totalItems={totalReceipts}
              pageSize={PAGE_SIZE}
              basePath="/academy/fees"
              searchParams={listSearch}
              pageParam="rpage"
              itemLabel="receipts"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent adjustments</CardTitle>
              <Badge variant="secondary">{totalAdjustments}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {adjustments.length === 0 ? (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">
                {activeFilterCount > 0 ? (
                  <>
                    No fee adjustments match these filters.{" "}
                    <Link href="/academy/fees" className="font-medium text-primary hover:underline">
                      Clear filters
                    </Link>
                  </>
                ) : dateFilter.isDefault ? (
                  "No fee adjustments in the current fiscal year. Change the BS date range, month or quarter."
                ) : (
                  "No adjustments yet."
                )}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Voucher</th>
                      <th className="px-3 py-1.5 font-medium">Student</th>
                      <th className="px-3 py-1.5 font-medium">Type</th>
                      <th className="px-3 py-1.5 font-medium">For</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-1.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adjustments.map((a) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">
                          <Link href={`/reversals/${a.voucherId}`} className="font-mono underline-offset-2 hover:underline">
                            {a.adjustmentNo}
                          </Link>
                          <span className="block text-muted-foreground">{formatBsReadable(a.bsDate)}</span>
                        </td>
                        <td className="px-3 py-1.5 text-xs">{a.student.name}</td>
                        <td className="px-3 py-1.5 text-xs">{ADJUSTMENT_LABELS[a.kind] ?? a.kind}</td>
                        <td className="px-3 py-1.5 text-xs">{a.enrollment?.invoiceNo ?? "—"}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(a.amountPaisa)}</td>
                        <td className="px-3 py-1.5">
                          <Badge variant={a.voucher.status === "REVERSED" ? "warning" : "success"}>
                            {a.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={adjustmentPage}
              totalItems={totalAdjustments}
              pageSize={PAGE_SIZE}
              basePath="/academy/fees"
              searchParams={listSearch}
              pageParam="apage"
              itemLabel="adjustments"
            />
          </CardContent>
        </Card>
      </div>

      {action === "collect" && collectOptions.length > 0 && (
        <QuickActionDialog
          title="Collect course fee"
          description="Partial or full fee receipt against one admission invoice."
          closeHref={closeHref}
        >
          <CollectFeeForm
            enrollments={collectOptions}
            banks={banks}
            defaultEnrollmentId={defaultEnrollmentId}
          />
        </QuickActionDialog>
      )}
      {action === "advance" && activeStudents.length > 0 && (
        <QuickActionDialog
          title="Receive fee advance"
          description="Fee collected before admission. Apply it to a fee later."
          closeHref={closeHref}
        >
          <FeeAdvanceForm students={activeStudents} banks={banks} />
        </QuickActionDialog>
      )}
      {canAdjustFees && action === "waive" && collectOptions.length > 0 && (
        <QuickActionDialog
          title="Waive fee"
          description="Reduce an unpaid fee due."
          closeHref={closeHref}
        >
          <WaiveFeeForm enrollments={collectOptions} />
        </QuickActionDialog>
      )}
      {canAdjustFees && action === "apply-advance" && advanceStudents.length > 0 && (
        <QuickActionDialog
          title="Apply advance"
          description="Use a student's advance balance on a fee due."
          closeHref={closeHref}
        >
          <ApplyAdvanceForm students={advanceStudents} enrollments={collectOptions} />
        </QuickActionDialog>
      )}
      {canAdjustFees && action === "refund" && refundOptions.length > 0 && (
        <QuickActionDialog
          title="Refund fee"
          description="Refund a paid fee by cash or bank."
          closeHref={closeHref}
        >
          <RefundFeeForm enrollments={refundOptions} banks={banks} />
        </QuickActionDialog>
      )}
    </div>
  );
}
