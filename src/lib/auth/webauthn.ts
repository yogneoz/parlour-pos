// Local WebAuthn (passkey) verification with node:crypto only. No external library,
// no network at runtime. Supports ES256 (P-256) passkeys with "none" attestation,
// which is what platform passkeys (Windows Hello, Android, iOS, password managers)
// create when attestation is set to "none". Challenge cookies are HMAC-signed with
// AUTH_SECRET and expire after 5 minutes.

import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import { isIP } from "node:net";

export const PASSKEY_COOKIE = "parlour_passkey";
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** Cookie options for the passkey challenge cookie. Defaults to the challenge lifetime; 0 clears it. */
export function passkeyCookieOptions(
  maxAgeSeconds: number = PASSKEY_CHALLENGE_TTL_MS / 1000,
  secure: boolean = false,
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure, // HTTPS behind the local proxy, plain HTTP on localhost / LAN.
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

// ---------------------------------------------------------------------------
// Base64url helpers
// ---------------------------------------------------------------------------

export function toB64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromB64url(text: string): Buffer {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]+$/.test(text)) {
    throw new Error("Passkey data is not valid.");
  }
  return Buffer.from(text, "base64url");
}

// ---------------------------------------------------------------------------
// Minimal CBOR decoder (needed for attestationObject and the COSE public key)
// ---------------------------------------------------------------------------

function cborItem(bytes: Uint8Array, start: number, depth: number): { value: unknown; next: number } {
  if (depth > 24) throw new Error("CBOR data is nested too deep.");
  let offset = start;
  const need = (n: number) => {
    if (offset + n > bytes.length) throw new Error("CBOR data is cut short.");
  };
  need(1);
  const initial = bytes[offset++];
  const major = initial >> 5;
  const ai = initial & 0x1f;

  const readUint = (): number => {
    if (ai < 24) return ai;
    if (ai === 24) {
      need(1);
      return bytes[offset++];
    }
    if (ai === 25) {
      need(2);
      const v = (bytes[offset] << 8) | bytes[offset + 1];
      offset += 2;
      return v;
    }
    if (ai === 26) {
      need(4);
      const v = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
      offset += 4;
      return v;
    }
    throw new Error("CBOR length is not valid.");
  };

  if (major === 0) return { value: readUint(), next: offset };
  if (major === 1) return { value: -1 - readUint(), next: offset };
  if (major === 2) {
    const len = readUint();
    need(len);
    const value = bytes.slice(offset, offset + len);
    offset += len;
    return { value, next: offset };
  }
  if (major === 3) {
    const len = readUint();
    need(len);
    const value = new TextDecoder().decode(bytes.slice(offset, offset + len));
    offset += len;
    return { value, next: offset };
  }
  if (major === 4) {
    const len = readUint();
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const item = cborItem(bytes, offset, depth + 1);
      arr.push(item.value);
      offset = item.next;
    }
    return { value: arr, next: offset };
  }
  if (major === 5) {
    const len = readUint();
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < len; i++) {
      const k = cborItem(bytes, offset, depth + 1);
      offset = k.next;
      const v = cborItem(bytes, offset, depth + 1);
      offset = v.next;
      map.set(k.value, v.value);
    }
    return { value: map, next: offset };
  }
  // major 7: simple values only. Tags (major 6) and floats are not supported.
  if (major === 7) {
    if (ai === 20) return { value: false, next: offset };
    if (ai === 21) return { value: true, next: offset };
    if (ai === 22) return { value: null, next: offset };
    if (ai === 23) return { value: undefined, next: offset };
  }
  throw new Error("CBOR value is not supported.");
}

/** Decode exactly one CBOR item; extra trailing bytes are rejected. */
export function decodeCbor(bytes: Uint8Array): unknown {
  const item = cborItem(bytes, 0, 0);
  if (item.next !== bytes.length) throw new Error("CBOR data has extra bytes.");
  return item.value;
}

// ---------------------------------------------------------------------------
// Authenticator data and keys
// ---------------------------------------------------------------------------

type ParsedAuthData = {
  rpIdHash: Buffer;
  flags: number;
  signCount: number;
  credentialId: Buffer | null;
  credentialPublicKey: Buffer | null;
};

