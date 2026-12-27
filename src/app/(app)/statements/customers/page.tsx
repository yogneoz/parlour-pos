import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/current-user";
import { PartyStatementView } from "@/components/statements/party-statement-view";

export const metadata: Metadata = { title: "Customer Statement" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function CustomerStatementPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireUser();
  return <PartyStatementView kind="CUSTOMER" searchParams={searchParams} />;
}
