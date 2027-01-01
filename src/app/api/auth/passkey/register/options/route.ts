import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isHttpsRequest } from "@/lib/auth/secure-request";
import { prisma } from "@/lib/db";
import {
  PASSKEY_CHALLENGE_TTL_MS,
  PASSKEY_COOKIE,
  PASSKEY_IP_ERROR,
  isPasskeyRpId,
  newChallenge,
  passkeyContext,
  passkeyCookieOptions,
  sealChallenge,
  toB64url,
} from "@/lib/auth/webauthn";

// Step 1 of passkey setup for the signed-in user: return creation options.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const { rpId } = passkeyContext(request);
  if (!isPasskeyRpId(rpId)) {
    return NextResponse.json({ error: PASSKEY_IP_ERROR }, { status: 400 });
  }

  const passkeys = await prisma.passkeyCredential.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "asc" },
    select: { credentialId: true, transports: true },
  });
  if (passkeys.length >= 10) {
    return NextResponse.json(
      { error: "This account already has 10 passkeys. Remove one first." },
      { status: 400 },
    );
  }

  const company = await prisma.companyProfile.findUnique({
    where: { id: 1 },
    select: { name: true },
  });
  const challenge = newChallenge();
  const res = NextResponse.json({
    challenge,
    rp: { id: rpId, name: company?.name || "Parlour POS" },
    user: {
      id: toB64url(Buffer.from(user.id, "utf8")),
      name: user.username,
      displayName: user.name,
    },
    pubKeyCredParams: [{ alg: -7, type: "public-key" }],
    timeout: 60_000,
    attestation: "none",
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
    excludeCredentials: passkeys.map((p) => ({
      id: p.credentialId,
      type: "public-key",
      transports: p.transports ? p.transports.split(",").filter(Boolean) : undefined,
    })),
  });
  res.cookies.set(
    PASSKEY_COOKIE,
    sealChallenge({
      kind: "reg",
      challenge,
      userId: user.id,
      exp: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
    }),
    passkeyCookieOptions(undefined, isHttpsRequest(request)),
  );
  return res;
}
