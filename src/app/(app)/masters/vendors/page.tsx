import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Pencil, Plus, Truck } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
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
import { VendorForm } from "./vendor-form";

export const metadata: Metadata = { title: "Vendors" };

const ACTIVE_OPTIONS = [
  { value: "", label: "All vendors" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

export default async function VendorsPage({
  searchParams,
}: {
  searchParams: Promise<{
    edit?: string;
    saved?: string;
    q?: FilterParam;
    active?: FilterParam;
  }>;
}) {
  await requirePermission("masters.vendors");
  const params = await searchParams;
  const { edit, saved } = params;
  const q = filterText(params.q);
  const active = filterOption(params.active, ["ACTIVE", "INACTIVE"] as const);
  const where: Prisma.VendorWhereInput = {};
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { contactPerson: { contains: q } },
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
  const listQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(filterQuery)) {
    if (value) listQuery.set(key, value);
  }
  const closeHref = listQuery.size > 0 ? `/masters/vendors?${listQuery.toString()}` : "/masters/vendors";

  const vendors = await prisma.vendor.findMany({ where, orderBy: { name: "asc" } });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? vendors.find((v) => v.id === edit) : undefined;
  const showForm = editingNew || Boolean(editing);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Vendors</h1>
          <p className="text-sm text-muted-foreground">
            Supplier directory for purchase bills, payables and vendor payments.
          </p>
        </div>
        <Button asChild>
          <Link href="/masters/vendors?edit=new" scroll={false}>
            <Plus className="h-4 w-4" />
            Add vendor
          </Link>
        </Button>
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Vendor saved.
        </div>
      )}

      {showForm && (
        <QuickActionDialog
          title={editing ? `Edit ${editing.name}` : "Add vendor"}
          description="Vendor contact details for purchase entry and payment vouchers."
          closeHref={closeHref}
        >
          <VendorForm
            vendor={
              editing
                ? {
                    id: editing.id,
                    name: editing.name,
                    contactPerson: editing.contactPerson,
                    phone: editing.phone,
                    address: editing.address,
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
        action="/masters/vendors"
        activeFilterCount={activeFilterCount}
        resultCount={vendors.length}
        resultLabel="vendors"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Name, contact, phone or address",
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
            <CardTitle className="text-base">Vendor list</CardTitle>
            <Badge variant="secondary">{vendors.length}</Badge>
          </div>
          <CardDescription>Inactive vendors stay in old records but are hidden from new purchases.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {vendors.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <Truck className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No vendors match these filters.{" "}
                  <Link href="/masters/vendors" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No vendors yet. Add your first supplier."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Name</th>
                    <th className="px-3 py-1.5 font-medium">Contact person</th>
                    <th className="px-3 py-1.5 font-medium">Phone</th>
                    <th className="hidden px-3 py-1.5 text-right font-medium sm:table-cell">Credit days</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Address</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {vendors.map((v) => (
                    <tr key={v.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-medium">{v.name}</td>
                      <td className="px-3 py-1.5 text-xs">{v.contactPerson || "—"}</td>
                      <td className="px-3 py-1.5 text-xs">{v.phone || "—"}</td>
                      <td className="hidden px-3 py-1.5 text-right font-mono text-xs sm:table-cell">
                        {v.creditDays > 0 ? v.creditDays : "Due on bill"}
                      </td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                        {v.address || "—"}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge variant={v.active ? "success" : "muted"}>
                          {v.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/masters/vendors?edit=${v.id}`} scroll={false}>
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
