// Browser helpers for passkey sign-in and passkey setup. Loaded only in client
// components. Uses the browser WebAuthn API; no external library.

export function passkeySupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext === true &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.credentials !== "undefined"
  );
}

function b64urlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToB64url(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function passkeyError(err: unknown, fallback: string): Error {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError" || err.name === "AbortError") {
      return new Error("Passkey request was cancelled or timed out.");
    }
    if (err.name === "InvalidStateError") {
      return new Error("This device already has a passkey for this account.");
    }
    if (err.name === "SecurityError") {
      return new Error("Passkey needs the same address (HTTPS or localhost) where it was set up.");
    }
  }
  if (err instanceof Error && err.message) return err;
  return new Error(fallback);
}

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "The server refused the request.");
  }
  return data;
}

const ALLOWED_TRANSPORTS = new Set(["usb", "nfc", "ble", "internal", "hybrid"]);

function cleanTransports(value: unknown): AuthenticatorTransport[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter(
    (t): t is AuthenticatorTransport => typeof t === "string" && ALLOWED_TRANSPORTS.has(t),
  );
}

/** Sign in with a passkey for the chosen username. Returns the redirect path on success. */
export async function signInWithPasskey(username: string, next: string): Promise<string> {
  if (!passkeySupported()) {
    throw new Error("Passkeys need HTTPS or localhost. Open the HTTPS address (see LAN_HTTPS.md).");
  }
  try {
    const options = await postJson("/api/auth/passkey/login/options", { username });
    const allow = Array.isArray(options.allowCredentials)
      ? (options.allowCredentials as Array<{ id: string; transports?: string[] }>)
      : [];
    const publicKey: PublicKeyCredentialRequestOptions = {
      challenge: b64urlToBytes(String(options.challenge ?? "")),
      rpId: String(options.rpId ?? ""),
      timeout: Number(options.timeout ?? 60000),
      userVerification: "preferred",
      allowCredentials: allow.map((c) => ({
        id: b64urlToBytes(c.id),
        type: "public-key" as const,
        transports: cleanTransports(c.transports),
      })),
    };
    const credential = await navigator.credentials.get({ publicKey });
    if (!credential || credential.type !== "public-key") {
      throw new Error("Passkey sign-in was cancelled.");
    }
    const pk = credential as PublicKeyCredential;
    const response = pk.response as AuthenticatorAssertionResponse;
    const result = await postJson("/api/auth/passkey/login/verify", {
      credentialId: bytesToB64url(pk.rawId),
      authenticatorData: bytesToB64url(response.authenticatorData),
      clientDataJSON: bytesToB64url(response.clientDataJSON),
      signature: bytesToB64url(response.signature),
      next,
    });
    return typeof result.next === "string" ? result.next : "/";
  } catch (err) {
    throw passkeyError(err, "Passkey sign-in failed.");
  }
}

/** Create a new passkey for the signed-in user. */
export async function registerPasskey(label: string): Promise<void> {
  if (!passkeySupported()) {
    throw new Error("Passkeys need HTTPS or localhost. Open the HTTPS address (see LAN_HTTPS.md).");
  }
  try {
    const options = await postJson("/api/auth/passkey/register/options", {});
    const rp = options.rp as { id: string; name: string };
    const user = options.user as { id: string; name: string; displayName: string };
    const exclude = Array.isArray(options.excludeCredentials)
      ? (options.excludeCredentials as Array<{ id: string; transports?: string[] }>)
      : [];
    const publicKey: PublicKeyCredentialCreationOptions = {
      challenge: b64urlToBytes(String(options.challenge ?? "")),
      rp: { id: rp.id, name: rp.name },
      user: {
        id: b64urlToBytes(user.id),
        name: user.name,
        displayName: user.displayName,
      },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
      timeout: Number(options.timeout ?? 60000),
      attestation: "none",
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred",
      },
      excludeCredentials: exclude.map((c) => ({
        id: b64urlToBytes(c.id),
        type: "public-key" as const,
        transports: cleanTransports(c.transports),
      })),
    };
    const credential = await navigator.credentials.create({ publicKey });
    if (!credential || credential.type !== "public-key") {
      throw new Error("Passkey setup was cancelled.");
    }
    const pk = credential as PublicKeyCredential;
    const response = pk.response as AuthenticatorAttestationResponse;
    const transports =
      typeof response.getTransports === "function"
        ? (response.getTransports() as string[]).join(",")
        : "";
    await postJson("/api/auth/passkey/register/verify", {
      attestationObject: bytesToB64url(response.attestationObject),
      clientDataJSON: bytesToB64url(response.clientDataJSON),
      transports,
      label: label.trim(),
    });
  } catch (err) {
    throw passkeyError(err, "Passkey setup failed.");
  }
}
