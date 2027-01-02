import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  refreshSessionToken,
  sessionCookieOptions,
  verifySessionToken,
} from "@/lib/auth/session";
import { isHttpsRequest } from "@/lib/auth/secure-request";
import { isMaintenanceActive } from "@/lib/maintenance";

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function maintenanceResponse(pathname: string): NextResponse {
  const headers = { "Retry-After": "5", "Cache-Control": "no-store" };
  if (isApiPath(pathname)) {
    return NextResponse.json(
      { error: "Database restore is in progress. Try again in a moment." },
      { status: 503, headers },
    );
  }
  return new NextResponse(
    "<!doctype html><meta charset=\"utf-8\"><title>Restoring database</title>" +
      "<body style=\"font-family:system-ui;padding:2rem\"><h1>Restoring database</h1>" +
      "<p>Please wait a moment, then reload this page.</p></body>",
    { status: 503, headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } },
  );
}

// Optimistic route guard only. Server pages and actions still call requireUser()/requirePermission().
// Next.js 16: proxy.ts replaces the old middleware.ts.
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (isMaintenanceActive()) {
    return maintenanceResponse(pathname);
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await verifySessionToken(token);

  const isLogin = pathname === "/login";
  const isApi = isApiPath(pathname);

  if (!session && !isLogin && !isApi) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  if (!session) {
    // Do not redirect /login to / here: a disabled or deleted user can still hold a
    // signed token, and requireUser() sends them to /login. The login page itself
    // redirects an active signed-in user to /, so this avoids a redirect loop.
    return NextResponse.next();
  }

  // Slide the server-side idle window and refresh the cookie for this request.
  const now = Date.now();
  const refreshed = await refreshSessionToken(session, now);
  const remaining = Math.max(0, session.exp - Math.floor(now / 1000));
  const response = NextResponse.next();
  response.cookies.set(
    SESSION_COOKIE,
    refreshed,
    sessionCookieOptions(remaining, isHttpsRequest(request)),
  );
  return response;
}

export const config = {
  matcher: [
    // Everything except static PWA assets, Next internals and the offline fallback page.
    // API routes are included so maintenance blocks them too; each API route still
    // checks its own session and returns 401/403 instead of a login redirect.
    "/((?!_next/static|_next/image|icons/|manifest.json|sw.js|offline.html|favicon.ico).*)",
  ],
};
