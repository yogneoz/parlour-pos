import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ScrollText, Search } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatNepalDateTime } from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "Audit Log" };
export const dynamic = "force-dynamic";

const LOG_LIMIT = 200;

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireAdmin();
  const { q } = await searchParams;
  const query = (q ?? "").trim().slice(0, 60);

  const logs = await prisma.auditLog.findMany({
    where: query
      ? {
          OR: [
            { action: { contains: query } },
            { entity: { contains: query } },
            { details: { contains: query } },
            { user: { name: { contains: query } } },
            { user: { username: { contains: query } } },
          ],
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: LOG_LIMIT,
    include: { user: { select: { name: true, username: true } } },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <ScrollText className="h-6 w-6 text-primary" /> Audit Log
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Admin only. The latest {LOG_LIMIT} actions recorded on this computer: logins, user and
            settings changes, vouchers, tills and backups. PINs are never written to the log.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings">
            <ArrowLeft className="h-4 w-4" /> Back to settings
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1">
            <CardTitle className="flex items-center gap-2 text-base">
              Recent activity <Badge variant="secondary">{logs.length}</Badge>
            </CardTitle>
            <CardDescription>
              Search by action, entity, details, or user name. Press Enter to search.
            </CardDescription>
          </div>
          <form action="/settings/audit" method="get" className="flex w-full gap-2 sm:w-80">
            <Input
              name="q"
              defaultValue={query}
              maxLength={60}
              placeholder="e.g. COMPANY, USER, LOGIN, Sita"
              aria-label="Search audit log"
            />
            <Button type="submit" variant="outline">
              <Search className="h-4 w-4" /> Search
            </Button>
          </form>
        </CardHeader>
        <CardContent className="p-0">
          {logs.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {query ? `No audit entries match "${query}". Try another search.` : "No audit entries yet."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-border bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Time (Nepal)</th>
                    <th className="px-4 py-2 font-medium">User</th>
                    <th className="px-4 py-2 font-medium">Action</th>
                    <th className="px-4 py-2 font-medium">Entity</th>
                    <th className="px-4 py-2 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id} className="border-b border-border align-top last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 text-xs text-muted-foreground">
                        {formatNepalDateTime(log.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">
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
                      <td className="whitespace-nowrap px-4 py-2">
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {log.action}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        {log.entity}
                        {log.entityId ? (
                          <span className="text-muted-foreground"> · {log.entityId.slice(0, 12)}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">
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
