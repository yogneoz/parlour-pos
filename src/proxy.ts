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

  if (session && isLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Everything except static PWA assets, Next internals, the offline fallback page and
    // API routes (route handlers check the session themselves and return 401/403).
    "/((?!_next/static|_next/image|icons/|manifest.json|sw.js|offline.html|favicon.ico|api/).*)",
  ],
};
