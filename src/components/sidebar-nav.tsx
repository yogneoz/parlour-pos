"use client";

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  BookPlus,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  FileBarChart,
  FileCheck2,
  FileMinus,
  FileText,
  QrCode,
  HandCoins,
  Hourglass,
  Landmark,
  LayoutDashboard,
  Package,
  Receipt,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Tags,
  Truck,
  Undo2,
  UserCog,
  UserRound,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SETTINGS_AREA_PERMISSIONS, normalizeUserRole } from "@/lib/permissions";

type NavLink = {
  href: string;
  label: string;
  icon: LucideIcon;
  section?: string;
  permission?: string;
  anyPermission?: readonly string[];
};
type NavGroup = { id: string; title: string; icon: LucideIcon; links: NavLink[] };

// Groups follow the shop work day: overview, counter sales, buying and stock,
// finance, people, academy, reports, master data, then administration.
// Inside a group, sections split long lists.
const GROUPS: NavGroup[] = [
  {
    id: "overview",
    title: "Overview",
    icon: LayoutDashboard,
    links: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/account", label: "My Account", icon: UserCog },
    ],
  },
  {
    id: "sales",
    title: "Sales & Customers",
    icon: Receipt,
    links: [
      { href: "/pos", label: "POS Billing", icon: Receipt, section: "Counter", permission: "sales.pos" },
      { href: "/sales", label: "Sales & Receipts", icon: FileText, section: "Counter", permission: "sales.list" },
      { href: "/returns", label: "Sales Return", icon: RotateCcw, section: "Counter", permission: "sales.returns" },
      { href: "/dues", label: "Dues Collection", icon: HandCoins, section: "Counter", permission: "sales.dues" },
      { href: "/wallet", label: "Customer Wallet", icon: Wallet, section: "Customers", permission: "sales.wallet" },
      { href: "/appointments", label: "Appointments", icon: CalendarClock, section: "Customers", permission: "sales.appointments" },
      { href: "/statements/customers", label: "Customer Statement", icon: ScrollText, section: "Customers", permission: "sales.statements" },
    ],
  },
  {
    id: "purchases",
    title: "Purchases & Stock",
    icon: ShoppingBag,
    links: [
      { href: "/purchases", label: "Purchase Entry", icon: ShoppingBag, section: "Buying", permission: "purchases.entry" },
      { href: "/returns/purchases", label: "Purchase Return", icon: Undo2, section: "Buying", permission: "purchases.returns" },
      { href: "/vendor-payments", label: "Vendor Payments", icon: Wallet, section: "Buying", permission: "purchases.vendor_payments" },
      { href: "/statements/vendors", label: "Vendor Statement", icon: ScrollText, section: "Buying", permission: "purchases.vendor_statements" },
      { href: "/inventory", label: "Stock & Inventory", icon: ClipboardList, section: "Stock", permission: "stock.inventory" },
      { href: "/inventory/stocktake", label: "Stocktake", icon: ClipboardCheck, section: "Stock", permission: "stock.stocktake" },
      { href: "/inventory/expiry", label: "Expiry & Batches", icon: Hourglass, section: "Stock", permission: "stock.expiry" },
      { href: "/inventory/labels", label: "SKU & Batch Labels", icon: Tags, section: "Stock", permission: "stock.labels" },
    ],
  },
  {
    id: "finance",
    title: "Finance & Accounts",
    icon: Landmark,
    links: [
      { href: "/till", label: "Till & Day", icon: CreditCard, section: "Day & Accounts", permission: "finance.till" },
      { href: "/settlements", label: "QR Settlements", icon: QrCode, section: "Day & Accounts", permission: "finance.settlements" },
      { href: "/journals", label: "Journal & Expense", icon: BookPlus, section: "Day & Accounts", permission: "finance.journals" },
      { href: "/notes", label: "Credit & Debit Notes", icon: FileMinus, section: "Day & Accounts", permission: "finance.notes" },
      { href: "/reversals", label: "Voucher Reversal", icon: Undo2, section: "Day & Accounts", permission: "finance.reversals" },
      { href: "/accounts", label: "Chart of Accounts", icon: BookOpen, section: "Ledgers", permission: "finance.accounts" },
      { href: "/masters/banks", label: "Bank Accounts", icon: Landmark, section: "Ledgers", permission: "finance.banks" },
    ],
  },
  {
    id: "payroll",
    title: "Payroll & Staff",
    icon: Users,
    links: [
      { href: "/payroll", label: "Payroll Runs", icon: HandCoins, section: "Payroll", permission: "payroll.runs" },
      { href: "/payroll/payments", label: "Staff Payments", icon: Wallet, section: "Payroll", permission: "payroll.payments" },
      { href: "/payroll/advances", label: "Staff Advances", icon: UserRound, section: "Payroll", permission: "payroll.advances" },
      { href: "/masters/staff", label: "Staff & Pay", icon: UserRound, section: "Staff", permission: "staff.manage" },
    ],
  },
  {
    id: "academy",
    title: "Academy",
    icon: BookOpen,
    links: [
      { href: "/academy/students", label: "Students", icon: Users, permission: "academy.students" },
      { href: "/academy/courses", label: "Courses & Batches", icon: BookOpen, permission: "academy.courses" },
      { href: "/academy/fees", label: "Fees & Dues", icon: HandCoins, permission: "academy.fees" },
    ],
  },
  {
    id: "reports",
    title: "Reports & Tax",
    icon: FileBarChart,
    links: [
      { href: "/reports", label: "Reports", icon: FileBarChart, permission: "reports.view" },
      { href: "/vat-returns", label: "VAT Returns", icon: FileCheck2, permission: "reports.vat" },
    ],
  },
  {
    id: "masters",
    title: "Master Data & Setup",
    icon: Package,
    links: [
      { href: "/masters/items", label: "Items & Services", icon: Package, section: "Catalogue", permission: "masters.items" },
      { href: "/masters/categories", label: "Item Categories", icon: Tags, section: "Catalogue", permission: "masters.categories" },
      { href: "/masters/customers", label: "Customers", icon: Users, section: "Parties", permission: "masters.customers" },
      { href: "/masters/vendors", label: "Vendors", icon: Truck, section: "Parties", permission: "masters.vendors" },
    ],
  },
  {
    id: "administration",
    title: "Administration",
    icon: Settings,
    links: [
      { href: "/settings", label: "Settings", icon: Settings, anyPermission: SETTINGS_AREA_PERMISSIONS },
      { href: "/settings/bs-calendar", label: "BS Calendar", icon: CalendarDays, permission: "admin.bs_calendar" },
      { href: "/settings/fiscal-years", label: "Fiscal Years", icon: CalendarClock, permission: "admin.fiscal_years" },
      { href: "/settings/roles", label: "Roles & Permissions", icon: ShieldCheck, permission: "admin.roles" },
    ],
  },
];

