import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { pageCount, pageOffset } from "@/lib/pagination";

export type PaginationQuery = Record<string, string | undefined>;

function hrefFor(
  basePath: string,
  searchParams: PaginationQuery,
  page: number,
  pageParam: string,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (key === pageParam || value === undefined || value === "") continue;
    params.set(key, value);
  }
  if (page > 1) params.set(pageParam, String(page));
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function pageItems(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => set.add(n));
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((n) => set.add(n));
  const sorted = [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push("ellipsis");
    out.push(sorted[i]);
  }
  return out;
}

/** Server-rendered page controls that keep the current query string. */
export function Pagination({
  page,
  totalItems,
  pageSize,
  basePath,
  searchParams = {},
  pageParam = "page",
  itemLabel = "items",
  className,
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  basePath: string;
  searchParams?: PaginationQuery;
  pageParam?: string;
  itemLabel?: string;
  className?: string;
}) {
  if (totalItems <= 0) return null;
  const totalPages = pageCount(totalItems, pageSize);
  const current = Math.min(Math.max(1, page), totalPages);
  const start = pageOffset(current, pageSize) + 1;
  const end = Math.min(totalItems, current * pageSize);
  const pages = pageItems(current, totalPages);
  const linkClass =
    "inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-md border bg-card px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent";

  return (
    <div
      className={cn(
        "flex flex-col gap-2 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <p className="text-xs text-muted-foreground">
        Showing {start}–{end} of {totalItems} {itemLabel} · Page {current} of {totalPages}
      </p>
      {totalPages > 1 && (
        <nav aria-label="Pagination" className="flex flex-wrap items-center gap-1">
          {current > 1 ? (
            <Link
              href={hrefFor(basePath, searchParams, current - 1, pageParam)}
              className={linkClass}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Link>
          ) : (
            <span className={cn(linkClass, "pointer-events-none opacity-40")}>
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </span>
          )}
          {pages.map((p, idx) =>
            p === "ellipsis" ? (
              <span key={`gap-${idx}`} className="px-1 text-xs text-muted-foreground">
                …
              </span>
            ) : (
              <Link
                key={p}
                href={hrefFor(basePath, searchParams, p, pageParam)}
                aria-current={p === current ? "page" : undefined}
                className={cn(
                  linkClass,
                  p === current && "border-primary bg-primary text-primary-foreground hover:bg-primary",
                )}
              >
                {p}
              </Link>
            ),
          )}
          {current < totalPages ? (
            <Link
              href={hrefFor(basePath, searchParams, current + 1, pageParam)}
              className={linkClass}
              aria-label="Next page"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <span className={cn(linkClass, "pointer-events-none opacity-40")}>
              Next <ChevronRight className="h-3.5 w-3.5" />
            </span>
          )}
        </nav>
      )}
    </div>
  );
}
