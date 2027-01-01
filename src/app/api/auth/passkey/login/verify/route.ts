import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createSessionToken,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { isHttpsRequest } from "@/lib/auth/secure-request";
import { getLoginBlock } from "@/lib/auth/throttle";
import {
  PASSKEY_COOKIE,
  PASSKEY_IP_ERROR,
  isPasskeyRpId,
  openChallenge,
  passkeyContext,
  passkeyCookieOptions,
  verifyAssertion,
} from "@/lib/auth/webauthn";

function safeNext(raw: unknown): string {
  const value = typeof raw === "string" ? raw : "/";
  return value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

// Step 2 of passkey sign-in: verify the signed challenge, then set the session cookie.
export async function POST(request: Request) {
  const secure = isHttpsRequest(request);
  const fail = (error: string, status = 400) => {
    const res = NextResponse.json({ error }, { status });
    res.cookies.set(PASSKEY_COOKIE, "", passkeyCookieOptions(0, secure));
    return res;
  };

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail("Passkey response is missing.");
  }

  const cookieStore = await cookies();
  const pending = openChallenge(cookieStore.get(PASSKEY_COOKIE)?.value);
  if (!pending || pending.kind !== "auth") {
    return fail("Passkey sign-in expired. Try again.");
  }

  const user = await prisma.user.findUnique({
    where: { id: pending.userId },
    select: {
      id: true,
      username: true,
      name: true,
      role: true,
      active: true,
      sessionVersion: true,
    },
  });
  if (!user || !user.active) return fail("This user is disabled.", 403);

  const block = await getLoginBlock(prisma, user.id);
  if (block.blocked) {
    const unit = block.minutesLeft === 1 ? "minute" : "minutes";
    return fail(`Too many wrong sign-in attempts. Try again in ${block.minutesLeft} ${unit}.`, 429);
  }

  const credentialId = String(body.credentialId ?? "");
  const credential = credentialId
    ? await prisma.passkeyCredential.findUnique({ where: { credentialId } })
    : null;
  if (!credential || credential.userId !== user.id) {
    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: "LOGIN_FAILED",
        entity: "User",
        entityId: user.id,
        details: "Passkey: unknown credential",
      },
    });
    return fail("This passkey is not registered for this user.");
  }

  try {
    const { rpId, origin } = passkeyContext(request);
    if (!isPasskeyRpId(rpId)) throw new Error(PASSKEY_IP_ERROR);
    if (credential.rpId && credential.rpId !== rpId) {
      throw new Error(
        `This passkey was set up for ${credential.rpId}. Open the app at that address to use it.`,
      );
    }
    const result = verifyAssertion({
      authenticatorData: String(body.authenticatorData ?? ""),
      clientDataJSON: String(body.clientDataJSON ?? ""),
      signature: String(body.signature ?? ""),
      publicKey: credential.publicKey,
      storedCounter: credential.counter,
      expectedChallenge: pending.challenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
    });

    await prisma.$transaction([
      prisma.passkeyCredential.update({
        where: { id: credential.id },
        data: { counter: result.counter, lastUsedAt: new Date() },
      }),
      prisma.auditLog.create({
        data: {
          userId: user.id,
          action: "LOGIN",
          entity: "User",
          entityId: user.id,
          details: "Passkey sign-in",
        },
      }),
    ]);

    const token = await createSessionToken(user);
    const res = NextResponse.json({ ok: true, next: safeNext(body.next) });
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(SESSION_TTL_SECONDS, secure));
    res.cookies.set(PASSKEY_COOKIE, "", passkeyCookieOptions(0, secure));
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Passkey sign-in failed.";
    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: "LOGIN_FAILED",
        entity: "User",
        entityId: user.id,
        details: `Passkey: ${message}`.slice(0, 200),
      },
    });
    return fail(message, 401);
  }
}
