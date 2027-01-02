import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, UserPlus, UserRound } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { studentAdvanceBalancePaisa, studentReceivablePaisa } from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
import { formatAdDate, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import { StudentForm } from "../student-forms";

export const metadata: Metadata = { title: "Students" };

const STUDENT_STATUSES = ["ACTIVE", "COMPLETED", "DROPPED"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "ACTIVE", label: "Active" },
  { value: "COMPLETED", label: "Completed" },
  { value: "DROPPED", label: "Dropped" },
];

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    saved?: string;
    edit?: string;
    add?: string;
    batch?: FilterParam;
    q?: FilterParam;
    status?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("academy.students");
  const isAdmin = true;
  const params = await searchParams;
  const { saved, edit, add } = params;
  const query = filterText(params.q);
  const status = filterOption(params.status, STUDENT_STATUSES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });

  const batches = await prisma.batch.findMany({
    orderBy: { createdAt: "desc" },
    include: { course: { select: { name: true } } },
  });
  const selectedBatch = params.batch
    ? batches.find((b) => b.id === filterText(params.batch, 64))
    : undefined;
  const batchFilter = selectedBatch?.id ?? "";
  const activeFilterCount =
    [query, batchFilter, status].filter(Boolean).length + dateFilter.activeCount;
  const studentWhere: Prisma.StudentWhereInput = {};
  if (batchFilter) studentWhere.enrollments = { some: { batchId: batchFilter } };
  if (status) studentWhere.status = status;
  if (query) {
    studentWhere.OR = [
      { name: { contains: query } },
      { phone: { contains: query } },
      { studentNo: { contains: query } },
      { guardianName: { contains: query } },
    ];
  }
  const admissionRange = registerDateRange(dateFilter);
  if (admissionRange) studentWhere.admissionAdDate = admissionRange;

  const students = await prisma.student.findMany({
    where: studentWhere,
    orderBy: { name: "asc" },
    include: {
      enrollments: {
        orderBy: { adDate: "desc" },
        include: { batch: { include: { course: { select: { name: true } } } } },
      },
    },
  });

  const balances = await prisma.$transaction(async (tx) => {
    const out: Array<{ id: string; duePaisa: number; advancePaisa: number }> = [];
    for (const s of students) {
      out.push({
        id: s.id,
        duePaisa: Math.max(0, await studentReceivablePaisa(tx, s.id)),
        advancePaisa: Math.max(0, await studentAdvanceBalancePaisa(tx, s.id)),
      });
    }
    return out;
  });
  const balanceById = new Map(balances.map((b) => [b.id, b]));

  const editing = edit && isAdmin ? students.find((s) => s.id === edit) : undefined;
  const adding = add === "1";
  const closeParams = new URLSearchParams();
  if (query) closeParams.set("q", query);
  if (batchFilter) closeParams.set("batch", batchFilter);
  if (status) closeParams.set("status", status);
  for (const [key, value] of Object.entries(dateFilter.query)) {
    if (value) closeParams.set(key, value);
  }
  const closeHref = closeParams.size > 0 ? `/academy/students?${closeParams.toString()}` : "/academy/students";
  const editHref = (id: string) => {
    const params = new URLSearchParams(closeParams);
    params.set("edit", id);
    return `/academy/students?${params.toString()}`;
  };
  const today = formatAdDate(nepalToday());
  const formValues = editing
    ? {
        id: editing.id,
        name: editing.name,
        phone: editing.phone,
        guardianName: editing.guardianName,
        guardianPhone: editing.guardianPhone,
        address: editing.address,
        admissionDate: editing.admissionAdDate ? formatAdDate(editing.admissionAdDate) : today,
        status: editing.status,
        notes: editing.notes ?? "",
      }
    : {
        id: "",
        name: "",
        phone: "",
        guardianName: "",
        guardianPhone: "",
        address: "",
        admissionDate: today,
        status: "ACTIVE",
        notes: "",
      };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">
            {selectedBatch ? `Batch roster — ${selectedBatch.name}` : "Students"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {selectedBatch
              ? `${selectedBatch.course.name} · ${selectedBatch.schedule || "Schedule not set"}${selectedBatch.capacity ? ` · Capacity ${selectedBatch.capacity}` : ""}`
              : "Student profiles, guardian contacts and academy fee balances."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <Button asChild>
              <Link href="/academy/students?add=1" scroll={false}>
                <UserPlus className="h-4 w-4" /> Add student
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/courses">Courses &amp; Batches</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/fees">Fees &amp; Dues</Link>
          </Button>
        </div>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Student profile saved.
        </div>
      )}

      <RegisterFilterCard
        action="/academy/students"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={students.length}
        resultLabel="students"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: query,
            placeholder: "Name, phone, guardian or student no.",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "batch",
            label: "Batch",
            value: batchFilter,
            options: [
              { value: "", label: "All batches" },
              ...batches.map((b) => ({
                value: b.id,
                label: `${b.name} — ${b.course.name}`,
              })),
            ],
          },
          {
            kind: "select",
            name: "status",
            label: "Status",
            value: status,
            options: STATUS_OPTIONS,
          },
        ]}
      />

      {!isAdmin && (
        <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
          An admin can add or edit student profiles. You can view profiles and collect fees.
        </p>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Student list</CardTitle>
            <Badge variant="secondary">{students.length}</Badge>
          </div>
          {selectedBatch && (
            <CardDescription>
              Roster for {selectedBatch.name} ({selectedBatch.course.name}).{" "}
              <Link href="/academy/students" className="underline underline-offset-2">
                Show all students
              </Link>
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {students.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <UserRound className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No students match these filters.{" "}
                  <Link href="/academy/students" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No students found. Add a student to start."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Student no.</th>
                    <th className="px-3 py-1.5 font-medium">Student</th>
                    <th className="px-3 py-1.5 font-medium">Guardian</th>
                    <th className="px-3 py-1.5 font-medium">Courses / batches</th>
                    <th className="px-3 py-1.5 text-right font-medium">Fee due</th>
                    <th className="px-3 py-1.5 text-right font-medium">Advance</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => {
                    const bal = balanceById.get(s.id);
                    return (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 font-mono text-xs">{s.studentNo}</td>
                        <td className="px-3 py-1.5">
                          <p className="font-medium">{s.name}</p>
                          <p className="text-xs text-muted-foreground">{s.phone || "—"}</p>
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          <p>{s.guardianName || "—"}</p>
                          <p className="text-muted-foreground">{s.guardianPhone || ""}</p>
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {s.enrollments.length === 0
                            ? "—"
                            : s.enrollments
                                .slice(0, 2)
                                .map((e) => `${e.batch.course.name} (${e.batch.name})`)
                                .join("; ") + (s.enrollments.length > 2 ? ` +${s.enrollments.length - 2}` : "")}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                          {formatNPR(bal?.duePaisa ?? 0)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(bal?.advancePaisa ?? 0)}</td>
                        <td className="px-3 py-1.5">
                          <Badge
                            variant={
                              s.status === "ACTIVE" ? "success" : s.status === "DROPPED" ? "warning" : "muted"
                            }
                          >
                            {s.status === "ACTIVE" ? "Active" : s.status === "COMPLETED" ? "Completed" : "Dropped"}
                          </Badge>
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/academy/students/${s.id}`}>Profile</Link>
                            </Button>
                            {isAdmin && (
                              <Button asChild variant="outline" size="sm">
                                <Link href={editHref(s.id)} scroll={false}>Edit</Link>
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {isAdmin && (editing || adding) && (
        <QuickActionDialog
          title={editing ? `Edit ${editing.name}` : "Add student"}
          description="Student profile details. Admission invoices and fees are added from the student profile."
          closeHref={closeHref}
        >
          <StudentForm key={formValues.id || "new-student"} student={formValues} cancelHref={closeHref} />
        </QuickActionDialog>
      )}
    </div>
  );
}
