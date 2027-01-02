"use server";

import { redirect } from "next/navigation";
import { prisma, ensureWal } from "@/lib/db";
import { verifyPassword, verifyPin } from "@/lib/auth/password";
import { setSessionCookieForUser } from "@/lib/auth/session-server";
import { getLoginBlock } from "@/lib/auth/throttle";
import { safeNextPath } from "@/lib/auth/safe-next";

export type LoginState = { error?: string };

async function setSessionAndAudit(
  user: {
    id: string;
    username: string;
    name: string;
    role: string;
    sessionVersion: number;
  },
  details: string,
) {
  await setSessionCookieForUser(user);
  await prisma.auditLog.create({
    data: { userId: user.id, action: "LOGIN", entity: "User", entityId: user.id, details },
  });
}

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const methodRaw = String(formData.get("method") ?? "pin");
  const method = methodRaw === "password" ? "password" : "pin";
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const next = safeNextPath(formData.get("next"));

  const secret = method === "password" ? String(formData.get("password") ?? "") : String(formData.get("pin") ?? "").trim();
  if (!username || !secret) {
    return { error: method === "password" ? "Enter your username and password." : "Enter your username and PIN." };
  }

  await ensureWal();
  const user = await prisma.user.findUnique({ where: { username } });

  // Block repeated wrong sign-ins for the same user before checking the secret again.
  if (user && user.active) {
    const block = await getLoginBlock(prisma, user.id);
    if (block.blocked) {
      const unit = block.minutesLeft === 1 ? "minute" : "minutes";
      return { error: `Too many wrong sign-in attempts. Try again in ${block.minutesLeft} ${unit}.` };
    }
  }

  // An account with no password cannot fail a password check. Tell the user how to set one
  // without counting the try as a failed sign-in.
  if (method === "password" && user && user.active && !user.passwordHash) {
    return {
      error:
        "No password is set for this account. Sign in with your PIN, then set a password in My Account.",
    };
  }

  let ok = false;
  if (user && user.active) {
    if (method === "password") {
      ok = user.passwordHash ? await verifyPassword(secret, user.passwordHash) : false;
    } else {
      ok = await verifyPin(secret, user.pinHash);
    }
  }

  if (!user || !user.active || !ok) {
    if (user) {
      await prisma.auditLog.create({
        data: {
          userId: user.id,
          action: "LOGIN_FAILED",
          entity: "User",
          entityId: user.id,
          details: method === "password" ? "Password" : "PIN",
        },
      });
    }
    if (method === "password") {
      return { error: "Wrong username or password." };
    }
    return { error: "Wrong username or PIN." };
  }

  await setSessionAndAudit(user, method === "password" ? "Password sign-in" : "PIN sign-in");
  redirect(next);
}
