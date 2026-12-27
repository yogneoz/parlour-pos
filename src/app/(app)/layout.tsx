import { Sparkles } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatDualDate, nepalToday } from "@/lib/dates";
import { AppHeader } from "@/components/app-header";
import { IdleLock } from "@/components/idle-lock";
import { SidebarNav } from "@/components/sidebar-nav";
import { ensureDailyBackup } from "@/lib/backup-service";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Runs at most once per Nepal day; failures are saved and shown as warnings.
  await ensureDailyBackup(user.id);
  const company = await prisma.companyProfile.findUnique({ where: { id: 1 } });
  const companyName = company?.name ?? "Parlour POS";

  return (
    <div className="flex min-h-screen bg-background">
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r bg-card/60 p-4 lg:flex">
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-md shadow-rose-900/20">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <p className="font-semibold leading-tight">Parlour POS</p>
            <p className="text-xs text-muted-foreground">Offline · NFRS/NAS</p>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          <SidebarNav />
        </div>
        <p className="px-2 pt-4 text-[11px] leading-relaxed text-muted-foreground">
          Local-first. Your data stays on this computer.
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          companyName={companyName}
          dateLabel={formatDualDate(nepalToday())}
          userName={user.name}
          userRole={user.role}
        />
        <main className="flex-1 p-4 lg:p-8">{children}</main>
      </div>
      <IdleLock />
    </div>
  );
}
