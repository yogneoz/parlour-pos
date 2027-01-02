import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CalendarRange } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FiscalYearForm } from "../../create-fiscal-year-form";

export const metadata: Metadata = { title: "Edit Fiscal Year" };
export const dynamic = "force-dynamic";

export default async function EditFiscalYearPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePermission("admin.fiscal_years");
  const { id } = await params;
  const row = await prisma.fiscalYear.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      startBsDate: true,
      endBsDate: true,
      _count: { select: { vouchers: true } },
      closing: { select: { id: true } },
    },
  });
  if (!row) notFound();
  if (row._count.vouchers > 0 || row.closing) {
    redirect(`/settings/fiscal-years?locked=${encodeURIComponent(row.name)}`);
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Edit fiscal year</h1>
          <p className="text-sm text-muted-foreground">
            Change the name or standard BS dates. This is allowed only while the fiscal year has
            no records.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings/fiscal-years">
            <ArrowLeft className="h-4 w-4" /> Back to fiscal years
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarRange className="h-4 w-4 text-primary" /> {row.name}
          </CardTitle>
          <CardDescription>
            Edit the name and dates. Existing records stay linked to their own fiscal year.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FiscalYearForm
            mode="edit"
            id={row.id}
            initial={{
              name: row.name,
              startBsDate: row.startBsDate,
              endBsDate: row.endBsDate,
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
