import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { ACCOUNT_CLASS_LABELS, ACCOUNT_CLASS_ORDER, type AccountClass } from "@/lib/coa";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Chart of Accounts" };

export default async function AccountsPage() {
  await requireUser();

  const accounts = await prisma.account.findMany({
    orderBy: { code: "asc" },
    include: { parent: { select: { code: true, name: true } } },
  });

  const byClass = new Map<string, typeof accounts>();
  for (const a of accounts) {
    const list = byClass.get(a.classification) ?? [];
    list.push(a);
    byClass.set(a.classification, list);
  }

  const total = accounts.filter((a) => !a.isGroup).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Chart of Accounts</h1>
        <p className="text-sm text-muted-foreground">
          {total} ledger accounts under NFRS for SMEs / NAS. Seeded accounts are protected from
          deletion. Add and edit screens arrive in Phase 2.
        </p>
      </div>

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
              <CardDescription>Account codes {list[0].code} – {list[list.length - 1].code}</CardDescription>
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
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((a) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{a.code}</td>
                        <td className="px-4 py-2">
                          <span className={a.isGroup ? "font-semibold" : ""}>{a.name}</span>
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
