import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Pencil, Plus, Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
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
  type FilterParam,
} from "@/lib/register-filters";
import { CustomerForm } from "./customer-form";

export const metadata: Metadata = { title: "Customers" };

const ACTIVE_OPTIONS = [
  { value: "", label: "All customers" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{
    edit?: string;
    saved?: string;
    q?: FilterParam;
    active?: FilterParam;
  }>;
}) {
  await requirePermission("masters.customers");
  const params = await searchParams;
  const { edit, saved } = params;
  const q = filterText(params.q);
  const active = filterOption(params.active, ["ACTIVE", "INACTIVE"] as const);
  const where: Prisma.CustomerWhereInput = {};
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { phone: { contains: q } },
      { address: { contains: q } },
      { notes: { contains: q } },
    ];
  }
  if (active) where.active = active === "ACTIVE";
  const activeFilterCount = [q, active].filter(Boolean).length;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    active: active || undefined,
  };

  const customers = await prisma.customer.findMany({ where, orderBy: { name: "asc" } });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? customers.find((c) => c.id === edit) : undefined;
  const showForm = editingNew || Boolean(editing);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Customers</h1>
          <p className="text-sm text-muted-foreground">
            Customer directory with phone, address and credit limit. Dues and aging start in Phase 3.
          </p>
        </div>
        <Button asChild>
          <Link href="/masters/customers?edit=new" scroll={false}>
            <Plus className="h-4 w-4" />
            Add customer
          </Link>
        </Button>
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Customer saved.
        </div>
      )}

      {showForm && (
        <QuickActionDialog
          title={editing ? `Edit ${editing.name}` : "Add customer"}
          description="Credit limit is the most unpaid due this customer may keep."
          closeHref={
            Object.values(filterQuery).some(Boolean)
              ? `/masters/customers?${new URLSearchParams(
                  Object.entries(filterQuery).filter(([, value]) => Boolean(value)) as Array<[string, string]>,
                ).toString()}`
              : "/masters/customers"
          }
        >
          <CustomerForm
            customer={
              editing
                ? {
                    id: editing.id,
                    name: editing.name,
                    phone: editing.phone,
                    address: editing.address,
                    creditLimitPaisa: editing.creditLimitPaisa,
                    creditDays: editing.creditDays,
                    notes: editing.notes,
                    active: editing.active,
                  }
                : null
            }
          />
        </QuickActionDialog>
      )}

      <RegisterFilterCard
        action="/masters/customers"
        activeFilterCount={activeFilterCount}
        resultCount={customers.length}
        resultLabel="customers"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Name, phone, address or note",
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
            <CardTitle className="text-base">Customer list</CardTitle>
            <Badge variant="secondary">{customers.length}</Badge>
          </div>
          <CardDescription>Inactive customers stay in old records but are hidden from new billing.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {customers.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <Users className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No customers match these filters.{" "}
                  <Link href="/masters/customers" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No customers yet. Add your first customer."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Name</th>
                    <th className="px-3 py-1.5 font-medium">Phone</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Address</th>
                    <th className="px-3 py-1.5 text-right font-medium">Credit limit</th>
                    <th className="hidden px-3 py-1.5 text-right font-medium sm:table-cell">Credit days</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-medium">{c.name}</td>
                      <td className="px-3 py-1.5 text-xs">{c.phone || "—"}</td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                        {c.address || "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {c.creditLimitPaisa > 0 ? formatNPR(c.creditLimitPaisa) : "—"}
                      </td>
                      <td className="hidden px-3 py-1.5 text-right font-mono text-xs sm:table-cell">
                        {c.creditDays > 0 ? c.creditDays : "Due on bill"}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge variant={c.active ? "success" : "muted"}>
                          {c.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/masters/customers?edit=${c.id}`} scroll={false}>
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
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
    </div>
  );
}
