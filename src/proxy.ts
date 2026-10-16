import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { publicEnv } from "@/lib/env";
import { allowedWhileMustChangePassword, CHANGE_PASSWORD_PATH, isLoggedOutOnlyPath, isPublicPath, isSelfAuthPath } from "@/lib/routes";

// Runs before every page. It refreshes the Supabase session cookie and sends
// anyone who isn't logged in to /login.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  let noCacheHeaders: Record<string, string> = {};
  const { supabaseUrl, supabasePublishableKey } = publicEnv();

  const supabase = createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        // Stops a CDN from caching a response that carries someone's session.
        noCacheHeaders = headers ?? {};
        for (const [key, value] of Object.entries(noCacheHeaders)) {
          response.headers.set(key, value);
        }
      },
    },
  });

  // Don't put code between createServerClient and getClaims: getClaims is what
  // refreshes an expired session.
  const { data } = await supabase.auth.getClaims();
  const loggedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!loggedIn && !isPublicPath(pathname) && !isSelfAuthPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/") url.searchParams.set("next", `${pathname}${search}`);
    return redirectKeepingCookies(url, response, noCacheHeaders);
  }

  const mustChange = Boolean((data?.claims?.user_metadata as { must_change_password?: boolean } | undefined)?.must_change_password);
  if (loggedIn && mustChange && !allowedWhileMustChangePassword(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = CHANGE_PASSWORD_PATH;
    url.search = "";
    return redirectKeepingCookies(url, response, noCacheHeaders);
  }

  if (loggedIn && isLoggedOutOnlyPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return redirectKeepingCookies(url, response, noCacheHeaders);
  }

  return response;
}

// A redirect must carry any refreshed session cookies (and the headers that
// stop them being cached), or the browser and server fall out of sync and the
// user gets logged out.
function redirectKeepingCookies(url: URL, from: NextResponse, headers: Record<string, string>) {
  const redirect = NextResponse.redirect(url);
  for (const cookie of from.cookies.getAll()) redirect.cookies.set(cookie);
  for (const [key, value] of Object.entries(headers)) redirect.headers.set(key, value);
  return redirect;
}

export const config = {
  matcher: [
    // Everything except Next.js internals and static files.
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
