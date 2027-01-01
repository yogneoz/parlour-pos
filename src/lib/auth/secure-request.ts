// Detect HTTPS behind the local HTTPS proxy so auth cookies can set Secure on HTTPS
// and stay usable on plain HTTP localhost / LAN addresses.

export function isHttpsHeaders(headers: Headers): boolean {
  const proto = headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0]?.trim().toLowerCase() === "https";
  return false;
}

export function isHttpsRequest(request: {
  headers: Headers;
  nextUrl?: { protocol?: string };
}): boolean {
  if (isHttpsHeaders(request.headers)) return true;
  return request.nextUrl?.protocol === "https:" || false;
}
