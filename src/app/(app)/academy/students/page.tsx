import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Search, UserRound } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { studentAdvanceBalancePaisa, studentReceivablePaisa } from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
import { formatAdDate, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { StudentForm } from "../student-forms";

export const metadata: Metadata = { title: "Students" };

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; edit?: string; batch?: string; q?: string }>;
}) {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const { saved, edit, batch, q } = await searchParams;
  const query = (q ?? "").trim();

  const batches = await prisma.batch.findMany({
    orderBy: { createdAt: "desc" },
    include: { course: { select: { name: true } } },
  });
  const selectedBatch = batch ? batches.find((b) => b.id === batch) : undefined;

  const students = await prisma.student.findMany({
    where: {
      ...(batch ? { enrollments: { some: { batchId: batch } } } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query } },
              { phone: { contains: query } },
              { studentNo: { contains: query } },
              { guardianName: { contains: query } },
            ],
          }
        : {}),
    },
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
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {selectedBatch ? `Batch roster — ${selectedBatch.name}` : "Students"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {selectedBatch
              ? `${selectedBatch.course.name} · ${selectedBatch.schedule || "Schedule not set"}${selectedBatch.capacity ? ` · Capacity ${selectedBatch.capacity}` : ""}`
              : "Student profiles, guardian contacts and academy fee balances."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Find students</CardTitle>
          <CardDescription>Search by name, phone, guardian or student number. Filter by batch for a roster.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="get" action="/academy/students" className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm font-medium">
              Search
              <Input name="q" defaultValue={query} placeholder="Name, phone or student no." />
            </label>
            <div className="flex flex-col gap-1.5 text-sm font-medium">
              Batch
              <SearchableSelect
                name="batch"
                defaultValue={batch ?? ""}
                options={batches.map((b) => ({
                  value: b.id,
                  label: `${b.name} — ${b.course.name}`,
                  keywords: `${b.name} ${b.course.name}`,
                }))}
                placeholder="All batches"
                searchPlaceholder="Search batch or course..."
                className="w-64"
              />
            </div>
            <Button type="submit" variant="outline">
              <Search className="h-4 w-4" /> Filter
            </Button>
            {(selectedBatch || query) && (
              <Button asChild variant="outline">
                <Link href="/academy/students">Clear</Link>
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{editing ? `Edit ${editing.name}` : "Add student"}</CardTitle>
            <CardDescription>Student profile details. Admission invoices and fees are added from the student profile.</CardDescription>
          </CardHeader>
          <CardContent>
            <StudentForm key={formValues.id || "new-student"} student={formValues} />
          </CardContent>
        </Card>
      ) : (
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
              No students found. Add a student or clear the filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Student no.</th>
                    <th className="px-4 py-2 font-medium">Student</th>
                    <th className="px-4 py-2 font-medium">Guardian</th>
                    <th className="px-4 py-2 font-medium">Courses / batches</th>
                    <th className="px-4 py-2 text-right font-medium">Fee due</th>
                    <th className="px-4 py-2 text-right font-medium">Advance</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => {
                    const bal = balanceById.get(s.id);
                    return (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2 font-mono text-xs">{s.studentNo}</td>
                        <td className="px-4 py-2">
                          <p className="font-medium">{s.name}</p>
                          <p className="text-xs text-muted-foreground">{s.phone || "—"}</p>
                        </td>
                        <td className="px-4 py-2 text-xs">
                          <p>{s.guardianName || "—"}</p>
                          <p className="text-muted-foreground">{s.guardianPhone || ""}</p>
                        </td>
                        <td className="px-4 py-2 text-xs">
                          {s.enrollments.length === 0
                            ? "—"
                            : s.enrollments
                                .slice(0, 2)
                                .map((e) => `${e.batch.course.name} (${e.batch.name})`)
                                .join("; ") + (s.enrollments.length > 2 ? ` +${s.enrollments.length - 2}` : "")}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(bal?.duePaisa ?? 0)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(bal?.advancePaisa ?? 0)}</td>
                        <td className="px-4 py-2">
                          <Badge
                            variant={
                              s.status === "ACTIVE" ? "success" : s.status === "DROPPED" ? "warning" : "muted"
                            }
                          >
                            {s.status === "ACTIVE" ? "Active" : s.status === "COMPLETED" ? "Completed" : "Dropped"}
                          </Badge>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/academy/students/${s.id}`}>Profile</Link>
                            </Button>
                            {isAdmin && (
                              <Button asChild variant="outline" size="sm">
                                <Link href={`/academy/students?edit=${s.id}`}>Edit</Link>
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
    </div>
  );
}
