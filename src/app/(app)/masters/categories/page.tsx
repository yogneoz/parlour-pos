import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Pencil, Plus, Tags } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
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
import { CategoryForm } from "./category-form";

export const metadata: Metadata = { title: "Item Categories" };

const ACTIVE_OPTIONS = [
  { value: "", label: "All categories" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{
    edit?: string;
    saved?: string;
    q?: FilterParam;
    active?: FilterParam;
  }>;
}) {
  await requirePermission("masters.categories");
  const params = await searchParams;
  const { edit, saved } = params;
  const q = filterText(params.q);
  const active = filterOption(params.active, ["ACTIVE", "INACTIVE"] as const);
  const where: Prisma.CategoryWhereInput = {};
  if (q) {
    where.OR = [{ name: { contains: q } }, { description: { contains: q } }];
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
  const closeHref =
    listQuery.size > 0 ? `/masters/categories?${listQuery.toString()}` : "/masters/categories";

  const categories = await prisma.category.findMany({
    where,
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: { _count: { select: { items: true } } },
  });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? categories.find((c) => c.id === edit) : undefined;
  const showForm = editingNew || Boolean(editing);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Item Categories</h1>
          <p className="text-sm text-muted-foreground">
            Group services and products, for example Hair, Skin or Retail. Categories filter Quick
            pick on POS and split sales in the MIS report.
          </p>
        </div>
        <Button asChild>
          <Link href="/masters/categories?edit=new" scroll={false}>
            <Plus className="h-4 w-4" /> Add category
          </Link>
        </Button>
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Category saved.
        </div>
      )}

      {showForm && (
        <QuickActionDialog
          title={editing ? `Edit ${editing.name}` : "Add category"}
          description="Names are unique. Inactive categories stay on old items but are hidden from new choices."
          closeHref={closeHref}
        >
          <CategoryForm
            category={
              editing
                ? {
                    id: editing.id,
                    name: editing.name,
                    description: editing.description,
                    active: editing.active,
                  }
                : null
            }
          />
        </QuickActionDialog>
      )}

      <RegisterFilterCard
        action="/masters/categories"
        activeFilterCount={activeFilterCount}
        resultCount={categories.length}
        resultLabel="categories"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Name or description",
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
            <CardTitle className="text-base">Categories</CardTitle>
            <Badge variant="secondary">{categories.length}</Badge>
          </div>
          <CardDescription>Assign a category on each item in Items &amp; Services.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {categories.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <Tags className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No categories match these filters.{" "}
                  <Link href="/masters/categories" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No categories yet. Add your first category."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Category</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Description</th>
                    <th className="px-3 py-1.5 text-right font-medium">Items</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-medium">{c.name}</td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                        {c.description || "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{c._count.items}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={c.active ? "success" : "muted"}>
                          {c.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/masters/categories?edit=${c.id}`} scroll={false}>
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </Link>
                        </Button>
                      </td>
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
