// Focused checks for pagination edge cases: pages past the last page redirect
// to the last page, and the redirect URL keeps other query values.

import {
  pageCount,
  pageOffset,
  paginationHref,
  parsePage,
  resolvePagination,
} from "../src/lib/pagination";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("Pagination helpers");
check("parsePage rejects zero and bad text", parsePage("0") === 1 && parsePage("abc") === 1);
check("parsePage keeps a valid page", parsePage("3") === 3);
check("pageCount uses at least one page", pageCount(0, 20) === 1 && pageCount(20, 20) === 1);
check("pageCount rounds up partial pages", pageCount(21, 20) === 2);
check("pageOffset is zero for the first page", pageOffset(1, 20) === 0);
check("pageOffset steps by page size", pageOffset(3, 20) === 40);

console.log("Out-of-range pages");
const pastLast = resolvePagination(4, 40, 20);
check(
  "page past the last page redirects to the last page",
  pastLast.current === 2 && pastLast.totalPages === 2 && pastLast.redirectTo === 2,
  JSON.stringify(pastLast),
);
const farPast = resolvePagination(999, 1, 20);
check(
  "far page on a one-page list redirects to page 1",
  farPast.current === 1 && farPast.redirectTo === 1,
  JSON.stringify(farPast),
);
const emptyPast = resolvePagination(50, 0, 20);
check(
  "page past an empty list redirects to page 1",
  emptyPast.current === 1 && emptyPast.redirectTo === 1,
  JSON.stringify(emptyPast),
);
const valid = resolvePagination(2, 40, 20);
check(
  "valid last page does not redirect",
  valid.current === 2 && valid.redirectTo === null,
  JSON.stringify(valid),
);
const first = resolvePagination(1, 0, 20);
check("empty list page 1 does not redirect", first.redirectTo === null);

console.log("Page URLs");
check(
  "page 1 drops the page value",
  paginationHref("/sales", { page: "99", q: "INV" }, 1) === "/sales?q=INV",
);
check(
  "redirect target keeps the search and sets the last page",
  paginationHref("/reversals", { q: "INV", page: "99" }, 2) === "/reversals?q=INV&page=2",
);
check(
  "a custom page parameter keeps the other list page",
  paginationHref("/returns", { spage: "2", ppage: "9" }, 3, "ppage") ===
    "/returns?spage=2&ppage=3",
);

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
