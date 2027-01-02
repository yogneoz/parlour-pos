import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatBsReadable } from "@/lib/dates";
import { formatNPR, paisaToInput } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterText,
  type FilterParam,
} from "@/lib/register-filters";
import { BatchForm, CourseForm } from "../course-forms";

export const metadata: Metadata = { title: "Courses & Batches" };

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{
    saved?: string;
    editCourse?: string;
    editBatch?: string;
    q?: FilterParam;
  }>;
}) {
  await requirePermission("academy.courses");
  const params = await searchParams;
  const { saved, editCourse, editBatch } = params;
  const q = filterText(params.q);
  const needle = q.toLowerCase();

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

  const visibleCourses = needle
    ? courses.filter((c) =>
        [c.code, c.name, c.durationText, c.description ?? ""].some((text) =>
          text.toLowerCase().includes(needle),
        ),
      )
    : courses;
  const visibleBatches = needle
    ? batches.filter((b) =>
        [b.batchNo, b.name, b.schedule, b.course.name, b.instructor?.name ?? ""].some((text) =>
          text.toLowerCase().includes(needle),
        ),
      )
    : batches;
  const activeFilterCount = q ? 1 : 0;

  const editingCourseNew = editCourse === "new";
  const editingBatchNew = editBatch === "new";
  const editingCourse =
    editCourse && !editingCourseNew ? courses.find((c) => c.id === editCourse) : undefined;
  const editingBatch =
    editBatch && !editingBatchNew ? batches.find((b) => b.id === editBatch) : undefined;
  const courseFormOpen = editingCourseNew || Boolean(editingCourse);
  const batchFormOpen = editingBatchNew || Boolean(editingBatch);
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
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Courses &amp; Batches</h1>
          <p className="text-sm text-muted-foreground">
            Academy courses and batches. Batches open for admission accept students.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/academy/courses?editCourse=new" scroll={false}>
              <Plus className="h-4 w-4" /> Add course
            </Link>
          </Button>
          <Button asChild>
            <Link href="/academy/courses?editBatch=new" scroll={false}>
              <Plus className="h-4 w-4" /> Add batch
            </Link>
          </Button>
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

      <RegisterFilterCard
        action="/academy/courses"
        activeFilterCount={activeFilterCount}
        resultCount={visibleCourses.length + visibleBatches.length}
        resultLabel="courses and batches"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Course, batch, schedule or instructor",
            maxLength: REGISTER_SEARCH_MAX,
          },
        ]}
      />

      {courseFormOpen && (
        <QuickActionDialog
          title={editingCourse ? `Edit ${editingCourse.name}` : "Add course"}
          description="Course fee income posts to 4400 Academy Training Fee Income."
          closeHref="/academy/courses"
        >
          <CourseForm key={courseValues.id || "new-course"} course={courseValues} />
        </QuickActionDialog>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Courses</CardTitle>
            <Badge variant="secondary">{visibleCourses.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {visibleCourses.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No courses match this search.{" "}
                  <Link href="/academy/courses" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No courses yet. Add your first course above."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Code</th>
                    <th className="px-3 py-1.5 font-medium">Course</th>
                    <th className="px-3 py-1.5 font-medium">Duration</th>
                    <th className="px-3 py-1.5 text-right font-medium">Default fee</th>
                    <th className="px-3 py-1.5 text-right font-medium">Batches</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCourses.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-mono text-xs">{c.code}</td>
                      <td className="px-3 py-1.5 font-medium">{c.name}</td>
                      <td className="px-3 py-1.5 text-xs">{c.durationText || "—"}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(c.defaultFeePaisa)}</td>
                      <td className="px-3 py-1.5 text-right text-xs">{c._count.batches}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={c.active ? "success" : "muted"}>{c.active ? "Active" : "Inactive"}</Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/academy/courses?editCourse=${c.id}`} scroll={false}>Edit</Link>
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

      {batchFormOpen && (
        <QuickActionDialog
          title={editingBatch ? `Edit ${editingBatch.name}` : "Add batch"}
          description="Choose an active course, dates, schedule and seat capacity."
          closeHref="/academy/courses"
        >
          <BatchForm
            key={batchValues.id || "new-batch"}
            batch={batchValues}
            courses={courses.map((c) => ({
              id: c.id,
              label: `${c.code} — ${c.name}${c.active ? "" : " (inactive)"}`,
            }))}
            staff={staff}
          />
        </QuickActionDialog>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Batches</CardTitle>
            <Badge variant="secondary">{visibleBatches.length}</Badge>
          </div>
          <CardDescription>Open the roster to see students admitted in a batch.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {visibleBatches.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No batches match this search.{" "}
                  <Link href="/academy/courses" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No batches yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Batch</th>
                    <th className="px-3 py-1.5 font-medium">Course</th>
                    <th className="px-3 py-1.5 font-medium">Dates (BS)</th>
                    <th className="px-3 py-1.5 font-medium">Schedule</th>
                    <th className="px-3 py-1.5 font-medium">Instructor</th>
                    <th className="px-3 py-1.5 text-right font-medium">Students</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleBatches.map((b) => (
                    <tr key={b.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5">
                        <p className="font-medium">{b.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{b.batchNo}</p>
                      </td>
                      <td className="px-3 py-1.5 text-xs">{b.course.name}</td>
                      <td className="px-3 py-1.5 text-xs">
                        {b.startBsDate ? formatBsReadable(b.startBsDate) : "—"}
                        {b.endBsDate ? ` to ${formatBsReadable(b.endBsDate)}` : ""}
                      </td>
                      <td className="px-3 py-1.5 text-xs">{b.schedule || "—"}</td>
                      <td className="px-3 py-1.5 text-xs">{b.instructor?.name ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right text-xs">
                        {b._count.enrollments}
                        {b.capacity ? ` / ${b.capacity}` : ""}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge
                          variant={
                            b.status === "ACTIVE" ? "success" : b.status === "CANCELLED" ? "warning" : "muted"
                          }
                        >
                          {b.status === "ACTIVE" ? "Active" : b.status === "COMPLETED" ? "Completed" : "Cancelled"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/academy/students?batch=${b.id}`}>Roster</Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/academy/courses?editBatch=${b.id}`} scroll={false}>Edit</Link>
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