// Links without permission keys (Overview) stay visible to every signed-in user.
// Empty groups drop out of the menu. Search and active highlighting use this filtered list.
function groupsForPermissions(permissions: readonly string[]): NavGroup[] {
  const allowed = new Set(permissions);
  return GROUPS.map((group) => ({
    ...group,
    links: group.links.filter((link) => {
      if (link.permission) return allowed.has(link.permission);
      if (link.anyPermission) return link.anyPermission.some((key) => allowed.has(key));
      return true;
    }),
  })).filter((group) => group.links.length > 0);
}

const SIDEBAR_WIDTH_STORAGE_KEY = "parlour-pos:sidebar-width";
// v2: group ids changed with the light regroup, so old saved choices reset once.
// The role suffix keeps admin and cashier collapse choices separate.
const SIDEBAR_GROUPS_STORAGE_KEY_PREFIX = "parlour-pos:sidebar-groups-v2";

function sidebarGroupsStorageKey(userRole: string): string {
  return `${SIDEBAR_GROUPS_STORAGE_KEY_PREFIX}:${normalizeUserRole(userRole).toLowerCase()}`;
}
const SIDEBAR_DEFAULT_WIDTH = 288;
const SIDEBAR_MIN_WIDTH = 240;
const SIDEBAR_MAX_WIDTH = 520;
const DESKTOP_SIDEBAR_MEDIA_QUERY = "(min-width: 1024px)";
const TOGGLE_ALL_CLASS =
  "flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground";

function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

function readStoredSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    return raw ? clampSidebarWidth(Number(raw)) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

// Saved values live in small stores so server HTML uses the defaults and the
// browser applies storage after hydration.
let currentSidebarWidth: number | null = null;
const sidebarWidthListeners = new Set<() => void>();

function getSidebarWidthSnapshot(): number {
  if (currentSidebarWidth === null) currentSidebarWidth = readStoredSidebarWidth();
  return currentSidebarWidth;
}

