// Server-side session cookie helpers for server actions and route handlers.

import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/db";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createSessionToken,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { isHttpsHeaders } from "@/lib/auth/secure-request";

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: string;
  sessionVersion?: number;
};

/** Set the signed session cookie for the active request protocol. */
export async function setSessionCookieForUser(user: SessionUser): Promise<void> {
  const secure = isHttpsHeaders(await headers());
  const token = await createSessionToken(user);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, sessionCookieOptions(SESSION_TTL_SECONDS, secure));
}

/**
 * Issue a fresh session cookie after the signed-in user changes their own PIN or
 * password. The change increments sessionVersion, so the old cookie would fail.
 */
export async function refreshOwnSessionCookie(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, name: true, role: true, active: true, sessionVersion: true },
  });
  if (!user || !user.active) return;
  await setSessionCookieForUser(user);
}
