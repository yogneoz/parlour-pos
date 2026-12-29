import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatBsReadable } from "@/lib/dates";
import { formatNPR, paisaToInput } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BatchForm, CourseForm } from "../course-forms";

export const metadata: Metadata = { title: "Courses & Batches" };

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; editCourse?: string; editBatch?: string }>;
}) {
  await requireAdmin();
  const { saved, editCourse, editBatch } = await searchParams;

  const [courses, batches, staff] = await Promise.all([
    prisma.course.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      include: { _count: { select: { batches: true } } },
    }),
    prisma.batch.findMany({
      orderBy: [{ createdAt: "desc" }],
      include: {
        course: { select: { name: true, code: true } },
        instructor: { select: { name: true } },
        _count: { select: { enrollments: true } },
      },
    }),
    prisma.staff.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const editingCourse = editCourse ? courses.find((c) => c.id === editCourse) : undefined;
  const editingBatch = editBatch ? batches.find((b) => b.id === editBatch) : undefined;
  const courseValues = editingCourse
    ? {
        id: editingCourse.id,
        code: editingCourse.code,
        name: editingCourse.name,
        duration: editingCourse.durationText,
        defaultFee: paisaToInput(editingCourse.defaultFeePaisa),
        description: editingCourse.description ?? "",
        active: editingCourse.active,
      }
    : { id: "", code: "", name: "", duration: "", defaultFee: "", description: "", active: true };
  const batchValues = editingBatch
    ? {
        id: editingBatch.id,
        courseId: editingBatch.courseId,
        name: editingBatch.name,
        startDate: editingBatch.startAdDate ? formatAdDate(editingBatch.startAdDate) : "",
        endDate: editingBatch.endAdDate ? formatAdDate(editingBatch.endAdDate) : "",
        schedule: editingBatch.schedule,
        instructorStaffId: editingBatch.instructorStaffId ?? "",
        capacity: editingBatch.capacity ? String(editingBatch.capacity) : "",
        status: editingBatch.status,
        notes: editingBatch.notes ?? "",
      }
    : {
        id: "",
        courseId: "",
        name: "",
        startDate: "",
        endDate: "",
        schedule: "",
        instructorStaffId: "",
        capacity: "",
        status: "ACTIVE",
        notes: "",
      };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Courses &amp; Batches</h1>
          <p className="text-sm text-muted-foreground">
            Academy courses and batches. Batches open for admission accept students.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/students">Students</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/academy/fees">Fees &amp; Dues</Link>
          </Button>
        </div>
      </div>

      {(saved === "course" || saved === "batch") && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> {saved === "course" ? "Course saved." : "Batch saved."}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{editingCourse ? `Edit ${editingCourse.name}` : "Add course"}</CardTitle>
          <CardDescription>Course fee income posts to 4400 Academy Training Fee Income.</CardDescription>
        </CardHeader>
        <CardContent>
          <CourseForm key={courseValues.id || "new-course"} course={courseValues} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Courses</CardTitle>
            <Badge variant="secondary">{courses.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {courses.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No courses yet. Add your first course above.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Code</th>
                    <th className="px-4 py-2 font-medium">Course</th>
                    <th className="px-4 py-2 font-medium">Duration</th>
                    <th className="px-4 py-2 text-right font-medium">Default fee</th>
                    <th className="px-4 py-2 text-right font-medium">Batches</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {courses.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2 font-mono text-xs">{c.code}</td>
                      <td className="px-4 py-2 font-medium">{c.name}</td>
                      <td className="px-4 py-2 text-xs">{c.durationText || "—"}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(c.defaultFeePaisa)}</td>
                      <td className="px-4 py-2 text-right text-xs">{c._count.batches}</td>
                      <td className="px-4 py-2">
                        <Badge variant={c.active ? "success" : "muted"}>{c.active ? "Active" : "Inactive"}</Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/academy/courses?editCourse=${c.id}#course-form`}>Edit</Link>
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

      <Card id="course-form">
        <CardHeader>
          <CardTitle className="text-base">{editingBatch ? `Edit ${editingBatch.name}` : "Add batch"}</CardTitle>
          <CardDescription>Choose an active course, dates, schedule and seat capacity.</CardDescription>
        </CardHeader>
        <CardContent>
          <BatchForm
            key={batchValues.id || "new-batch"}
            batch={batchValues}
            courses={courses.map((c) => ({
              id: c.id,
              label: `${c.code} — ${c.name}${c.active ? "" : " (inactive)"}`,
            }))}
            staff={staff}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Batches</CardTitle>
            <Badge variant="secondary">{batches.length}</Badge>
          </div>
          <CardDescription>Open the roster to see students admitted in a batch.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {batches.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">No batches yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Batch</th>
                    <th className="px-4 py-2 font-medium">Course</th>
                    <th className="px-4 py-2 font-medium">Dates (BS)</th>
                    <th className="px-4 py-2 font-medium">Schedule</th>
                    <th className="px-4 py-2 font-medium">Instructor</th>
                    <th className="px-4 py-2 text-right font-medium">Students</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2">
                        <p className="font-medium">{b.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{b.batchNo}</p>
                      </td>
                      <td className="px-4 py-2 text-xs">{b.course.name}</td>
                      <td className="px-4 py-2 text-xs">
                        {b.startBsDate ? formatBsReadable(b.startBsDate) : "—"}
                        {b.endBsDate ? ` to ${formatBsReadable(b.endBsDate)}` : ""}
                      </td>
                      <td className="px-4 py-2 text-xs">{b.schedule || "—"}</td>
                      <td className="px-4 py-2 text-xs">{b.instructor?.name ?? "—"}</td>
                      <td className="px-4 py-2 text-right text-xs">
                        {b._count.enrollments}
                        {b.capacity ? ` / ${b.capacity}` : ""}
                      </td>
                      <td className="px-4 py-2">
                        <Badge
                          variant={
                            b.status === "ACTIVE" ? "success" : b.status === "CANCELLED" ? "warning" : "muted"
                          }
                        >
                          {b.status === "ACTIVE" ? "Active" : b.status === "COMPLETED" ? "Completed" : "Cancelled"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/academy/students?batch=${b.id}`}>Roster</Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/academy/courses?editBatch=${b.id}#course-form`}>Edit</Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
