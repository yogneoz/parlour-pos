import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Lock, Pencil, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_CLASS_ORDER,
  type AccountClass,
} from "@/lib/coa";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AccountForm } from "./account-form";

export const metadata: Metadata = { title: "Chart of Accounts" };

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; saved?: string }>;
}) {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const { edit, saved } = await searchParams;

  const accounts = await prisma.account.findMany({
    orderBy: { code: "asc" },
    include: { parent: { select: { code: true, name: true } } },
  });

  const editParam = isAdmin ? edit : undefined;
  const editingNew = editParam === "new";
  const editing = editParam && !editingNew ? accounts.find((a) => a.id === editParam) : undefined;
  const canEdit = Boolean(editing && !editing.isSystem);
  const showForm = editingNew || canEdit;
  const groups = accounts
    .filter((a) => a.isGroup && a.id !== editing?.id)
    .map((a) => ({ id: a.id, code: a.code, name: a.name }));

  const byClass = new Map<string, typeof accounts>();
  for (const a of accounts) {
    const list = byClass.get(a.classification) ?? [];
    list.push(a);
    byClass.set(a.classification, list);
  }
  const total = accounts.filter((a) => !a.isGroup).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Chart of Accounts</h1>
          <p className="text-sm text-muted-foreground">
            {total} ledger accounts under NFRS for SMEs / NAS. Seeded system accounts are locked.
            {isAdmin ? " You can add your own accounts." : " Only an Admin can add or edit accounts."}
          </p>
        </div>
        {isAdmin && !showForm && (
          <Button asChild>
            <Link href="/accounts?edit=new">
              <Plus className="h-4 w-4" />
              Add account
            </Link>
          </Button>
        )}
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Account saved.
        </div>
      )}

      {isAdmin && editParam && !editingNew && editing?.isSystem && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <Lock className="h-4 w-4" />
          System accounts are locked. They cannot be edited.
        </div>
      )}

      {showForm && (
        <Card id="form">
          <CardHeader>
            <CardTitle>{editing ? `Edit account ${editing.code}` : "New account"}</CardTitle>
            <CardDescription>
              Normal balance is set from the group. Accounts with postings cannot change type or group.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AccountForm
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
                      active: editing.active,
                      description: editing.description,
                    }
                  : null
              }
            />
          </CardContent>
        </Card>
      )}

      {ACCOUNT_CLASS_ORDER.map((cls) => {
        const list = byClass.get(cls);
        if (!list?.length) return null;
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
                      <th className="px-4 py-2 font-medium">Code</th>
                      <th className="px-4 py-2 font-medium">Account</th>
                      <th className="hidden px-4 py-2 font-medium sm:table-cell">Type</th>
                      <th className="px-4 py-2 font-medium">Normal</th>
                      <th className="px-4 py-2 font-medium">Flags</th>
                      {isAdmin && <th className="px-4 py-2 text-right font-medium">Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((a) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{a.code}</td>
                        <td className="px-4 py-2">
                          <span className={a.isGroup ? "font-semibold" : ""}>{a.name}</span>
                          {!a.active && <Badge variant="muted" className="ml-2">Inactive</Badge>}
                          {a.parent && (
                            <span className="ml-2 text-xs text-muted-foreground">
                              under {a.parent.code} {a.parent.name}
                            </span>
                          )}
                        </td>
                        <td className="hidden px-4 py-2 text-xs text-muted-foreground sm:table-cell">
                          {a.type}
                        </td>
                        <td className="px-4 py-2 text-xs">{a.normalBalance === "DEBIT" ? "Dr" : "Cr"}</td>
                        <td className="px-4 py-2">
                          <div className="flex flex-wrap gap-1">
                            {a.isGroup && <Badge variant="muted">Group</Badge>}
                            {a.isTill && <Badge variant="default">Till</Badge>}
                            {a.isCash && !a.isTill && <Badge variant="secondary">Cash</Badge>}
                            {a.isBank && <Badge variant="secondary">Bank</Badge>}
                            {a.isSystem && <Badge variant="outline">System</Badge>}
                          </div>
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-2 text-right">
                            {!a.isSystem && (
                              <Button asChild variant="ghost" size="sm">
                                <Link href={`/accounts?edit=${a.id}#form`}>
                                  <Pencil className="h-3.5 w-3.5" />
                                  Edit
                                </Link>
                              </Button>
                            )}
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
