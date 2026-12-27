import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, UserRound } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EMPTY_STAFF, StaffForm } from "./staff-form";

export const metadata: Metadata = { title: "Staff & Commission" };

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; edit?: string }>;
}) {
  await requireAdmin();
  const { saved, edit } = await searchParams;

  const staffRows = await prisma.staff.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: { _count: { select: { saleItems: true, appointments: true } } },
  });
  const editing = edit ? staffRows.find((s) => s.id === edit) : undefined;
  const formValues = editing
    ? {
        id: editing.id,
        name: editing.name,
        phone: editing.phone,
        commissionRate: String(editing.commissionRateBp / 100),
        active: editing.active,
      }
    : EMPTY_STAFF;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Staff &amp; Commission</h1>
          <p className="text-sm text-muted-foreground">
            Stylists and staff who take appointments and earn commission on sale lines. Commission
            rates are saved in basis points; 10% = 1000 bp.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/appointments">Appointments</Link>
        </Button>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Staff member saved.
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{editing ? `Edit ${editing.name}` : "Add staff member"}</CardTitle>
          <CardDescription>
            Commission posts when a bill with staff-linked lines is posted: Dr 6000 Staff Salaries
            &amp; Commissions / Cr 2150 Staff Commission Payable.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <StaffForm key={formValues.id || "new"} staff={formValues} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Staff list</CardTitle>
            <Badge variant="secondary">{staffRows.length}</Badge>
          </div>
          <CardDescription>Inactive staff keep history but cannot be picked on new bills.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {staffRows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <UserRound className="h-8 w-8 text-muted-foreground/50" />
              No staff yet. Add your first stylist above.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Name</th>
                    <th className="px-4 py-2 font-medium">Phone</th>
                    <th className="px-4 py-2 text-right font-medium">Commission</th>
                    <th className="px-4 py-2 text-right font-medium">Sale lines</th>
                    <th className="px-4 py-2 text-right font-medium">Appointments</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {staffRows.map((s) => (
                    <tr key={s.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2 text-sm font-medium">{s.name}</td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">{s.phone || "—"}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">
                        {(s.commissionRateBp / 100).toFixed(2)}%
                      </td>
                      <td className="px-4 py-2 text-right text-xs">{s._count.saleItems}</td>
                      <td className="px-4 py-2 text-right text-xs">{s._count.appointments}</td>
                      <td className="px-4 py-2">
                        <Badge variant={s.active ? "success" : "muted"}>
                          {s.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/masters/staff?edit=${s.id}`}>Edit</Link>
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
