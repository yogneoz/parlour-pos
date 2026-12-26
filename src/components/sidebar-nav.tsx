"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  ClipboardList,
  CreditCard,
  FileBarChart,
  FileText,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Package,
  Receipt,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type NavLink = { href: string; label: string; icon: LucideIcon };

const SECTIONS: Array<{ title?: string; links: NavLink[] }> = [
  {
    links: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    title: "Billing & Customers",
    links: [
      { href: "/pos", label: "POS Billing", icon: Receipt },
      { href: "/sales", label: "Sales & Receipts", icon: FileText },
      { href: "/dues", label: "Dues Collection", icon: HandCoins },
    ],
  },
  {
    title: "Purchases & Stock",
    links: [
      { href: "/purchases", label: "Purchase Entry", icon: ShoppingBag },
      { href: "/vendor-payments", label: "Vendor Payments", icon: Wallet },
      { href: "/inventory", label: "Stock & Inventory", icon: ClipboardList },
    ],
  },
  {
    title: "Day & Accounts",
    links: [
      { href: "/till", label: "Till & Day", icon: CreditCard },
      { href: "/accounts", label: "Chart of Accounts", icon: BookOpen },
    ],
  },
  {
    title: "Masters",
    links: [
      { href: "/masters/items", label: "Items & Services", icon: Package },
      { href: "/masters/customers", label: "Customers", icon: Users },
      { href: "/masters/vendors", label: "Vendors", icon: Truck },
      { href: "/masters/banks", label: "Bank Accounts", icon: Landmark },
    ],
  },
];

const UPCOMING = [
  { label: "Reports", icon: FileBarChart },
  { label: "Settings & Backup", icon: Settings },
];

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  const item = (active: boolean) =>
    cn(
      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
      active
        ? "bg-primary text-primary-foreground shadow-sm"
        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
    );

  const isActive = (href: string) =>
    href === "/"
      ? pathname === "/"
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav className="flex flex-col gap-1">
      {SECTIONS.map((section) => (
        <div key={section.title ?? "main"} className="contents">
          {section.title && (
            <p className="mt-5 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
              {section.title}
            </p>
          )}
          {section.links.map((link) => {
            const Icon = link.icon;
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={onNavigate}
                className={item(isActive(link.href))}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {link.label}
              </Link>
            );
          })}
        </div>
      ))}

      <p className="mt-5 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
        Next phases
      </p>
      {UPCOMING.map((link) => {
        const Icon = link.icon;
        return (
          <span
            key={link.label}
            className="flex items-center justify-between rounded-lg px-3 py-2 text-sm text-muted-foreground/60"
          >
            <span className="flex items-center gap-3">
              <Icon className="h-4 w-4 shrink-0" />
              {link.label}
            </span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase">
              Soon
            </span>
          </span>
        );
      })}
    </nav>
  );
}
