import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isHttpsRequest } from "@/lib/auth/secure-request";
import { prisma } from "@/lib/db";
import {
  PASSKEY_COOKIE,
  PASSKEY_IP_ERROR,
  isPasskeyRpId,
  openChallenge,
  passkeyContext,
  passkeyCookieOptions,
  verifyRegistration,
} from "@/lib/auth/webauthn";

// Step 2 of passkey setup: verify the new credential and save its public key.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const secure = isHttpsRequest(request);
  const fail = (error: string, status = 400) => {
    const res = NextResponse.json({ error }, { status });
    res.cookies.set(PASSKEY_COOKIE, "", passkeyCookieOptions(0, secure));
    return res;
  };

  const cookieStore = await cookies();
  const pending = openChallenge(cookieStore.get(PASSKEY_COOKIE)?.value);
  if (!pending || pending.kind !== "reg" || pending.userId !== user.id) {
    return fail("Passkey setup expired. Close the form and try again.");
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail("Passkey response is missing.");
  }

  try {
    const { rpId, origin } = passkeyContext(request);
    if (!isPasskeyRpId(rpId)) throw new Error(PASSKEY_IP_ERROR);
    const result = verifyRegistration({
      attestationObject: String(body.attestationObject ?? ""),
      clientDataJSON: String(body.clientDataJSON ?? ""),
      transports: typeof body.transports === "string" ? body.transports : "",
      expectedChallenge: pending.challenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
    });

    const existing = await prisma.passkeyCredential.findUnique({
      where: { credentialId: result.credentialId },
      select: { id: true },
    });
    if (existing) throw new Error("This passkey is already registered.");

    const label = String(body.label ?? "").trim().slice(0, 40) || "Passkey";
    const created = await prisma.passkeyCredential.create({
      data: {
        userId: user.id,
        credentialId: result.credentialId,
        publicKey: result.publicKey,
        counter: result.counter,
        rpId,
        label,
        transports: result.transports,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: "PASSKEY_ADD",
        entity: "PasskeyCredential",
        entityId: created.id,
        details: `${user.username} added passkey "${label}"`,
      },
    });

    const res = NextResponse.json({ ok: true, label });
    res.cookies.set(PASSKEY_COOKIE, "", passkeyCookieOptions(0, secure));
    return res;
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Passkey setup failed.");
  }
}