function subscribeSidebarWidth(listener: () => void): () => void {
  sidebarWidthListeners.add(listener);
  return () => {
    sidebarWidthListeners.delete(listener);
  };
}

function setSidebarWidth(width: number): number {
  const clamped = clampSidebarWidth(width);
  currentSidebarWidth = clamped;
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
  } catch {
    // Storage can fail in private mode; the width still applies for this session.
  }
  sidebarWidthListeners.forEach((listener) => listener());
  return clamped;
}

// A missing key opens the active group. Stored [] (Collapse all) stays collapsed.
// Unknown group ids are ignored; if none are valid, the active group opens.
function parseOpenGroups(
  raw: string | null,
  fallbackGroupId: string,
  validGroupIds: readonly string[],
): Set<string> {
  const valid = new Set(validGroupIds);
  const fallback = valid.has(fallbackGroupId) ? new Set([fallbackGroupId]) : new Set<string>();
  if (raw === null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    const restored = parsed.filter(
      (id): id is string => typeof id === "string" && valid.has(id),
    );
    if (restored.length === 0 && parsed.length > 0) return fallback;
    return new Set(restored);
  } catch {
    return fallback;
  }
}

// Missing map entry means the storage key has not been read yet.
const openGroupsByKey = new Map<string, string | null>();
const openGroupsListeners = new Set<() => void>();

function getOpenGroupsSnapshot(storageKey: string): string | null {
  if (!openGroupsByKey.has(storageKey)) {
    try {
      openGroupsByKey.set(storageKey, window.localStorage.getItem(storageKey));
    } catch {
      openGroupsByKey.set(storageKey, null);
    }
  }
  return openGroupsByKey.get(storageKey) ?? null;
}

function subscribeOpenGroups(listener: () => void): () => void {
  openGroupsListeners.add(listener);
  return () => {
    openGroupsListeners.delete(listener);
  };
}

