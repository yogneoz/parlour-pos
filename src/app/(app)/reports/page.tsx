import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Clock,
  Database,
  FileBarChart,
  FileText,
  Landmark,
  Percent,
  Receipt,
  Search,
  Users,
  Scale,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { REPORT_DEFS } from "@/lib/reports/builders";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Reports" };

const REPORT_ICONS: Record<string, LucideIcon> = {
  "day-book": BookOpen,
  "general-ledger": FileText,
  "stock-ledger": Boxes,
  "trial-balance": Scale,
  "trading-account": TrendingUp,
  "profit-loss": Receipt,
  "balance-sheet": Landmark,
  "cash-flow": Wallet,
  aging: Clock,
  mis: FileBarChart,
  discounts: Percent,
  vat: Percent,
  "staff-commission": Users,
  "payroll-register": Users,
  "academy-fees": BookOpen,
  "expiry-worklist": Clock,
  "batch-trace": Search,
  "batch-profit": TrendingUp,
};

export default async function ReportsPage() {
  await requirePermission("reports.view");

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold tracking-tight">Reports</h1>
        <p className="text-sm text-muted-foreground">
          NFRS for SMEs / NAS style reports built from posted vouchers. Every report exports to
          CSV and PDF and prints on A4.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {REPORT_DEFS.map((def) => {
          const Icon = REPORT_ICONS[def.slug] ?? FileBarChart;
          return (
            <Card key={def.slug} className="flex flex-col transition-shadow hover:shadow-md">
              <CardHeader className="flex-1 pb-3">
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <CardTitle className="text-base">{def.title}</CardTitle>
                <CardDescription className="leading-relaxed">{def.description}</CardDescription>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                <Button asChild size="sm">
                  <Link href={`/reports/${def.slug}`}>
                    Open report <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Badge variant="secondary">CSV · PDF · Print</Badge>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card className="border-dashed">
        <CardContent className="flex flex-col items-start justify-between gap-3 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold">Database backup and restore</p>
              <p className="text-sm text-muted-foreground">
                Create, download or restore a SQLite backup from Settings (needs the Backup &amp;
                Restore permission).
              </p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">Open Settings &amp; Backup</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
