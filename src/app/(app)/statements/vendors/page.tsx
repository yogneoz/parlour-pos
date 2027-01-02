import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/current-user";
import { PartyStatementView } from "@/components/statements/party-statement-view";

export const metadata: Metadata = { title: "Vendor Statement" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function VendorStatementPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission("purchases.vendor_statements");
  return <PartyStatementView kind="VENDOR" searchParams={searchParams} />;
}
