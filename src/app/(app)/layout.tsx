import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatDualDate, nepalToday } from "@/lib/dates";
import { AppHeader } from "@/components/app-header";
import { CompanyMark } from "@/components/company-mark";
import { IdleLock } from "@/components/idle-lock";
import { SidebarNav } from "@/components/sidebar-nav";
import { ensureDailyBackup } from "@/lib/backup-service";
import { getBsCalendarSnapshot, isoFromStoredAd } from "@/lib/bs-calendar";
import { BsCalendarClientSync } from "@/components/bs-calendar-client-sync";
import { fiscalYearSwitcherOptions, getSelectedFiscalYear } from "@/lib/fiscal-year";
import { getUserPermissions } from "@/lib/permission-service";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const permissions = await getUserPermissions(user.id, user.role);
  // Runs at most once per Nepal day; failures are saved and shown as warnings.
  await ensureDailyBackup(user.id);
  const company = await prisma.companyProfile.findUnique({ where: { id: 1 } });
  const companyName = company?.name ?? "Parlour POS";
  const [selectedFiscalYear, fiscalYearOptions] = await Promise.all([
    getSelectedFiscalYear(),
    fiscalYearSwitcherOptions(),
  ]);
  const calendarRows = getBsCalendarSnapshot().years.map((year) => ({
    year: year.year,
    startAd: isoFromStoredAd(year.startAd),
    months: [...year.months],
    source: year.source,
  }));

  return (
    <>
      <BsCalendarClientSync rows={calendarRows} />
      <div className="flex min-h-screen bg-background">
        <aside className="no-print sticky top-0 z-20 hidden h-screen w-[var(--sidebar-width)] max-w-[85vw] shrink-0 flex-col border-r bg-card lg:flex">
          <div className="flex items-center gap-3 px-4 pb-3 pt-4">
            <CompanyMark
              name={companyName}
              logoPreset={company?.logoPreset}
              logoDataUrl={company?.logoDataUrl}
              className="h-9 w-9"
            />
            <div>
              <p className="font-semibold leading-tight">Parlour POS</p>
              <p className="text-xs text-muted-foreground">Offline · NFRS/NAS</p>
            </div>
          </div>
          <SidebarNav variant="rail" userRole={user.role} permissions={permissions} />
          <p className="border-t px-4 py-2.5 text-[10px] leading-snug text-muted-foreground">
            Local-first. Your data stays on this computer.
          </p>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader
            companyName={companyName}
            logoPreset={company?.logoPreset}
            logoDataUrl={company?.logoDataUrl}
            dateLabel={formatDualDate(nepalToday())}
            userName={user.name}
            userRole={user.role}
            permissions={permissions}
            selectedFiscalYear={selectedFiscalYear}
            fiscalYearOptions={fiscalYearOptions}
          />
          <main className="flex-1 p-3 lg:px-5 lg:py-4">{children}</main>
        </div>
        <IdleLock />
      </div>
    </>
  );
}