function parseAuthData(authData: Buffer): ParsedAuthData {
  if (authData.length < 37) throw new Error("Authenticator data is too short.");
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const signCount = authData.readUInt32BE(33);
  let offset = 37;
  let credentialId: Buffer | null = null;
  let credentialPublicKey: Buffer | null = null;

  if ((flags & 0x40) !== 0) {
    // Attested credential data follows.
    if (authData.length < offset + 18) throw new Error("Credential data is cut short.");
    offset += 16; // AAGUID
    const credLen = authData.readUInt16BE(offset);
    offset += 2;
    if (credLen < 1 || credLen > 1024 || authData.length < offset + credLen) {
      throw new Error("Credential id is not valid.");
    }
    credentialId = authData.subarray(offset, offset + credLen);
    offset += credLen;
    if (offset >= authData.length) throw new Error("Public key is missing.");
    const key = cborItem(authData, offset, 0);
    credentialPublicKey = authData.subarray(offset, key.next);
  }
  return { rpIdHash, flags, signCount, credentialId, credentialPublicKey };
}

const P256_SPKI_PREFIX = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

/** Convert a COSE EC2 key (ES256, P-256) into a Node public key object. */
export function coseToPublicKey(coseBytes: Uint8Array): KeyObject {
  const map = decodeCbor(coseBytes);
  if (!(map instanceof Map)) throw new Error("Passkey public key is not valid.");
  const kty = map.get(1);
  const alg = map.get(3);
  const crv = map.get(-1);
  const x = map.get(-2);
  const y = map.get(-3);
  if (kty !== 2 || alg !== -7 || crv !== 1) {
    throw new Error("Only ES256 (P-256) passkeys are supported on this device.");
  }
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
    throw new Error("Passkey public key is not valid.");
  }
  const spki = Buffer.concat([P256_SPKI_PREFIX, Buffer.from([0x04]), Buffer.from(x), Buffer.from(y)]);
  return createPublicKey({ key: spki, format: "der", type: "spki" });
}

function sha256(data: string | Uint8Array): Buffer {
  return createHash("sha256").update(data).digest();
}

type ClientData = { type?: unknown; challenge?: unknown; origin?: unknown };

function parseClientData(clientDataJSON: string): ClientData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromB64url(clientDataJSON).toString("utf8"));
  } catch {
    throw new Error("Passkey response is not valid.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Passkey response is not valid.");
  return parsed as ClientData;
}

// ---------------------------------------------------------------------------
// Registration (attestation) verification
// ---------------------------------------------------------------------------

export type RegistrationInput = {
  attestationObject: string;
  clientDataJSON: string;
  transports?: string | null;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
};

export type RegistrationResult = {
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string;
};

const ALLOWED_TRANSPORTS = new Set(["usb", "nfc", "ble", "internal", "hybrid"]);

export function verifyRegistration(input: RegistrationInput): RegistrationResult {
  const client = parseClientData(input.clientDataJSON);
  if (client.type !== "webauthn.create") throw new Error("Passkey setup failed: wrong response type.");
  if (client.challenge !== input.expectedChallenge) {
    throw new Error("Passkey setup failed: the challenge does not match. Close the form and try again.");
  }
  if (client.origin !== input.expectedOrigin) {
    throw new Error("Passkey setup failed: the site address does not match.");
  }

  const attestation = decodeCbor(fromB64url(input.attestationObject));
  if (!(attestation instanceof Map)) throw new Error("Passkey setup failed: bad attestation.");
  const authDataRaw = attestation.get("authData");
  if (!(authDataRaw instanceof Uint8Array)) {
    throw new Error("Passkey setup failed: authenticator data is missing.");
  }
  const authData = Buffer.from(authDataRaw);
  const parsed = parseAuthData(authData);
  if (!parsed.rpIdHash.equals(sha256(input.expectedRpId))) {
    throw new Error("Passkey setup failed: this passkey is for another address.");
  }
  if ((parsed.flags & 0x01) === 0) {
    throw new Error("Passkey setup failed: the device did not confirm the user.");
  }
  if (!parsed.credentialId || !parsed.credentialPublicKey) {
    throw new Error("Passkey setup failed: the credential is missing.");
  }
  coseToPublicKey(parsed.credentialPublicKey);

  const transports = (input.transports ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => ALLOWED_TRANSPORTS.has(t))
    .join(",");

  return {
    credentialId: toB64url(parsed.credentialId),
    publicKey: toB64url(parsed.credentialPublicKey),
    counter: parsed.signCount,
    transports,
  };
}

