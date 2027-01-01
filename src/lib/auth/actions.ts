"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { isHttpsHeaders } from "@/lib/auth/secure-request";

export async function logoutAction(): Promise<void> {
  const user = await getCurrentUser();
  if (user) {
    await prisma.auditLog.create({
      data: { userId: user.id, action: "LOGOUT", entity: "User", entityId: user.id },
    });
  }
  const store = await cookies();
  store.set(SESSION_COOKIE, "", sessionCookieOptions(0, isHttpsHeaders(await headers())));
  redirect("/login");
}
