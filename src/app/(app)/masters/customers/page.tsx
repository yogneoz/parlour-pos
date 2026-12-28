import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Pencil, Plus, Users } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CustomerForm } from "./customer-form";

export const metadata: Metadata = { title: "Customers" };

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; saved?: string }>;
}) {
  await requireUser();
  const { edit, saved } = await searchParams;

  const customers = await prisma.customer.findMany({ orderBy: { name: "asc" } });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? customers.find((c) => c.id === edit) : undefined;
  const showForm = editingNew || Boolean(editing);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Customers</h1>
          <p className="text-sm text-muted-foreground">
            Customer directory with phone, address and credit limit. Dues and aging start in Phase 3.
          </p>
        </div>
        {!showForm && (
          <Button asChild>
            <Link href="/masters/customers?edit=new">
              <Plus className="h-4 w-4" />
              Add customer
            </Link>
          </Button>
        )}
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Customer saved.
        </div>
      )}

      {showForm && (
        <Card id="form">
          <CardHeader>
            <CardTitle>{editing ? `Edit ${editing.name}` : "New customer"}</CardTitle>
            <CardDescription>Credit limit is the most unpaid due this customer may keep.</CardDescription>
          </CardHeader>
          <CardContent>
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
          </CardContent>
        </Card>
      )}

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
              No customers yet. Add your first customer.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Name</th>
                    <th className="px-4 py-2 font-medium">Phone</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Address</th>
                    <th className="px-4 py-2 text-right font-medium">Credit limit</th>
                    <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Credit days</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2 font-medium">{c.name}</td>
                      <td className="px-4 py-2 text-xs">{c.phone || "—"}</td>
                      <td className="hidden px-4 py-2 text-xs text-muted-foreground md:table-cell">
                        {c.address || "—"}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs">
                        {c.creditLimitPaisa > 0 ? formatNPR(c.creditLimitPaisa) : "—"}
                      </td>
                      <td className="hidden px-4 py-2 text-right font-mono text-xs sm:table-cell">
                        {c.creditDays > 0 ? c.creditDays : "Due on bill"}
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={c.active ? "success" : "muted"}>
                          {c.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/masters/customers?edit=${c.id}#form`}>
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
