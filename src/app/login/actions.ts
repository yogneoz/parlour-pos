"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { verifyPin } from "@/lib/auth/password";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, createSessionToken } from "@/lib/auth/session";
import { getLoginBlock } from "@/lib/auth/throttle";

export type LoginState = { error?: string };

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const pin = String(formData.get("pin") ?? "").trim();
  const nextRaw = String(formData.get("next") ?? "/");
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";

  if (!username || !pin) {
    return { error: "Enter your username and PIN." };
  }

  const user = await prisma.user.findUnique({ where: { username } });

  // Block repeated wrong PINs for the same user before checking the PIN again.
  if (user && user.active) {
    const block = await getLoginBlock(prisma, user.id);
    if (block.blocked) {
      const unit = block.minutesLeft === 1 ? "minute" : "minutes";
      return { error: `Too many wrong PINs. Try again in ${block.minutesLeft} ${unit}.` };
    }
  }

  const pinOk = user ? await verifyPin(pin, user.pinHash) : false;

  if (!user || !user.active || !pinOk) {
    if (user) {
      await prisma.auditLog.create({
        data: { userId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id },
      });
    }
    return { error: "Wrong username or PIN." };
  }

  const token = await createSessionToken(user);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: false, // LAN HTTP only. No internet exposure.
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });

  await prisma.auditLog.create({
    data: { userId: user.id, action: "LOGIN", entity: "User", entityId: user.id },
  });

  redirect(next);
}
