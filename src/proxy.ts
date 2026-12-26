import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";

// Optimistic route guard only. Server pages and actions still call requireUser()/requireAdmin().
// Next.js 16: proxy.ts replaces the old middleware.ts.
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await verifySessionToken(token);

  const isLogin = pathname === "/login";

  if (!session && !isLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  // Do not redirect /login to / here: a disabled or deleted user can still hold a
  // signed token, and requireUser() sends them to /login. The login page itself
  // redirects an active signed-in user to /, so this avoids a redirect loop.
  return NextResponse.next();
}

export const config = {
  matcher: [
    // Everything except static PWA assets, Next internals, the offline fallback page and
    // API routes (route handlers check the session themselves and return 401/403).
    "/((?!_next/static|_next/image|icons/|manifest.json|sw.js|offline.html|favicon.ico|api/).*)",
  ],
};
