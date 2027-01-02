import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Landmark, Pencil, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { BANK_TYPE_LABELS, type BankType } from "@/lib/banks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  type FilterParam,
} from "@/lib/register-filters";
import { BankForm } from "./bank-form";

export const metadata: Metadata = { title: "Bank Accounts" };

const ACTIVE_OPTIONS = [
  { value: "", label: "All accounts" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

export default async function BanksPage({
  searchParams,
}: {
  searchParams: Promise<{
    edit?: string;
    saved?: string;
    q?: FilterParam;
    active?: FilterParam;
  }>;
}) {
  await requirePermission("finance.banks");
  const isAdmin = true;
  const params = await searchParams;
  const { edit, saved } = params;
  const q = filterText(params.q);
  const active = filterOption(params.active, ["ACTIVE", "INACTIVE"] as const);
  const where: Prisma.BankAccountWhereInput = {};
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { bankName: { contains: q } },
      { accountNumber: { contains: q } },
      { branch: { contains: q } },
      { notes: { contains: q } },
    ];
  }
  if (active) where.active = active === "ACTIVE";
  const activeFilterCount = [q, active].filter(Boolean).length;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    active: active || undefined,
  };
  const listQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(filterQuery)) {
    if (value) listQuery.set(key, value);
  }
  const closeHref = listQuery.size > 0 ? `/masters/banks?${listQuery.toString()}` : "/masters/banks";

  const banks = await prisma.bankAccount.findMany({
    where,
    orderBy: { createdAt: "asc" },
    include: { account: { select: { code: true, active: true } } },
  });

  const editParam = isAdmin ? edit : undefined;
  const editingNew = editParam === "new";
  const editing = editParam && !editingNew ? banks.find((b) => b.id === editParam) : undefined;
  const showForm = editingNew || Boolean(editing);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Bank Accounts</h1>
          <p className="text-sm text-muted-foreground">
            Current, savings, QR settlement and wallet accounts. Each one gets its own ledger account
            under 1020 Bank Accounts.
          </p>
        </div>
        {isAdmin && (
          <Button asChild>
            <Link href="/masters/banks?edit=new" scroll={false}>
              <Plus className="h-4 w-4" />
              Add bank account
            </Link>
          </Button>
        )}
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Bank account saved.
        </div>
      )}

      {!isAdmin && (
        <p className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
          Needs the Bank Accounts permission to add or edit bank accounts.
        </p>
      )}

      {showForm && isAdmin && (
        <QuickActionDialog
          title={editing ? `Edit ${editing.name}` : "Add bank account"}
          description="The display name is used on receipts, vouchers and reports."
          closeHref={closeHref}
        >
          <BankForm
            bank={
              editing
                ? {
                    id: editing.id,
                    name: editing.name,
                    bankName: editing.bankName,
                    accountNumber: editing.accountNumber,
                    branch: editing.branch,
                    type: editing.type,
                    active: editing.active,
                    notes: editing.notes,
                    ledgerCode: editing.account.code,
                  }
                : null
            }
          />
        </QuickActionDialog>
      )}

      <RegisterFilterCard
        action="/masters/banks"
        activeFilterCount={activeFilterCount}
        resultCount={banks.length}
        resultLabel="bank accounts"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Name, bank, account no. or branch",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "active",
            label: "Status",
            value: active,
            options: ACTIVE_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Bank &amp; wallet accounts</CardTitle>
            <Badge variant="secondary">{banks.length}</Badge>
          </div>
          <CardDescription>Used for QR/card receipts, bank deposits and reconciliation.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {banks.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <Landmark className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No bank accounts match these filters.{" "}
                  <Link href="/masters/banks" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No bank accounts yet. Add Nabil, NIC Asia, Global IME, eSewa/Fonepay settlement accounts here."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Ledger</th>
                    <th className="px-3 py-1.5 font-medium">Name</th>
                    <th className="px-3 py-1.5 font-medium">Type</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Account number</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Branch</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    {isAdmin && <th className="px-3 py-1.5 text-right font-medium">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {banks.map((b) => (
                    <tr key={b.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{b.account.code}</td>
                      <td className="px-3 py-1.5">
                        <span className="font-medium">{b.name}</span>
                        <span className="block text-xs text-muted-foreground">{b.bankName}</span>
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        {BANK_TYPE_LABELS[b.type as BankType] ?? b.type}
                      </td>
                      <td className="hidden px-3 py-1.5 font-mono text-xs md:table-cell">{b.accountNumber}</td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                        {b.branch || "—"}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge variant={b.active ? "success" : "muted"}>
                          {b.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-1.5 text-right">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/masters/banks?edit=${b.id}`} scroll={false}>
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Link>
                          </Button>
                        </td>
                      )}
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