function writeOpenGroups(storageKey: string, groups: Set<string>): void {
  const raw = JSON.stringify([...groups]);
  openGroupsByKey.set(storageKey, raw);
  try {
    window.localStorage.setItem(storageKey, raw);
  } catch {
    // Private mode or full storage: expansion still works for this session.
  }
  openGroupsListeners.forEach((listener) => listener());
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightMatch(text: string, tokens: string[]): ReactNode {
  if (tokens.length === 0) return text;
  const tokenSet = new Set(tokens);
  const pattern = tokens.map(escapeRegExp).join("|");
  if (!pattern) return text;
  const parts = text.split(new RegExp(`(${pattern})`, "gi"));
  return parts.map((part, index) =>
    tokenSet.has(part.toLowerCase()) ? (
      <mark key={index} className="rounded-sm bg-accent px-0.5 text-accent-foreground">
        {part}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

type SidebarVariant = "rail" | "drawer";

export function SidebarNav({
  variant = "rail",
  userRole,
  permissions,
  onNavigate,
}: {
  variant?: SidebarVariant;
  userRole: string;
  permissions: readonly string[];
  onNavigate?: () => void;
}) {
  const isRail = variant === "rail";
  const pathname = usePathname() ?? "/";
  const groupsStorageKey = sidebarGroupsStorageKey(userRole);
  const visibleGroups = useMemo(() => groupsForPermissions(permissions), [permissions]);
  const visibleGroupIds = useMemo(() => visibleGroups.map((group) => group.id), [visibleGroups]);
  const visibleLinks = useMemo(
    () => visibleGroups.flatMap((group) => group.links.map((link) => ({ ...link, group }))),
    [visibleGroups],
  );

  // The most specific matching link is active, so /inventory/stocktake does
  // not also highlight /inventory.
  const activeHref = useMemo(() => {
    let best: string | null = null;
    for (const link of visibleLinks) {
      const matches =
        link.href === "/"
          ? pathname === "/"
          : pathname === link.href || pathname.startsWith(`${link.href}/`);
      if (matches && (best === null || link.href.length > best.length)) best = link.href;
    }
    return best;
  }, [pathname, visibleLinks]);

  const activeGroupId = useMemo(() => {
    const match = visibleLinks.find((link) => link.href === activeHref);
    return match?.group.id ?? "overview";
  }, [activeHref, visibleLinks]);

  // Server HTML opens the active group; saved groups load after hydration.
  const openGroupsRaw = useSyncExternalStore(
    subscribeOpenGroups,
    () => getOpenGroupsSnapshot(groupsStorageKey),
    () => null,
  );
  const expandedGroups = useMemo(
    () => parseOpenGroups(openGroupsRaw, activeGroupId, visibleGroupIds),
    [openGroupsRaw, activeGroupId, visibleGroupIds],
  );
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastPathnameRef = useRef<string | null>(null);

  // Resizable rail. Width is stored in px so it does not change with text size.
  const sidebarWidth = useSyncExternalStore(
    subscribeSidebarWidth,
    getSidebarWidthSnapshot,
    () => SIDEBAR_DEFAULT_WIDTH,
  );
  const resizeStartRef = useRef<{ x: number; width: number } | null>(null);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  useEffect(() => {
    if (!isRail) return;
    document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
  }, [isRail, sidebarWidth]);

  // Moving to another page opens its group and leaves the other groups as they are.
  useEffect(() => {
    const previous = lastPathnameRef.current;
    lastPathnameRef.current = pathname;
    if (previous === null || previous === pathname) return;
    const parentGroup = visibleLinks.find((link) => link.href === activeHref)?.group.id;
    if (!parentGroup || expandedGroups.has(parentGroup)) return;
    const next = new Set(expandedGroups);
    next.add(parentGroup);
    writeOpenGroups(groupsStorageKey, next);
  }, [pathname, activeHref, visibleLinks, expandedGroups, groupsStorageKey]);

  // "/" focuses the menu search. Escape clears it. The rail answers only on
  // desktop widths; the drawer answers only while it is open.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isRail && !window.matchMedia(DESKTOP_SIDEBAR_MEDIA_QUERY).matches) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (event.key === "Escape" && (!isTyping || target === searchInputRef.current)) {
        setQuery("");
        return;
      }
      if (event.key === "/" && !isTyping) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isRail]);

  useEffect(() => {
    if (!isResizingSidebar) return;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [isResizingSidebar]);

  const searchTokens = useMemo(
    () => query.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [query],
  );

  // Every word must match the item label, its group title or its section.
  const searchResults = useMemo(() => {
    if (searchTokens.length === 0) return [];
    return visibleLinks.filter((link) => {
      const haystack = `${link.label} ${link.group.title} ${link.section ?? ""}`.toLowerCase();
      return searchTokens.every((token) => haystack.includes(token));
    });
  }, [searchTokens, visibleLinks]);

  const toggleGroup = (groupId: string) => {
    const next = new Set(expandedGroups);
    if (next.has(groupId)) next.delete(groupId);
    else next.add(groupId);
    writeOpenGroups(groupsStorageKey, next);
  };

  const allGroupsExpanded = visibleGroupIds.every((id) => expandedGroups.has(id));
  const anyGroupExpanded = visibleGroupIds.some((id) => expandedGroups.has(id));

  const expandAllGroups = () => {
    writeOpenGroups(groupsStorageKey, new Set(visibleGroupIds));
  };

  const collapseAllGroups = () => {
    writeOpenGroups(groupsStorageKey, new Set<string>());
  };

  const handleNavigate = (groupId: string) => {
    setQuery("");
    // A search result can live in a closed group; open it for the new page.
    if (!expandedGroups.has(groupId)) {
      const next = new Set(expandedGroups);
      next.add(groupId);
      writeOpenGroups(groupsStorageKey, next);
    }
    onNavigate?.();
  };

  const navItemClass = (active: boolean) =>
    cn(
      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
      active
        ? "bg-primary text-primary-foreground shadow-sm"
        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
    );

  // ----- Resizable rail --------------------------------------------------
  // Pointer capture keeps the drag alive outside the handle. Arrow keys,
  // Home and End give the same width without a mouse.
  const handleResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    resizeStartRef.current = { x: event.clientX, width: sidebarWidth };
    setIsResizingSidebar(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Older browsers: dragging still works inside the handle.
    }
    event.preventDefault();
  };

  const handleResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (!start) return;
    setSidebarWidth(start.width + (event.clientX - start.x));
  };

  const handleResizeEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeStartRef.current) return;
    resizeStartRef.current = null;
    setIsResizingSidebar(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore when capture was not set.
    }
  };

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowLeft") next = sidebarWidth - 16;
    else if (event.key === "ArrowRight") next = sidebarWidth + 16;
    else if (event.key === "Home") next = SIDEBAR_MIN_WIDTH;
    else if (event.key === "End") next = SIDEBAR_MAX_WIDTH;
    if (next === null) return;
    event.preventDefault();
    setSidebarWidth(next);
  };

  const resetSidebarWidth = () => {
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {isRail && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize navigation sidebar"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Drag to resize the menu. Double-click to reset."
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeEnd}
          onPointerCancel={handleResizeEnd}
          onKeyDown={handleResizeKeyDown}
          onDoubleClick={resetSidebarWidth}
          className="group absolute inset-y-0 -right-1 z-40 hidden w-2.5 cursor-col-resize touch-none items-center justify-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 lg:flex"
        >
          <span
            className={cn(
              "h-10 w-1 rounded-full transition-colors",
              isResizingSidebar
                ? "bg-primary"
                : "bg-border group-hover:bg-primary/60 group-focus-visible:bg-primary/60",
            )}
          />
        </div>
      )}

      {/* Expand or collapse every group at once. Each group header still toggles itself. */}
      <div className="flex items-center gap-1 border-b px-2.5 py-1.5">
        <button
          type="button"
          onClick={expandAllGroups}
          disabled={allGroupsExpanded}
          title="Expand every menu group"
          aria-label="Expand all menu groups"
          className={TOGGLE_ALL_CLASS}
        >
          <ChevronsDown className="h-3.5 w-3.5 shrink-0" />
          <span className="whitespace-nowrap">Expand all</span>
        </button>
        <button
          type="button"
          onClick={collapseAllGroups}
          disabled={!anyGroupExpanded}
          title="Collapse every menu group"
          aria-label="Collapse all menu groups"
          className={TOGGLE_ALL_CLASS}
        >
          <ChevronsUp className="h-3.5 w-3.5 shrink-0" />
          <span className="whitespace-nowrap">Collapse all</span>
        </button>
      </div>

      {/* Menu search */}
      <div className="border-b px-3 py-2.5">
        <div className="flex items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-1.5 transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search menu… ( / )"
            aria-label="Search menu"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
              title="Clear search"
              aria-label="Clear search"
              className="cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-2 py-2">
        {query.trim() ? (
          searchResults.length > 0 ? (
            searchResults.map((link) => {
              const Icon = link.icon;
              const active = link.href === activeHref;
              return (
                <div key={link.href}>
                  <Link
                    href={link.href}
                    onClick={() => handleNavigate(link.group.id)}
                    aria-current={active ? "page" : undefined}
                    className={navItemClass(active)}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 break-words text-left leading-snug">
                      {highlightMatch(link.label, searchTokens)}
                    </span>
                  </Link>
                  <p className="-mt-0.5 truncate pb-1 pl-10 pr-3 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                    {link.section ? `${link.group.title} · ${link.section}` : link.group.title}
                  </p>
                </div>
              );
            })
          ) : (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">
              No menu items match &ldquo;{query.trim()}&rdquo;.
            </p>
          )
        ) : (
          visibleGroups.map((group) => {
            const isExpanded = expandedGroups.has(group.id);
            const containsActive = group.links.some((link) => link.href === activeHref);
            const GroupIcon = group.icon;
            return (
              <div key={group.id} className="mb-0.5">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={isExpanded}
                  aria-controls={isExpanded ? `nav-group-${group.id}` : undefined}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
                    containsActive
                      ? "bg-secondary text-secondary-foreground"
                      : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <GroupIcon
                      className={cn(
                        "h-5 w-5 shrink-0",
                        containsActive ? "text-primary" : "text-muted-foreground",
                      )}
                    />
                    <span className="break-words text-left leading-snug">{group.title}</span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                      isExpanded && "rotate-180",
                    )}
                  />
                </button>

                {isExpanded && (
                  <div
                    id={`nav-group-${group.id}`}
                    className="mb-1.5 ml-3 mt-0.5 space-y-0.5 border-l border-border pl-2"
                  >
                    {group.links.map((link, index) => {
                      const previousSection = group.links[index - 1]?.section;
                      const showSection = Boolean(link.section && link.section !== previousSection);
                      const Icon = link.icon;
                      const active = link.href === activeHref;
                      return (
                        <Fragment key={link.href}>
                          {showSection && (
                            <p className="sticky top-0 z-10 bg-card px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                              {link.section}
                            </p>
                          )}
                          <Link
                            href={link.href}
                            onClick={() => handleNavigate(group.id)}
                            aria-current={active ? "page" : undefined}
                            className={navItemClass(active)}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span className="min-w-0 break-words text-left leading-snug">
                              {link.label}
                            </span>
                          </Link>
                        </Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </nav>
    </div>
  );
}
