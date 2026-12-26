"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { SESSION_COOKIE } from "@/lib/auth/session";

export async function logoutAction(): Promise<void> {
  const user = await getCurrentUser();
  if (user) {
    await prisma.auditLog.create({
      data: { userId: user.id, action: "LOGOUT", entity: "User", entityId: user.id },
    });
  }
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect("/login");
}
