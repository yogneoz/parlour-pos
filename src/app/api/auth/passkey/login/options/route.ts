import { NextResponse } from "next/server";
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
} from "@/lib/auth/webauthn";

// Step 1 of passkey sign-in: return a challenge and the user's registered credentials.
export async function POST(request: Request) {
  let body: { username?: unknown } = {};
  try {
    body = (await request.json()) as { username?: unknown };
  } catch {
    return NextResponse.json({ error: "Choose your user first." }, { status: 400 });
  }
  const username = String(body.username ?? "").trim().toLowerCase();
  if (!username) return NextResponse.json({ error: "Choose your user first." }, { status: 400 });

  const { rpId } = passkeyContext(request);
  if (!isPasskeyRpId(rpId)) {
    return NextResponse.json({ error: PASSKEY_IP_ERROR }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { username },
    select: {
      id: true,
      active: true,
      passkeys: { select: { credentialId: true, transports: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!user || !user.active) {
    return NextResponse.json(
      { error: "Passkey sign-in is not available for this user." },
      { status: 400 },
    );
  }
  if (user.passkeys.length === 0) {
    return NextResponse.json(
      {
        error:
          "No passkey is set for this account. Sign in with PIN or password, then add a passkey in My Account.",
      },
      { status: 400 },
    );
  }

  const challenge = newChallenge();
  const res = NextResponse.json({
    challenge,
    rpId,
    timeout: 60_000,
    userVerification: "preferred",
    allowCredentials: user.passkeys.map((p) => ({
      id: p.credentialId,
      type: "public-key",
      transports: p.transports ? p.transports.split(",").filter(Boolean) : undefined,
    })),
  });
  res.cookies.set(
    PASSKEY_COOKIE,
    sealChallenge({
      kind: "auth",
      challenge,
      userId: user.id,
      exp: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
    }),
    passkeyCookieOptions(),
  );
  return res;
}
