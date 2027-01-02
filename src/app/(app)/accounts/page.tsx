import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CornerDownRight, Lock, Pencil, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_CLASS_ORDER,
  type AccountClass,
} from "@/lib/coa";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { AccountForm } from "./account-form";

export const metadata: Metadata = { title: "Chart of Accounts" };

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; parent?: string; saved?: string }>;
}) {
  await requirePermission("finance.accounts");
  const isAdmin = true;
  const { edit, saved, parent: parentParam } = await searchParams;

  const accounts = await prisma.account.findMany({
    orderBy: { code: "asc" },
    include: { bankAccount: true },
  });

  const editParam = isAdmin ? edit : undefined;
  const editingNew = editParam === "new";
  const editing = editParam && !editingNew ? accounts.find((a) => a.id === editParam) : undefined;
  const canEdit = Boolean(editing && !editing.isSystem);
  const parentGroupAccount =
    editingNew && parentParam
      ? accounts.find((a) => a.id === parentParam && a.isGroup) ?? null
      : null;
  const addLedgerMode = editingNew && Boolean(parentGroupAccount);
  const showForm = editingNew || canEdit;
  const groupOption = (a: (typeof accounts)[number]) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    type: a.type,
    classification: a.classification,
  });
  const groups = accounts.filter((a) => a.isGroup && a.id !== editing?.id).map(groupOption);
  const formParentGroup =
    addLedgerMode && parentGroupAccount ? groupOption(parentGroupAccount) : null;

  const byClass = new Map<string, typeof accounts>();
  for (const a of accounts) {
    const list = byClass.get(a.classification) ?? [];
    list.push(a);
    byClass.set(a.classification, list);
  }
  const total = accounts.filter((a) => !a.isGroup).length;

  const buildRows = (list: typeof accounts) => {
    const ROOT = "__root";
    const ids = new Set(list.map((a) => a.id));
    const childMap = new Map<string, typeof accounts>();
    for (const a of list) {
      const key = a.parentId && ids.has(a.parentId) ? a.parentId : ROOT;
      const bucket = childMap.get(key);
      if (bucket) bucket.push(a);
      else childMap.set(key, [a]);
    }
    const rows: { account: (typeof accounts)[number]; depth: number }[] = [];
    const visited = new Set<string>();
    const visit = (key: string, depth: number) => {
      for (const a of childMap.get(key) ?? []) {
        if (visited.has(a.id)) continue;
        visited.add(a.id);
        rows.push({ account: a, depth });
        visit(a.id, depth + 1);
      }
    };
    visit(ROOT, 0);
    for (const a of list) {
      if (!visited.has(a.id)) {
        visited.add(a.id);
        rows.push({ account: a, depth: 0 });
      }
    }
    return rows;
  };

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Chart of Accounts</h1>
          <p className="text-sm text-muted-foreground">
            {total} ledgers under NFRS for SMEs / NAS. Seeded system accounts are locked. Groups are
            headers only; add child ledgers under a group to create accounts that take postings.
            {isAdmin
              ? " Bank ledgers under 1020 Bank Accounts link to POS Bank / QR and settlements."
              : " Needs the Chart of Accounts permission to add or edit accounts."}
          </p>
        </div>
        {isAdmin && (
          <Button asChild>
            <Link href="/accounts?edit=new" scroll={false}>
              <Plus className="h-4 w-4" /> Add Account Group
            </Link>
          </Button>
        )}
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Account saved.
        </div>
      )}

      {isAdmin && editParam && !editingNew && editing?.isSystem && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <Lock className="h-4 w-4" /> System accounts are locked. They cannot be edited.
        </div>
      )}

      {showForm && (
        <QuickActionDialog
          title={
            editing
              ? `Edit ${editing.isGroup ? "group" : "account"} ${editing.code}`
              : addLedgerMode
                ? "Add child ledger"
                : "Add account group"
          }
          description={
            addLedgerMode && parentGroupAccount
              ? `Ledger under ${parentGroupAccount.code} — ${parentGroupAccount.name}. Only ledgers take postings.`
              : editing
                ? "Normal balance comes from the group. Accounts with postings or child accounts cannot change type or class."
                : "Groups are headers only and cannot take postings. Save the group, then add child ledgers under it."
          }
          closeHref="/accounts"
          className="max-w-3xl"
        >
          <AccountForm
            mode={addLedgerMode ? "ledger" : editing ? "edit" : "group"}
            parentGroup={formParentGroup}
            groups={groups}
            account={
              editing && canEdit
                ? {
                    id: editing.id,
                    code: editing.code,
                    name: editing.name,
                    type: editing.type,
                    classification: editing.classification,
                    parentId: editing.parentId,
                    isGroup: editing.isGroup,
                    isCash: editing.isCash,
                    isTill: editing.isTill,
                    isBank: editing.isBank,
                    active: editing.active,
                    description: editing.description,
                    bankAccount: editing.bankAccount
                      ? {
                          bankName: editing.bankAccount.bankName,
                          accountNumber: editing.bankAccount.accountNumber,
                          branch: editing.bankAccount.branch,
                          type: editing.bankAccount.type,
                        }
                      : null,
                  }
                : null
            }
          />
        </QuickActionDialog>
      )}

      {ACCOUNT_CLASS_ORDER.map((cls) => {
        const list = byClass.get(cls);
        if (!list?.length) return null;
        const rows = buildRows(list);
        return (
          <Card key={cls}>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">{ACCOUNT_CLASS_LABELS[cls as AccountClass]}</CardTitle>
                <Badge variant="secondary">{list.filter((a) => !a.isGroup).length}</Badge>
              </div>
              <CardDescription>
                Account codes {list[0].code} – {list[list.length - 1].code}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Code</th>
                      <th className="px-3 py-1.5 font-medium">Account</th>
                      <th className="hidden px-3 py-1.5 font-medium sm:table-cell">Type</th>
                      <th className="px-3 py-1.5 font-medium">Normal</th>
                      <th className="px-3 py-1.5 font-medium">Flags</th>
                      {isAdmin && <th className="px-3 py-1.5 text-right font-medium">Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ account: a, depth }) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{a.code}</td>
                        <td className="px-3 py-1.5">
                          <span
                            className="inline-flex items-start gap-1"
                            style={depth ? { paddingLeft: `${depth * 16}px` } : undefined}
                          >
                            {depth > 0 && (
                              <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
                            )}
                            <span className={a.isGroup ? "font-semibold" : ""}>{a.name}</span>
                          </span>
                          {!a.active && <Badge variant="muted" className="ml-2">Inactive</Badge>}
                        </td>
                        <td className="hidden px-3 py-1.5 text-xs text-muted-foreground sm:table-cell">
                          {a.type}
                        </td>
                        <td className="px-3 py-1.5 text-xs">{a.normalBalance === "DEBIT" ? "Dr" : "Cr"}</td>
                        <td className="px-3 py-1.5">
                          <div className="flex flex-wrap gap-1">
                            {a.isGroup && <Badge variant="muted">Group</Badge>}
                            {a.isTill && <Badge variant="default">Till</Badge>}
                            {a.isCash && !a.isTill && <Badge variant="secondary">Cash</Badge>}
                            {a.isBank && <Badge variant="secondary">Bank</Badge>}
                            {a.isSystem && <Badge variant="outline">System</Badge>}
                          </div>
                        </td>
                        {isAdmin && (
                          <td className="px-3 py-1.5 text-right">
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {a.isGroup && (
                                <Button asChild variant="ghost" size="sm">
                                  <Link href={`/accounts?edit=new&parent=${a.id}`} scroll={false}>
                                    <Plus className="h-3.5 w-3.5" />
                                    Add child ledger
                                  </Link>
                                </Button>
                              )}
                              {!a.isSystem && (
                                <Button asChild variant="ghost" size="sm">
                                  <Link href={`/accounts?edit=${a.id}`} scroll={false}>
                                    <Pencil className="h-3.5 w-3.5" />
                                    Edit
                                  </Link>
                                </Button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
