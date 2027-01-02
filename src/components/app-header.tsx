"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Menu, X } from "lucide-react";
import { logoutAction } from "@/lib/auth/actions";
import { setFiscalYearAction } from "@/lib/fiscal-year-actions";
import { CompanyMark } from "@/components/company-mark";
import { GlobalSearch } from "@/components/global-search";
import { RefreshButton } from "@/components/refresh-button";
import { SidebarNav } from "@/components/sidebar-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { hasPermission, roleLabel } from "@/lib/permissions";

type Props = {
  companyName: string;
  logoPreset?: string | null;
  logoDataUrl?: string | null;
  dateLabel: string;
  userName: string;
  userRole: string;
  permissions: readonly string[];
  selectedFiscalYear: string;
  fiscalYearOptions: string[];
};

export function AppHeader({
  companyName,
  logoPreset,
  logoDataUrl,
  dateLabel,
  userName,
  userRole,
  permissions,
  selectedFiscalYear,
  fiscalYearOptions,
}: Props) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const canManageFiscalYears = hasPermission(permissions, "admin.fiscal_years");
  const [fyPending, startTransition] = useTransition();

  const changeFiscalYear = (next: string) => {
    startTransition(() => {
      void setFiscalYearAction(next, pathname || "/");
    });
  };

  return (
    <>
      <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b bg-card/90 px-3 backdrop-blur lg:gap-3 lg:px-5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight sm:text-base">
              {companyName}
            </p>
            <p className="truncate text-[11px] text-muted-foreground sm:text-xs">{dateLabel}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <GlobalSearch />

          {fiscalYearOptions.length === 0 ? (
            canManageFiscalYears ? (
              <Button asChild variant="outline" size="sm" className="h-8 px-2 text-xs">
                <Link href="/settings/fiscal-years">Create fiscal year</Link>
              </Button>
            ) : (
              <span className="hidden text-xs text-muted-foreground sm:inline">
                No fiscal year
              </span>
            )
          ) : (
            <label className="flex items-center gap-1" title="Fiscal year for filters and reports">
              <span className="hidden text-[10px] font-semibold uppercase tracking-wide text-muted-foreground xl:inline">
                FY
              </span>
              <Select
                aria-label="Fiscal year"
                value={selectedFiscalYear}
                disabled={fyPending}
                onChange={(event) => changeFiscalYear(event.currentTarget.value)}
                className="h-8 w-[6.9rem] px-1.5 text-xs"
              >
                {fiscalYearOptions.map((fy) => (
                  <option key={fy} value={fy}>
                    FY {fy}
                  </option>
                ))}
              </Select>
            </label>
          )}

          <RefreshButton variant="ghost" size="icon" showLabel={false} className="h-8 w-8" />
          <ThemeToggle />

          <div className="hidden text-right lg:block">
            <p className="text-sm font-medium leading-tight">{userName}</p>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              {roleLabel(userRole)}
            </p>
          </div>
          <form action={logoutAction}>
            <Button type="submit" variant="outline" size="sm" className="h-8 px-2 sm:px-3">
              <LogOut className="h-4 w-4" />
              <span className="hidden md:inline">Sign out</span>
            </Button>
          </form>
        </div>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-card shadow-xl">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <CompanyMark
                  name={companyName}
                  logoPreset={logoPreset}
                  logoDataUrl={logoDataUrl}
                  className="h-8 w-8 rounded-lg"
                />
                <span className="truncate font-semibold">{companyName}</span>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close menu">
                <X className="h-5 w-5" />
              </Button>
            </div>
            <SidebarNav
              variant="drawer"
              userRole={userRole}
              permissions={permissions}
              onNavigate={() => setOpen(false)}
            />
          </aside>
        </div>
      )}
    </>
  );
}
