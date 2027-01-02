import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CalendarRange, CheckCircle2, Info, LockKeyhole, Pencil } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import {
  adToBs,
  formatAdDate,
  formatBsReadable,
  formatNepalDateTime,
  nepalToday,
} from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CreateFiscalYearForm } from "./create-fiscal-year-form";
import { DeleteFiscalYearButton } from "./delete-fiscal-year-button";

export const metadata: Metadata = { title: "Fiscal Years" };
export const dynamic = "force-dynamic";

export default async function FiscalYearsPage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string;
    updated?: string;
    deleted?: string;
    locked?: string;
  }>;
}) {
  await requirePermission("admin.fiscal_years");
  const { created, updated, deleted, locked } = await searchParams;

  const [rows, voucherCounts] = await Promise.all([
    prisma.fiscalYear.findMany({
      orderBy: [{ startAdDate: "desc" }, { name: "desc" }],
      include: {
        createdBy: { select: { name: true, username: true } },
        closing: { select: { id: true } },
        _count: { select: { vouchers: true } },
      },
    }),
    prisma.voucher.count({ where: { fiscalYearId: null } }),
  ]);
  const today = nepalToday();
  const latest = rows[0];
  const nextHint = latest
    ? `Last fiscal year ends ${formatBsReadable(latest.endBsDate)} BS. Start the next one on Shrawan 1 after that date.`
    : "";

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Fiscal Years</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Create each fiscal year yourself with its standard BS dates: Shrawan 1 to the last
            day of Asar. The app does not create fiscal years from the BS calendar. Vouchers post
            only inside an open fiscal year.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/year-end">
              <LockKeyhole className="h-4 w-4" /> Year-end close
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">
              <ArrowLeft className="h-4 w-4" /> Back to settings
            </Link>
          </Button>
        </div>
      </div>

      {(created || updated || deleted) && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {created
            ? `Fiscal year ${created} created. Choose it in the header fiscal year switcher to view its records.`
            : updated
              ? `Fiscal year ${updated} updated.`
              : `Fiscal year ${deleted} deleted.`}
        </div>
      )}

      {locked && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          Fiscal year {locked} has records. You can edit or delete it only when it has no records.
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarRange className="h-4 w-4 text-primary" /> Create fiscal year
          </CardTitle>
          <CardDescription>
            Use this when a new fiscal year starts. Existing records stay linked to their old
            fiscal year.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateFiscalYearForm nextHint={nextHint} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Fiscal year list</CardTitle>
            <Badge variant="secondary">{rows.length}</Badge>
          </div>
          <CardDescription>
            Header switcher, register filters and reports list only these rows. Edit or delete a
            fiscal year only when it has no vouchers and no year-end close.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <CalendarRange className="h-8 w-8 text-muted-foreground/50" />
              No fiscal year exists yet. Create the first fiscal year above before posting bills
              or vouchers.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Fiscal year</th>
                    <th className="px-3 py-1.5 font-medium">BS dates</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">AD dates</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Vouchers</th>
                    <th className="hidden px-3 py-1.5 font-medium lg:table-cell">Created</th>
                    <th className="px-3 py-1.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const activeToday =
                      row.startAdDate.getTime() <= today.getTime() &&
                      row.endAdDate.getTime() >= today.getTime();
                    const hasRecords = row._count.vouchers > 0 || Boolean(row.closing);
                    return (
                      <tr key={row.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold">
                          {row.name}
                          {activeToday && (
                            <Badge variant="secondary" className="ml-2 align-middle">
                              Today
                            </Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs">
                          {formatBsReadable(row.startBsDate)} to {formatBsReadable(row.endBsDate)}
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 font-mono text-xs text-muted-foreground md:table-cell">
                          {formatAdDate(row.startAdDate)} to {formatAdDate(row.endAdDate)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <Badge variant={row.status === "CLOSED" ? "success" : "outline"}>
                            {row.status === "CLOSED" ? "Closed" : "Open"}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                          {row._count.vouchers}
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-muted-foreground lg:table-cell">
                          {formatNepalDateTime(row.createdAt)}
                          {row.createdBy ? ` · ${row.createdBy.name}` : ""}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          {hasRecords ? (
                            <span className="text-[11px] text-muted-foreground">Has records</span>
                          ) : (
                            <div className="flex items-center justify-end gap-1.5">
                              <Button asChild size="sm" variant="outline">
                                <Link href={`/settings/fiscal-years/${row.id}/edit`}>
                                  <Pencil className="h-4 w-4" /> Edit
                                </Link>
                              </Button>
                              <DeleteFiscalYearButton id={row.id} name={row.name} />
                            </div>
                          )}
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

      {voucherCounts > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          {voucherCounts} old voucher{voucherCounts === 1 ? "" : "s"} have no linked fiscal year.
          Create a fiscal year with the same name and matching dates to link them.
        </div>
      )}

      <Card className="border-dashed">
        <CardContent className="space-y-1 p-4 text-xs leading-relaxed text-muted-foreground">
          <p className="text-sm font-medium text-foreground">How records stay linked</p>
          <p>
            Every journal voucher stores a link to its fiscal year row. Sales, purchases, returns,
            receipts and payments link to their voucher, so the ledger stays tied to the fiscal
            year where it was posted. A new fiscal year never changes old records. After a
            fiscal year is closed, no voucher, reversal or backdated entry can post in it.
          </p>
          <p>
            Today is {formatBsReadable(adToBs(today))} BS. Postings dated outside every open
            fiscal year are rejected.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
