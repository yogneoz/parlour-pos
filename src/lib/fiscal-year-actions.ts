"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { FISCAL_YEAR_COOKIE } from "@/lib/fiscal-year";

/** Save the header fiscal year switcher and reopen the same page with clean filters. */
export async function setFiscalYearAction(fiscalYear: string, returnTo: string): Promise<void> {
  await requireUser();
  const name = (fiscalYear ?? "").trim();
  const exists = name
    ? await prisma.fiscalYear.findUnique({ where: { name }, select: { id: true } })
    : null;
  if (!exists) return;
  const store = await cookies();
  store.set(FISCAL_YEAR_COOKIE, name, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/", "layout");
  const target =
    returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/";
  redirect(target);
}
