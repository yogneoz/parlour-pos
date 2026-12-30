// Helpers for simple server-side list pagination (?page=N).

export type PaginationQuery = Record<string, string | undefined>;

export function parsePage(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return 1;
  return Math.min(n, 1_000_000);
}

export function pageOffset(page: number, pageSize: number): number {
  return (Math.max(1, page) - 1) * pageSize;
}

export function pageCount(totalItems: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, totalItems) / pageSize));
}

/**
 * Resolve the requested page against the real item count.
 * redirectTo is the last page when the requested page is past the end, else null.
 */
export function resolvePagination(
  page: number,
  totalItems: number,
  pageSize: number,
): { current: number; totalPages: number; redirectTo: number | null } {
  const totalPages = pageCount(totalItems, pageSize);
  const requested = Number.isFinite(page) ? Math.max(1, Math.trunc(page)) : 1;
  const current = Math.min(requested, totalPages);
  return {
    current,
    totalPages,
    redirectTo: requested > totalPages ? totalPages : null,
  };
}

/** Build a page URL and keep the other query values. Page 1 omits the page value. */
export function paginationHref(
  basePath: string,
  searchParams: PaginationQuery,
  page: number,
  pageParam = "page",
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
