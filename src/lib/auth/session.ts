// Session tokens: base64url(payload).base64url(HMAC-SHA256) using Web Crypto.
// No Node-only APIs, so this file works in proxy.ts and in server code.

export const SESSION_COOKIE = "parlour_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
export const SESSION_IDLE_SECONDS = 15 * 60; // 15 minutes without activity

import { normalizeUserRole, type UserRole } from "@/lib/permissions";

export type { UserRole };

export type SessionPayload = {
  sub: string; // user id
  username: string;
  name: string;
  role: UserRole;
  sv?: number; // user.sessionVersion at sign-in
  iat: number;
  exp: number;
  seen?: number; // last activity time in seconds
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function getSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("AUTH_SECRET is missing or too short. Set it in .env (see .env.example).");
  }
  return secret;
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(getSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function sign(data: string): Promise<Uint8Array> {
  const key = await hmacKey();
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return new Uint8Array(sig);
}

async function encodePayload(payload: SessionPayload): Promise<string> {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = toBase64Url(await sign(body));
  return `${body}.${sig}`;
}

export async function createSessionToken(
  user: { id: string; username: string; name: string; role: string; sessionVersion?: number },
  now: number = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  const payload: SessionPayload = {
    sub: user.id,
    username: user.username,
    name: user.name,
    role: normalizeUserRole(user.role),
    sv: user.sessionVersion ?? 0,
    iat,
    exp: iat + SESSION_TTL_SECONDS,
    seen: iat,
  };
  return encodePayload(payload);
}

/** New token with the same absolute expiry and sign-in version, refreshing the idle time. */
export async function refreshSessionToken(
  payload: SessionPayload,
  now: number = Date.now(),
): Promise<string> {
  const seen = Math.floor(now / 1000);
  return encodePayload({
    sub: payload.sub,
    username: payload.username,
    name: payload.name,
    role: payload.role,
    sv: payload.sv ?? 0,
    iat: payload.iat,
    exp: payload.exp,
    seen,
  });
}

export async function verifySessionToken(
  token: string | undefined | null,
  now: number = Date.now(),
): Promise<SessionPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sigPart] = parts;
  try {
    const key = await hmacKey();
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(sigPart) as unknown as BufferSource,
      encoder.encode(body),
    );
    if (!ok) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as SessionPayload;
    if (!payload?.sub || !payload?.exp || !payload?.iat) return null;
    if (payload.exp * 1000 <= now) return null;
    // Older tokens without `seen` treat the sign-in time as the last activity.
    const seen = typeof payload.seen === "number" ? payload.seen : payload.iat;
    if (now - seen * 1000 > SESSION_IDLE_SECONDS * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sessionCookieOptions(maxAgeSeconds: number, secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
