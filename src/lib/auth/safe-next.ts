// Same-site path for post-login redirects. Reject external URLs, protocol-relative
// paths, backslash paths and control characters so a crafted ?next= cannot redirect away.
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw.includes("\\")) return "/";
  if (/[\u0000-\u001F\u007F]/.test(raw)) return "/";
  return raw;
}
