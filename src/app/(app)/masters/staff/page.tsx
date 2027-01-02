import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Plus, UserRound } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, nepalToday } from "@/lib/dates";
import { formatNPR, paisaToInput } from "@/lib/money";
import { STAFF_PAY_TYPE_LABELS, type StaffPayType } from "@/lib/staff-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  type FilterParam,
} from "@/lib/register-filters";
import { StaffForm } from "./staff-form";

export const metadata: Metadata = { title: "Staff & Pay" };

function payLabel(payType: string): string {
  return STAFF_PAY_TYPE_LABELS[payType as StaffPayType] ?? payType;
}

const ACTIVE_OPTIONS = [
  { value: "", label: "All staff" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{
    saved?: string;
    edit?: string;
    q?: FilterParam;
    active?: FilterParam;
  }>;
}) {
  await requirePermission("staff.manage");
  const params = await searchParams;
  const { saved, edit } = params;
  const q = filterText(params.q);
  const active = filterOption(params.active, ["ACTIVE", "INACTIVE"] as const);
  const where: Prisma.StaffWhereInput = {};
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { staffCode: { contains: q } },
      { phone: { contains: q } },
    ];
  }
  if (active) where.active = active === "ACTIVE";
  const activeFilterCount = [q, active].filter(Boolean).length;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    active: active || undefined,
  };
  const listQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(filterQuery)) {
    if (value) listQuery.set(key, value);
  }
  const closeHref = listQuery.size > 0 ? `/masters/staff?${listQuery.toString()}` : "/masters/staff";

  const staffRows = await prisma.staff.findMany({
    where,
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: { _count: { select: { saleItems: true, appointments: true } } },
  });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? staffRows.find((s) => s.id === edit) : undefined;
  const showForm = editingNew || Boolean(editing);
  const today = formatAdDate(nepalToday());
  const formValues = editing
    ? {
        id: editing.id,
        name: editing.name,
        phone: editing.phone,
        commissionRate: String(editing.commissionRateBp / 100),
        payType: editing.payType,
        monthlySalary: editing.monthlySalaryPaisa > 0 ? paisaToInput(editing.monthlySalaryPaisa) : "",
        payDay: String(editing.payDay),
        joinDate: editing.joinAdDate ? formatAdDate(editing.joinAdDate) : "",
        salaryEffectiveFrom: today,
        active: editing.active,
      }
    : {
        id: "",
        name: "",
        phone: "",
        commissionRate: "0",
        payType: "COMMISSION",
        monthlySalary: "",
        payDay: "1",
        joinDate: today,
        salaryEffectiveFrom: today,
        active: true,
      };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Staff &amp; Pay</h1>
          <p className="text-sm text-muted-foreground">
            Staff profiles, commission rate and monthly salary basis. Commission rates use basis
            points; 10% = 1000 bp.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/masters/staff?edit=new" scroll={false}>
              <Plus className="h-4 w-4" /> Add staff
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll">Payroll runs</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/payments">Staff payments</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/appointments">Appointments</Link>
          </Button>
        </div>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Staff member saved.
        </div>
      )}

      {showForm && (
        <QuickActionDialog
          title={editing ? `Edit ${editing.name}` : "Add staff member"}
          description="Commission posts when a bill with staff-linked lines is posted. Monthly salary posts from Payroll."
          closeHref={closeHref}
          className="max-w-3xl"
        >
          <StaffForm key={formValues.id || "new"} staff={formValues} />
        </QuickActionDialog>
      )}

      <RegisterFilterCard
        action="/masters/staff"
        activeFilterCount={activeFilterCount}
        resultCount={staffRows.length}
        resultLabel="staff"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Name, code or phone",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "active",
            label: "Status",
            value: active,
            options: ACTIVE_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Staff list</CardTitle>
            <Badge variant="secondary">{staffRows.length}</Badge>
          </div>
          <CardDescription>Inactive staff keep history but cannot be picked on new bills or given advances.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {staffRows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <UserRound className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No staff match these filters.{" "}
                  <Link href="/masters/staff" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No staff yet. Add your first staff member above."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Code</th>
                    <th className="px-3 py-1.5 font-medium">Name</th>
                    <th className="px-3 py-1.5 font-medium">Pay basis</th>
                    <th className="px-3 py-1.5 text-right font-medium">Salary</th>
                    <th className="px-3 py-1.5 text-right font-medium">Commission</th>
                    <th className="hidden px-3 py-1.5 text-right font-medium md:table-cell">Sale lines</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {staffRows.map((s) => (
                    <tr key={s.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">{s.staffCode ?? "—"}</td>
                      <td className="px-3 py-1.5">
                        <p className="font-medium">{s.name}</p>
                        <p className="text-xs text-muted-foreground">{s.phone || "—"}</p>
                      </td>
                      <td className="px-3 py-1.5 text-xs">{payLabel(s.payType)}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {s.payType === "COMMISSION" ? "—" : formatNPR(s.monthlySalaryPaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {(s.commissionRateBp / 100).toFixed(2)}%
                      </td>
                      <td className="hidden px-3 py-1.5 text-right text-xs md:table-cell">{s._count.saleItems}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={s.active ? "success" : "muted"}>
                          {s.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/masters/staff?edit=${s.id}`} scroll={false}>Edit</Link>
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
    </div>
  );
}
