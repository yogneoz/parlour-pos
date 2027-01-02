import type { Metadata } from "next";
import Link from "next/link";
import {
  BookOpen,
  CalendarClock,
  Package,
  Receipt,
  Search,
  ShoppingBag,
  Truck,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { getUserPermissions } from "@/lib/permission-service";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { filterText, type FilterParam } from "@/lib/register-filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "Search" };

type SearchResult = {
  id: string;
  title: string;
  meta: string;
  detail?: string;
  amount?: string;
  href: string;
  badge?: string;
};

function ResultRow({ item }: { item: SearchResult }) {
  return (
    <Link
      href={item.href}
      className="flex items-start justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-accent/60"
    >
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="break-words text-sm font-medium">{item.title}</span>
          {item.badge ? <Badge variant="muted">{item.badge}</Badge> : null}
        </span>
        <span className="mt-0.5 block break-words text-xs text-muted-foreground">
          {item.meta}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {item.amount ? <span className="block font-mono text-xs font-semibold">{item.amount}</span> : null}
        {item.detail ? (
          <span className="mt-0.5 block text-[11px] text-muted-foreground">{item.detail}</span>
        ) : null}
      </span>
    </Link>
  );
}

function ResultGroup({
  title,
  icon: Icon,
  items,
}: {
  title: string;
  icon: LucideIcon;
  items: SearchResult[];
}) {
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icon className="h-4 w-4 text-primary" /> {title}
          </CardTitle>
          <Badge variant="secondary">{items.length}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-0.5 p-2">
        {items.map((item) => (
          <ResultRow key={item.id} item={item} />
        ))}
      </CardContent>
    </Card>
  );
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: FilterParam }>;
}) {
  const user = await requireUser();
  const permissions = await getUserPermissions(user.id, user.role);
  const can = (permission: string) => hasPermission(permissions, permission);
  const params = await searchParams;
  const q = filterText(params.q);
  const needle = q;

  if (!needle) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <div className="flex flex-col gap-0.5">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Search className="h-5 w-5 text-primary" /> Search
          </h1>
          <p className="text-sm text-muted-foreground">
            Search sales, purchases, parties, items, students, staff, appointments and vouchers.
          </p>
        </div>
        <Card>
          <CardContent className="p-4">
            <form method="get" action="/search" className="flex flex-wrap items-center gap-2" role="search">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  name="q"
                  placeholder="Invoice no., bill no., party, phone, SKU, student no., staff or voucher no."
                  aria-label="Search all records"
                  className="pl-9"
                  maxLength={80}
                  autoFocus
                />
              </div>
              <Button type="submit">
                <Search className="h-4 w-4" /> Search
              </Button>
            </form>
          </CardContent>
        </Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { href: "/sales", label: "Sales & Receipts", icon: Receipt, permission: "sales.list" },
            { href: "/purchases", label: "Purchase Entry", icon: ShoppingBag, permission: "purchases.entry" },
            { href: "/masters/customers", label: "Customers", icon: Users, permission: "masters.customers" },
            { href: "/masters/vendors", label: "Vendors", icon: Truck, permission: "masters.vendors" },
            { href: "/masters/items", label: "Items & Services", icon: Package, permission: "masters.items" },
            { href: "/academy/students", label: "Students", icon: BookOpen, permission: "academy.students" },
          ]
            .filter((item) => can(item.permission))
            .map((item) => {
            const Icon = item.icon;
            return (
              <Button key={item.href} asChild variant="outline" className="justify-start">
                <Link href={item.href}>
                  <Icon className="h-4 w-4" /> {item.label}
                </Link>
              </Button>
            );
          })}
        </div>
      </div>
    );
  }

  const [sales, purchases, customers, vendors, items, students, staff, vouchers, appointments] =
    await Promise.all([
      can("sales.list")
        ? prisma.sale.findMany({
        where: {
          OR: [
            { invoiceNo: { contains: needle } },
            { notes: { contains: needle } },
            { customer: { is: { name: { contains: needle } } } },
          ],
        },
        orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
        take: 6,
        select: {
          id: true,
          invoiceNo: true,
          bsDate: true,
          totalPaisa: true,
          customer: { select: { name: true } },
          voucher: { select: { status: true } },
        },
      })
        : Promise.resolve([]),
      can("purchases.entry")
        ? prisma.purchase.findMany({
        where: {
          OR: [
            { purchaseNo: { contains: needle } },
            { supplierBillNo: { contains: needle } },
            { notes: { contains: needle } },
            { vendor: { is: { name: { contains: needle } } } },
          ],
        },
        orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
        take: 6,
        select: {
          id: true,
          purchaseNo: true,
          supplierBillNo: true,
          bsDate: true,
          totalPaisa: true,
          vendor: { select: { name: true } },
        },
      })
        : Promise.resolve([]),
      can("masters.customers")
        ? prisma.customer.findMany({
        where: {
          OR: [
            { name: { contains: needle } },
            { phone: { contains: needle } },
            { address: { contains: needle } },
          ],
        },
        orderBy: { name: "asc" },
        take: 6,
        select: { id: true, name: true, phone: true, address: true, active: true },
      })
        : Promise.resolve([]),
      can("masters.vendors")
        ? prisma.vendor.findMany({
        where: {
          OR: [
            { name: { contains: needle } },
            { contactPerson: { contains: needle } },
            { phone: { contains: needle } },
            { address: { contains: needle } },
          ],
        },
        orderBy: { name: "asc" },
        take: 6,
        select: {
          id: true,
          name: true,
          contactPerson: true,
          phone: true,
          address: true,
          active: true,
        },
      })
        : Promise.resolve([]),
      can("masters.items")
        ? prisma.item.findMany({
        where: {
          OR: [
            { name: { contains: needle } },
            { sku: { contains: needle } },
            { barcode: { contains: needle } },
          ],
        },
        orderBy: { name: "asc" },
        take: 6,
        select: { id: true, name: true, sku: true, kind: true, unit: true, active: true },
      })
        : Promise.resolve([]),
      can("academy.students")
        ? prisma.student.findMany({
        where: {
          OR: [
            { name: { contains: needle } },
            { phone: { contains: needle } },
            { studentNo: { contains: needle } },
            { guardianName: { contains: needle } },
            { guardianPhone: { contains: needle } },
          ],
        },
        orderBy: { name: "asc" },
        take: 6,
        select: { id: true, name: true, studentNo: true, phone: true, status: true },
      })
        : Promise.resolve([]),
      can("staff.manage")
        ? prisma.staff.findMany({
        where: {
          OR: [
            { name: { contains: needle } },
            { phone: { contains: needle } },
            { staffCode: { contains: needle } },
          ],
        },
        orderBy: { name: "asc" },
        take: 6,
        select: { id: true, name: true, staffCode: true, phone: true, active: true },
      })
        : Promise.resolve([]),
      can("finance.journals") && can("finance.reversals")
        ? prisma.voucher.findMany({
            where: {
              OR: [{ voucherNo: { contains: needle } }, { narration: { contains: needle } }],
            },
            orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
            take: 6,
            select: {
              id: true,
              voucherNo: true,
              type: true,
              status: true,
              bsDate: true,
              totalPaisa: true,
              narration: true,
            },
          })
        : Promise.resolve([]),
      can("sales.appointments")
        ? prisma.appointment.findMany({
        where: {
          OR: [
            { customerName: { contains: needle } },
            { customerPhone: { contains: needle } },
            { notes: { contains: needle } },
          ],
        },
        orderBy: [{ adDate: "desc" }, { startTime: "desc" }],
        take: 6,
        select: {
          id: true,
          customerName: true,
          customerPhone: true,
          bsDate: true,
          startTime: true,
          status: true,
          staff: { select: { name: true } },
        },
      })
        : Promise.resolve([]),
    ]);

  const groups: Array<{ title: string; icon: LucideIcon; items: SearchResult[] }> = [
    {
      title: "Sales & Receipts",
      icon: Receipt,
      items: sales.map((s) => ({
        id: s.id,
        title: s.customer?.name ?? "Walk-in customer",
        meta: `${s.invoiceNo} · ${formatBsReadable(s.bsDate)} BS${s.voucher.status === "REVERSED" ? " · Reversed" : ""}`,
        amount: formatNPR(s.totalPaisa),
        href: `/sales?q=${encodeURIComponent(s.invoiceNo)}`,
      })),
    },
    {
      title: "Purchases",
      icon: ShoppingBag,
      items: purchases.map((p) => ({
        id: p.id,
        title: p.vendor.name,
        meta: `${p.purchaseNo}${p.supplierBillNo ? ` · Bill ${p.supplierBillNo}` : ""} · ${formatBsReadable(p.bsDate)} BS`,
        amount: formatNPR(p.totalPaisa),
        href: `/purchases?q=${encodeURIComponent(p.purchaseNo)}`,
      })),
    },
    {
      title: "Customers",
      icon: Users,
      items: customers.map((c) => ({
        id: c.id,
        title: c.name,
        meta: [c.phone, c.address].filter(Boolean).join(" · ") || "Customer",
        href: `/masters/customers?q=${encodeURIComponent(c.name)}`,
        badge: c.active ? undefined : "Inactive",
      })),
    },
    {
      title: "Vendors",
      icon: Truck,
      items: vendors.map((v) => ({
        id: v.id,
        title: v.name,
        meta: [v.contactPerson, v.phone, v.address].filter(Boolean).join(" · ") || "Vendor",
        href: `/masters/vendors?q=${encodeURIComponent(v.name)}`,
        badge: v.active ? undefined : "Inactive",
      })),
    },
    {
      title: "Items & Services",
      icon: Package,
      items: items.map((item) => ({
        id: item.id,
        title: item.name,
        meta: [
          item.sku ? `SKU ${item.sku}` : "",
          item.kind === "SERVICE" ? "Service" : item.kind === "RETAIL_PRODUCT" ? "Retail product" : "Consumable",
        ]
          .filter(Boolean)
          .join(" · "),
        detail: `Unit: ${item.unit}`,
        href: `/masters/items?q=${encodeURIComponent(item.name)}`,
        badge: item.active ? undefined : "Inactive",
      })),
    },
    {
      title: "Students",
      icon: BookOpen,
      items: students.map((s) => ({
        id: s.id,
        title: s.name,
        meta: [s.studentNo, s.phone].filter(Boolean).join(" · "),
        href: `/academy/students/${s.id}`,
        badge: s.status === "ACTIVE" ? undefined : s.status,
      })),
    },
    {
      title: "Staff",
      icon: UserRound,
      items: staff.map((s) => ({
        id: s.id,
        title: s.name,
        meta: [s.staffCode, s.phone].filter(Boolean).join(" · ") || "Staff member",
        href: `/masters/staff?q=${encodeURIComponent(s.name)}`,
        badge: s.active ? undefined : "Inactive",
      })),
    },
    {
      title: "Vouchers",
      icon: Receipt,
      items: vouchers.map((v) => ({
        id: v.id,
        title: `${v.voucherNo}`,
        meta: `${v.type.replaceAll("_", " ")} · ${formatBsReadable(v.bsDate)} BS${v.status === "REVERSED" ? " · Reversed" : ""}${v.narration ? ` · ${v.narration}` : ""}`,
        amount: formatNPR(v.totalPaisa),
        href: `/reversals/${v.id}`,
      })),
    },
    {
      title: "Appointments",
      icon: CalendarClock,
      items: appointments.map((a) => ({
        id: a.id,
        title: a.customerName || a.customerPhone || "Appointment",
        meta: `${formatBsReadable(a.bsDate)} BS · ${a.startTime}${a.staff ? ` · ${a.staff.name}` : ""}`,
        detail: a.status,
        href: `/appointments?q=${encodeURIComponent(a.customerName || a.customerPhone || needle)}`,
      })),
    },
  ];

  const totalMatches = groups.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-col gap-0.5">
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
          <Search className="h-5 w-5 text-primary" /> Search
        </h1>
        <p className="text-sm text-muted-foreground">
          Results for &ldquo;{needle}&rdquo;. Each group shows up to 6 matches.
        </p>
      </div>

      <Card>
        <CardContent className="p-4">
          <form method="get" action="/search" className="flex flex-wrap items-center gap-2" role="search">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                name="q"
                defaultValue={needle}
                placeholder="Invoice no., bill no., party, phone, SKU, student no., staff or voucher no."
                aria-label="Search all records"
                className="pl-9"
                maxLength={80}
              />
            </div>
            <Button type="submit">
              <Search className="h-4 w-4" /> Search
            </Button>
            <Button asChild variant="outline">
              <Link href="/search">Clear</Link>
            </Button>
          </form>
        </CardContent>
      </Card>

      {totalMatches === 0 ? (
        <Card>
          <CardHeader className="items-center text-center">
            <CardTitle>No records match &ldquo;{needle}&rdquo;</CardTitle>
            <CardDescription>
              Check the spelling, or search with a phone number, invoice number, SKU or voucher
              number.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {groups.map((group) => (
            <ResultGroup
              key={group.title}
              title={group.title}
              icon={group.icon}
              items={group.items}
            />
          ))}
        </div>
      )}
    </div>
  );
}
