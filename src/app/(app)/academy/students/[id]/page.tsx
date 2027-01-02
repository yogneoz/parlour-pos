import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { studentAdvanceBalancePaisa, studentReceivablePaisa } from "@/lib/accounting/control-accounts";
import { CODES } from "@/lib/coa";
import { prisma } from "@/lib/db";
import { formatAdDate, formatBsReadable, formatDualDate, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { enrollmentDuePaisa, enrollmentPaidPaisa } from "@/lib/academy-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { EnrollForm, EnrollmentStatusForm } from "../../student-forms";

export const metadata: Metadata = { title: "Student Profile" };

const ADJUSTMENT_LABELS: Record<string, string> = {
  WAIVER: "Waiver",
  REFUND: "Refund",
  ADVANCE_APPLY: "Advance applied",
};

export default async function StudentProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ enrolled?: string; updated?: string; action?: string }>;
}) {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const { id } = await params;
  const { enrolled, updated, action } = await searchParams;

  const student = await prisma.student.findUnique({
    where: { id },
    include: {
      enrollments: {
        orderBy: { adDate: "desc" },
        include: {
          batch: { include: { course: { select: { name: true, code: true } } } },
          voucher: { select: { id: true, status: true } },
        },
      },
      feeReceipts: {
        orderBy: { adDate: "desc" },
        include: {
          enrollment: { select: { invoiceNo: true } },
          bankAccount: { select: { name: true } },
          voucher: { select: { status: true } },
        },
      },
      feeAdjustments: {
        orderBy: { adDate: "desc" },
        include: {
          enrollment: { select: { invoiceNo: true } },
          bankAccount: { select: { name: true } },
          voucher: { select: { status: true } },
        },
      },
    },
  });
  if (!student) notFound();

  const [enrollmentBalances, balances, batches, statementLines] = await Promise.all([
    prisma.$transaction(async (tx) => {
      const out: Array<{ id: string; duePaisa: number; paidPaisa: number }> = [];
      for (const e of student.enrollments) {
        out.push({
          id: e.id,
          duePaisa: Math.max(0, await enrollmentDuePaisa(tx, e.id)),
          paidPaisa: Math.max(0, await enrollmentPaidPaisa(tx, e.id)),
        });
      }
      return out;
    }),
    prisma.$transaction(async (tx) => ({
      duePaisa: Math.max(0, await studentReceivablePaisa(tx, student.id)),
      advancePaisa: Math.max(0, await studentAdvanceBalancePaisa(tx, student.id)),
    })),
    prisma.batch.findMany({
      where: { status: "ACTIVE", course: { active: true } },
      orderBy: { createdAt: "desc" },
      include: { course: { select: { name: true, code: true, defaultFeePaisa: true } } },
    }),
    prisma.voucherLine.findMany({
      where: {
        partyType: "STUDENT",
        partyId: student.id,
        account: { code: { in: [CODES.STUDENT_RECEIVABLE, CODES.STUDENT_ADVANCES] } },
      },
      include: {
        voucher: {
          select: { id: true, voucherNo: true, type: true, bsDate: true, status: true, narration: true },
        },
        account: { select: { code: true, name: true } },
      },
    }),
  ]);
  const enrollmentBalanceById = new Map(enrollmentBalances.map((b) => [b.id, b]));
  statementLines.sort((a, b) => {
    const diff = a.voucher.bsDate.localeCompare(b.voucher.bsDate);
    return diff !== 0 ? diff : a.createdAt.getTime() - b.createdAt.getTime();
  });

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{student.name}</h1>
            <Badge
              variant={student.status === "ACTIVE" ? "success" : student.status === "DROPPED" ? "warning" : "muted"}
            >
              {student.status === "ACTIVE" ? "Active" : student.status === "COMPLETED" ? "Completed" : "Dropped"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono">{student.studentNo}</span>
            {student.admissionBsDate ? ` · admitted ${formatBsReadable(student.admissionBsDate)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin &&
            (student.status === "ACTIVE" && batches.length > 0 ? (
              <Button asChild>
                <Link href={`/academy/students/${student.id}?action=enroll`} scroll={false}>
                  <Plus className="h-4 w-4" /> New admission
                </Link>
              </Button>
            ) : (
              <Button
                type="button"
                disabled
                title={
                  student.status !== "ACTIVE"
                    ? "Set the student status to Active before a new admission."
                    : "No active batches. Create one under Courses & Batches."
                }
              >
                <Plus className="h-4 w-4" /> New admission
              </Button>
            ))}
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/students">
              <ArrowLeft className="h-4 w-4" /> Students
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/academy/fees?student=${student.id}&action=collect`} scroll={false}>
              Collect fee
            </Link>
          </Button>
          {isAdmin && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/academy/students?edit=${student.id}`} scroll={false}>
                Edit profile
              </Link>
            </Button>
          )}
        </div>
      </div>

      {enrolled && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Admission invoice {enrolled} posted. Fee is now receivable.
        </div>
      )}
      {updated === "status" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Enrollment status updated.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Student profile</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Phone</p>
              <p>{student.phone || "—"}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Admission date</p>
              <p>{student.admissionAdDate ? formatDualDate(student.admissionAdDate) : "—"}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Guardian</p>
              <p>{student.guardianName || "—"}</p>
              <p className="text-xs text-muted-foreground">{student.guardianPhone || ""}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Address</p>
              <p>{student.address || "—"}</p>
            </div>
            {student.notes && (
              <div className="sm:col-span-2">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Notes</p>
                <p className="whitespace-pre-line">{student.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Fee due</CardDescription>
              <CardTitle className="font-mono text-xl">{formatNPR(balances.duePaisa)}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">Account 1150 receivable</CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Advance fee balance</CardDescription>
              <CardTitle className="font-mono text-xl">{formatNPR(balances.advancePaisa)}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">Account 2170 to apply to a fee</CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Enrollments</CardTitle>
            <Badge variant="secondary">{student.enrollments.length}</Badge>
          </div>
          <CardDescription>Each admission is an invoice. Collect fees, waive dues or request a refund from Fees &amp; Dues.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {student.enrollments.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
              No admission yet. {isAdmin ? "Use the New admission button above to admit this student to a batch." : "An admin can admit the student."}
            </p>
          ) : (
            student.enrollments.map((e) => {
              const bal = enrollmentBalanceById.get(e.id);
              const due = bal?.duePaisa ?? 0;
              const paid = bal?.paidPaisa ?? 0;
              return (
                <div key={e.id} className="rounded-lg border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">
                        {e.batch.course.name} — {e.batch.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{e.invoiceNo}</span> · enrolled {formatBsReadable(e.bsDate)}
                        {e.dueBsDate ? ` · due ${formatBsReadable(e.dueBsDate)}` : ""}
                      </p>
                    </div>
                    <Badge
                      variant={e.status === "ACTIVE" ? "success" : e.status === "DROPPED" ? "warning" : "muted"}
                    >
                      {e.status === "ACTIVE" ? "Active" : e.status === "COMPLETED" ? "Completed" : "Dropped"}
                      {e.voucher.status === "REVERSED" ? " · Invoice reversed" : ""}
                    </Badge>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                    <div>
                      <p className="text-muted-foreground">Course fee</p>
                      <p className="font-mono">{formatNPR(e.grossFeePaisa)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Discount</p>
                      <p className="font-mono">{formatNPR(e.discountPaisa)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Net payable</p>
                      <p className="font-mono">{formatNPR(e.netPayablePaisa)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Paid</p>
                      <p className="font-mono">{formatNPR(paid)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Due</p>
                      <p className="font-mono font-semibold">{formatNPR(due)}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap gap-2">
                      {due > 0 && e.status !== "DROPPED" && (
                        <Button asChild variant="outline" size="sm">
                          <Link
                            href={`/academy/fees?student=${student.id}&enrollment=${e.id}&action=collect`}
                            scroll={false}
                          >
                            Collect fee
                          </Link>
                        </Button>
                      )}
                      {isAdmin && e.status !== "DROPPED" && (
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/academy/fees?student=${student.id}&enrollment=${e.id}`}>
                            Waiver / advance / refund
                          </Link>
                        </Button>
                      )}
                    </div>
                    {isAdmin && (
                      <EnrollmentStatusForm enrollmentId={e.id} studentId={student.id} status={e.status} />
                    )}
                  </div>
                  {e.notes && <p className="mt-2 text-xs text-muted-foreground">Note: {e.notes}</p>}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Fee receipts</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {student.feeReceipts.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-muted-foreground">No fee receipts yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Receipt</th>
                      <th className="px-3 py-1.5 font-medium">For</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-1.5 font-medium">Mode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {student.feeReceipts.map((r) => (
                      <tr key={r.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">
                          <Link href={`/academy/receipt/${r.id}`} className="font-mono underline-offset-2 hover:underline">
                            {r.receiptNo}
                          </Link>
                          <span className="block text-muted-foreground">{formatBsReadable(r.bsDate)}</span>
                        </td>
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
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Waivers, advances and refunds</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {student.feeAdjustments.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-muted-foreground">No fee adjustments yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Voucher</th>
                      <th className="px-3 py-1.5 font-medium">Type</th>
                      <th className="px-3 py-1.5 font-medium">For</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {student.feeAdjustments.map((a) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">
                          <Link href={`/reversals/${a.voucherId}`} className="font-mono underline-offset-2 hover:underline">
                            {a.adjustmentNo}
                          </Link>
                          <span className="block text-muted-foreground">{formatBsReadable(a.bsDate)}</span>
                        </td>
                        <td className="px-3 py-1.5 text-xs">{ADJUSTMENT_LABELS[a.kind] ?? a.kind}</td>
                        <td className="px-3 py-1.5 text-xs">{a.enrollment?.invoiceNo ?? "—"}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(a.amountPaisa)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Student fee statement</CardTitle>
            <Badge variant="secondary">{statementLines.length}</Badge>
          </div>
          <CardDescription>
            Voucher lines on Student Fee Receivable (1150) and Student Fee Advances (2170) for this
            student. Reversed vouchers and reversals both appear and net to zero.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {statementLines.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">No fee entries yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Date (BS)</th>
                    <th className="px-3 py-1.5 font-medium">Voucher</th>
                    <th className="px-3 py-1.5 font-medium">Account</th>
                    <th className="px-3 py-1.5 font-medium">Description</th>
                    <th className="px-3 py-1.5 text-right font-medium">Debit</th>
                    <th className="px-3 py-1.5 text-right font-medium">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {statementLines.map((l) => (
                    <tr key={l.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 text-xs">{formatBsReadable(l.voucher.bsDate)}</td>
                      <td className="px-3 py-1.5 text-xs">
                        <Link href={`/reversals/${l.voucher.id}`} className="font-mono underline-offset-2 hover:underline">
                          {l.voucher.voucherNo}
                        </Link>
                        {l.voucher.status === "REVERSED" && (
                          <span className="ml-1 text-[11px] text-muted-foreground">(reversed)</span>
                        )}
                        {l.voucher.type === "REVERSAL" && (
                          <span className="ml-1 text-[11px] text-muted-foreground">(reversal)</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        <span className="font-mono">{l.account.code}</span> {l.account.name}
                      </td>
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">
                        {l.narration || l.voucher.narration || "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {l.debitPaisa > 0 ? formatNPR(l.debitPaisa) : "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {l.creditPaisa > 0 ? formatNPR(l.creditPaisa) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {isAdmin && action === "enroll" && (
        <QuickActionDialog
          title="New admission"
          description={
            student.status === "ACTIVE"
              ? "Admit this student to an active batch and post the fee invoice."
              : "This student is not active. Set the student status to Active before a new admission."
          }
          closeHref={`/academy/students/${student.id}`}
        >
          {student.status !== "ACTIVE" ? (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              Student status is {student.status.toLowerCase()}.
            </p>
          ) : batches.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              No active batches. Create one under Courses &amp; Batches.
            </p>
          ) : (
            <EnrollForm
              studentId={student.id}
              defaultDate={formatAdDate(nepalToday())}
              batches={batches.map((b) => ({
                id: b.id,
                label: `${b.batchNo} — ${b.name} (${b.course.name}) · default fee ${formatNPR(b.course.defaultFeePaisa)}`,
                defaultFeePaisa: b.course.defaultFeePaisa,
              }))}
            />
          )}
        </QuickActionDialog>
      )}
    </div>
  );
}