// ---------------------------------------------------------------------------
// Sign-in (assertion) verification
// ---------------------------------------------------------------------------

export type AssertionInput = {
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
  publicKey: string;
  storedCounter: number;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
};

export function verifyAssertion(input: AssertionInput): { counter: number } {
  const client = parseClientData(input.clientDataJSON);
  if (client.type !== "webauthn.get") throw new Error("Passkey sign-in failed: wrong response type.");
  if (client.challenge !== input.expectedChallenge) {
    throw new Error("Passkey sign-in failed: the challenge does not match. Try again.");
  }
  if (client.origin !== input.expectedOrigin) {
    throw new Error("Passkey sign-in failed: the site address does not match.");
  }

  const authData = fromB64url(input.authenticatorData);
  const parsed = parseAuthData(authData);
  if (!parsed.rpIdHash.equals(sha256(input.expectedRpId))) {
    throw new Error("Passkey sign-in failed: this passkey is for another address.");
  }
  if ((parsed.flags & 0x01) === 0) {
    throw new Error("Passkey sign-in failed: the device did not confirm the user.");
  }

  let key: KeyObject;
  try {
    key = coseToPublicKey(fromB64url(input.publicKey));
  } catch {
    throw new Error("The stored passkey key is not valid.");
  }

  const clientHash = sha256(fromB64url(input.clientDataJSON));
  const signed = Buffer.concat([authData, clientHash]);
  const signature = fromB64url(input.signature);
  let ok = false;
  try {
    // WebAuthn ES256 signatures are always ASN.1 DER encoded.
    ok = cryptoVerify("sha256", signed, { key, dsaEncoding: "der" }, signature);
  } catch {
    ok = false;
  }
  if (!ok) throw new Error("Passkey sign-in failed: the signature is not valid.");

  if (parsed.signCount > 0 && input.storedCounter > 0 && parsed.signCount <= input.storedCounter) {
    throw new Error(
      "Passkey sign-in failed: the sign counter did not increase. The passkey may be a copy.",
    );
  }
  return { counter: Math.max(parsed.signCount, input.storedCounter) };
}

// ---------------------------------------------------------------------------
// Challenge cookie (HMAC signed, short lived)
// ---------------------------------------------------------------------------

type ChallengePayload = {
  kind: "reg" | "auth";
  challenge: string;
  userId: string;
  exp: number;
};

function challengeSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("AUTH_SECRET is missing or too short. Set it in .env.");
  }
  return secret;
}

export function newChallenge(): string {
  return toB64url(randomBytes(32));
}

export function sealChallenge(payload: ChallengePayload): string {
  const body = toB64url(Buffer.from(JSON.stringify(payload), "utf8"));
  const sig = createHmac("sha256", challengeSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function openChallenge(
  value: string | undefined | null,
  now: number = Date.now(),
): ChallengePayload | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  try {
    const expected = createHmac("sha256", challengeSecret()).update(body).digest();
    const actual = Buffer.from(sig, "base64url");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ChallengePayload;
    if (!payload || (payload.kind !== "reg" && payload.kind !== "auth")) return null;
    if (typeof payload.challenge !== "string" || typeof payload.userId !== "string") return null;
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Shown when the app is opened by an IP address, which browsers do not accept for passkeys. */
export const PASSKEY_IP_ERROR =
  "Passkeys need a site name, not an IP address. Open the app with its HTTPS network name (for example https://parlour.local:3443) or localhost on this PC.";

/** True when a hostname can be a WebAuthn RP ID: a domain name or localhost, not an IP address. */
export function isPasskeyRpId(rpId: string): boolean {
  const host = rpId.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || /\s/.test(host) || host.includes("/")) return false;
  return isIP(host) === 0;
}

/** RP id and origin from the incoming request (works on localhost and LAN HTTPS with a site name). */
export function passkeyContext(request: Request): { rpId: string; origin: string } {
  const url = new URL(request.url);
  const host = (
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    url.host
  )
    .split(",")[0]
    .trim()
    .toLowerCase();
  const proto = (
    request.headers.get("x-forwarded-proto") ??
    url.protocol.replace(":", "")
  )
    .split(",")[0]
    .trim()
    .toLowerCase();
  const hostname = host.replace(/:\d+$/, "");
  return { rpId: hostname, origin: `${proto}://${host}` };
}
