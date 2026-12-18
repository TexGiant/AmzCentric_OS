import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isPublicPath } from "@/lib/public-paths";
import { MFA_SETUP_PATH, MFA_VERIFY_PATH, mfaGate, mfaRequired } from "@/lib/mfa";


/**
 * Request headers for the app, with x-pathname set by us (any value the browser sent is
 * replaced). Layouts use it to check page permissions before streaming starts, so a
 * forbidden URL gets a real 404 status.
 */
function forwarded(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-pathname", request.nextUrl.pathname);
  return { headers };
}

/**
 * Refreshes the Supabase session cookie, sends signed-out visitors to /login, and holds
 * signed-in visitors at the two-step sign-in pages until they pass (src/lib/mfa.ts).
 */
export async function proxy(request: NextRequest) {
  const demo = process.env.DEMO_MODE === "true" || !process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (demo) return NextResponse.next({ request: forwarded(request) });

  let response = NextResponse.next({ request: forwarded(request) });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: forwarded(request) });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  if (!user && !isPublicPath(path)) {
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = path === "/" ? "" : `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }

  if (user && !isPublicPath(path)) {
    const { data: aal, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    // If the level can't be read, fail closed: treat the session as needing the second step.
    const gate = error
      ? "verify"
      : mfaGate({ path, currentLevel: aal.currentLevel, nextLevel: aal.nextLevel, required: mfaRequired(process.env) });
    if (gate) {
      if (path.startsWith("/api/")) return NextResponse.json({ error: "Two-step sign-in required" }, { status: 401 });
      const url = request.nextUrl.clone();
      url.pathname = gate === "verify" ? MFA_VERIFY_PATH : MFA_SETUP_PATH;
      url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
      const redirect = NextResponse.redirect(url);
      // Keep any refreshed session cookie.
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:png|jpg|svg|webp)$).*)"],
};
