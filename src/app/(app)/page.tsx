import type { Metadata } from "next";
import Link from "next/link";
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Database,
  FileBarChart,
  Landmark,
  Wallet,
} from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma, ensureWal } from "@/lib/db";
import {
  formatAdReadable,
  formatBsReadable,
  formatDualDate,
  fiscalYearRange,
  nepalToday,
  adToBs,
  adToFiscalYear,
} from "@/lib/dates";
import { ACCOUNT_CLASS_LABELS, ACCOUNT_CLASS_ORDER, type AccountClass } from "@/lib/coa";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  await requireUser();
  const { denied } = await searchParams;

  await ensureWal();
  const [company, accounts, journalMode, userCount] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { id: 1 } }),
    prisma.account.findMany({
      select: { classification: true, isGroup: true, active: true },
    }),
    prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;"),
    prisma.user.count({ where: { active: true } }),
  ]);

  const today = nepalToday();
  const bsToday = adToBs(today);
  const fyLabel = adToFiscalYear(today);
  const fy = fiscalYearRange(fyLabel);

  const counts = new Map<string, number>();
  for (const a of accounts) {
    if (a.isGroup) continue;
    counts.set(a.classification, (counts.get(a.classification) ?? 0) + 1);
  }
  const walOk = (journalMode[0]?.journal_mode ?? "").toLowerCase() === "wal";

  const summaryCards = [
    {
      title: "Today",
      icon: CalendarDays,
      value: formatAdReadable(today),
      sub: `${formatBsReadable(bsToday)} BS`,
    },
    {
      title: "Fiscal Year",
      icon: FileBarChart,
      value: fy.fiscalYear,
      sub: `${formatBsReadable(fy.startBs)} – ${formatBsReadable(fy.endBs)}`,
    },
    {
      title: "Chart of Accounts",
      icon: BookOpen,
      value: String(accounts.filter((a) => !a.isGroup).length),
      sub: "NFRS for SMEs / NAS heads",
    },
    {
      title: "Active Users",
      icon: Wallet,
      value: String(userCount),
      sub: "Admin & cashier PIN login",
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {formatDualDate(today)} · Fiscal Year {fy.fiscalYear}
        </p>
      </div>

      {denied && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Only an Admin can open that page.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.title}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {card.title}
                    </p>
                    <p className="mt-2 text-lg font-bold leading-tight">{card.value}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{card.sub}</p>
                  </div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-primary">
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Chart of Accounts Summary</CardTitle>
            <CardDescription>
              Seeded NFRS for SMEs / NAS account heads. View the full list in Chart of Accounts.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {ACCOUNT_CLASS_ORDER.map((cls) => (
                <div
                  key={cls}
                  className="flex items-center justify-between rounded-lg border bg-background/60 px-3 py-2"
                >
                  <span className="text-sm">{ACCOUNT_CLASS_LABELS[cls as AccountClass]}</span>
                  <Badge variant="secondary">{counts.get(cls) ?? 0}</Badge>
                </div>
              ))}
            </div>
            <div className="mt-4">
              <Button asChild variant="outline" size="sm">
                <Link href="/accounts">
                  <BookOpen className="h-4 w-4" />
                  Open Chart of Accounts
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>System Health</CardTitle>
              <CardDescription>Offline, local-only setup</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Database className="h-4 w-4" /> SQLite journal mode
                </span>
                {walOk ? (
                  <Badge variant="success">
                    <CheckCircle2 className="mr-1 h-3 w-3" /> WAL
                  </Badge>
                ) : (
                  <Badge variant="warning">{journalMode[0]?.journal_mode ?? "unknown"}</Badge>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Landmark className="h-4 w-4" /> Cloud dependency
                </span>
                <Badge variant="success">None</Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <BookOpen className="h-4 w-4" /> Currency
                </span>
                <Badge variant="secondary">NPR (paisa)</Badge>
              </div>
              {company && (
                <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground">
                  {company.name}
                  {company.address ? ` · ${company.address}` : ""}
                  {company.phone ? ` · ${company.phone}` : ""}
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="border-primary/20 bg-gradient-to-br from-accent/60 to-card">
            <CardHeader>
              <CardTitle className="text-base">Phase 1 ready</CardTitle>
              <CardDescription>
                Foundation, COA and PWA are in place. Next: Phase 2 masters and till management.
              </CardDescription>
            </CardHeader>
          </Card>
        </div>
      </div>
    </div>
  );
}
