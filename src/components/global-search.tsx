"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Header search box. Enter opens the global search page. */
export function GlobalSearch() {
  const pathname = usePathname();
  return (
    <>
      <form method="get" action="/search" className="hidden items-center md:flex" role="search">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            key={pathname}
            name="q"
            defaultValue=""
            placeholder="Search all records..."
            aria-label="Global search"
            className="h-8 w-36 pl-8 text-xs lg:w-52"
            maxLength={100}
          />
        </div>
      </form>
      <Button asChild variant="ghost" size="icon" className="h-8 w-8 md:hidden">
        <Link href="/search" aria-label="Search all records" title="Search all records">
          <Search className="h-4 w-4" />
        </Link>
      </Button>
    </>
  );
}
