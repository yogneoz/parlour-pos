import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Pencil, Plus, Truck } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { VendorForm } from "./vendor-form";

export const metadata: Metadata = { title: "Vendors" };

export default async function VendorsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; saved?: string }>;
}) {
  await requireUser();
  const { edit, saved } = await searchParams;

  const vendors = await prisma.vendor.findMany({ orderBy: { name: "asc" } });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? vendors.find((v) => v.id === edit) : undefined;
  const showForm = editingNew || Boolean(editing);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Vendors</h1>
          <p className="text-sm text-muted-foreground">
            Supplier directory for purchase bills, payables and vendor payments.
          </p>
        </div>
        {!showForm && (
          <Button asChild>
            <Link href="/masters/vendors?edit=new">
              <Plus className="h-4 w-4" />
              Add vendor
            </Link>
          </Button>
        )}
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Vendor saved.
        </div>
      )}

      {showForm && (
        <Card id="form">
          <CardHeader>
            <CardTitle>{editing ? `Edit ${editing.name}` : "New vendor"}</CardTitle>
            <CardDescription>Vendor contact details for purchase entry and payment vouchers.</CardDescription>
          </CardHeader>
          <CardContent>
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
          </CardContent>
        </Card>
      )}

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
              No vendors yet. Add your first supplier.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Name</th>
                    <th className="px-4 py-2 font-medium">Contact person</th>
                    <th className="px-4 py-2 font-medium">Phone</th>
                    <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Credit days</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Address</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {vendors.map((v) => (
                    <tr key={v.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2 font-medium">{v.name}</td>
                      <td className="px-4 py-2 text-xs">{v.contactPerson || "—"}</td>
                      <td className="px-4 py-2 text-xs">{v.phone || "—"}</td>
                      <td className="hidden px-4 py-2 text-right font-mono text-xs sm:table-cell">
                        {v.creditDays > 0 ? v.creditDays : "Due on bill"}
                      </td>
                      <td className="hidden px-4 py-2 text-xs text-muted-foreground md:table-cell">
                        {v.address || "—"}
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={v.active ? "success" : "muted"}>
                          {v.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/masters/vendors?edit=${v.id}#form`}>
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
