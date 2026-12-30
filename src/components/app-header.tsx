"use client";

import { useState } from "react";
import { LogOut, Menu, X } from "lucide-react";
import { logoutAction } from "@/lib/auth/actions";
import { CompanyMark } from "@/components/company-mark";
import { SidebarNav } from "@/components/sidebar-nav";
import { Button } from "@/components/ui/button";

type Props = {
  companyName: string;
  logoPreset?: string | null;
  logoDataUrl?: string | null;
  dateLabel: string;
  userName: string;
  userRole: string;
};

export function AppHeader({
  companyName,
  logoPreset,
  logoDataUrl,
  dateLabel,
  userName,
  userRole,
}: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b bg-card/90 px-4 backdrop-blur lg:px-8">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div>
            <p className="text-sm font-semibold leading-tight sm:text-base">{companyName}</p>
            <p className="text-xs text-muted-foreground">{dateLabel}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden text-right sm:block">
            <p className="text-sm font-medium leading-tight">{userName}</p>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{userRole}</p>
          </div>
          <form action={logoutAction}>
            <Button type="submit" variant="outline" size="sm">
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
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
            <SidebarNav variant="drawer" onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
    </>
  );
}
