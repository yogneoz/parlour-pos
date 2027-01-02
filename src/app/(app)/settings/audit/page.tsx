import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { ArrowLeft, ScrollText } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatNepalDateTime } from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterText,
  registerTimestampRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";

export const metadata: Metadata = { title: "Audit Log" };
export const dynamic = "force-dynamic";

const LOG_LIMIT = 200;

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("admin.audit");
  const params = await searchParams;
  const query = filterText(params.q);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const where: Prisma.AuditLogWhereInput = {};
  if (query) {
    where.OR = [
      { action: { contains: query } },
      { entity: { contains: query } },
      { details: { contains: query } },
      { user: { name: { contains: query } } },
      { user: { username: { contains: query } } },
    ];
  }
  const timeRange = registerTimestampRange(dateFilter);
  if (timeRange) where.createdAt = timeRange;
  const activeFilterCount = (query ? 1 : 0) + dateFilter.activeCount;

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: LOG_LIMIT,
    include: { user: { select: { name: true, username: true } } },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <ScrollText className="h-5 w-5 text-primary" /> Audit Log
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Needs the Audit Log permission. The latest {LOG_LIMIT} actions recorded on this
            computer: logins, user and settings changes, vouchers, tills and backups. PINs are
            never written to the log.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings">
            <ArrowLeft className="h-4 w-4" /> Back to settings
          </Link>
        </Button>
      </div>

      <RegisterFilterCard
        action="/settings/audit"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={logs.length}
        resultLabel="audit entries"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: query,
            placeholder: "e.g. COMPANY, USER, LOGIN, Sita",
            maxLength: REGISTER_SEARCH_MAX,
          },
        ]}
      />

      <Card>
        <CardHeader className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1">
            <CardTitle className="flex items-center gap-2 text-base">
              Recent activity <Badge variant="secondary">{logs.length}</Badge>
            </CardTitle>
            <CardDescription>
              Search by action, entity, details, or user name. Latest {LOG_LIMIT} entries shown.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {logs.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No audit entries match these filters.{" "}
                  <Link href="/settings/audit" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No audit entries in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No audit entries yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Time (Nepal)</th>
                    <th className="px-3 py-1.5 font-medium">User</th>
                    <th className="px-3 py-1.5 font-medium">Action</th>
                    <th className="px-3 py-1.5 font-medium">Entity</th>
                    <th className="px-3 py-1.5 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id} className="border-b border-border align-top last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                        {formatNepalDateTime(log.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        {log.user ? (
                          <>
                            <span className="font-medium">{log.user.name}</span>{" "}
                            <span className="text-xs text-muted-foreground">
                              @{log.user.username}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">System</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {log.action}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                        {log.entity}
                        {log.entityId ? (
                          <span className="text-muted-foreground"> · {log.entityId.slice(0, 12)}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">
                        {log.details ?? "—"}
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
