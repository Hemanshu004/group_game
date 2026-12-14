import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before every page:
 *  1. keeps the Supabase login cookie fresh
 *  2. not logged in            -> /login
 *  3. logged in, no player row -> /login?error=not_allowed
 *  4. not linked to a character -> /unlinked ("Ask Hemanshu to link your account")
 *
 * Speed (players are in India, the database in Tokyo): the login is checked with getClaims,
 * which verifies the signed token right here (ES256 keys, cached) instead of asking Supabase
 * every time, and "this player is linked" is remembered for 10 minutes in a cookie. So most
 * page loads make NO database call (before: two calls one after the other on every page).
 * This is only a gate for screens: the data itself is protected by RLS in the database.
 * A `Server-Timing` header shows how long the check took (browser dev tools → Network).
 */
const LINK_COOKIE = "gc_link";
const LINK_SECONDS = 600;

export async function proxy(request: NextRequest) {
  const t0 = performance.now();
  const timing: string[] = [];
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet, headers) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of toSet) {
            response.cookies.set(name, value, options);
          }
          for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
        },
      },
    },
  );

  const redirect = (path: string) => {
    const res = NextResponse.redirect(new URL(path, request.url));
    for (const c of response.cookies.getAll()) res.cookies.set(c);
    return res;
  };

  const path = request.nextUrl.pathname;
  const isAuthRoute = path.startsWith("/auth/");
  const isLogin = path === "/login";

  if (isAuthRoute) return response;

  const ta = performance.now();
  const { data: auth } = await supabase.auth.getClaims();
  const uid = auth?.claims?.sub ?? null;
  timing.push(`auth;dur=${(performance.now() - ta).toFixed(1)}`);

  if (!uid) return done(isLogin ? response : redirect("/login"));

  // linked recently (cookie holds my user id): skip the database
  if (request.cookies.get(LINK_COOKIE)?.value === uid) {
    if (path.startsWith("/unlinked") || isLogin || path === "/") return done(redirect("/map"));
    return done(response);
  }

  const td = performance.now();
  const { data: player } = await supabase
    .from("players")
    .select("character_id")
    .eq("id", uid)
    .maybeSingle();
  timing.push(`db;dur=${(performance.now() - td).toFixed(1)}`);

  if (!player) {
    // Signed in with Google but not (or no longer) on the allowlist.
    return done(isLogin ? response : redirect("/login?error=not_allowed"));
  }

  const isUnlinkedPage = path.startsWith("/unlinked");

  if (!player.character_id) {
    // Not linked to a character yet. The admin can still reach Settings to link people.
    if (isUnlinkedPage) return done(response);
    if (path.startsWith("/settings")) {
      const { data: admin } = await supabase.rpc("is_admin");
      if (admin) return done(response);
    }
    return done(redirect("/unlinked"));
  }
  const res = isUnlinkedPage || isLogin || path === "/" ? redirect("/map") : response;
  res.cookies.set(LINK_COOKIE, uid, { httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: LINK_SECONDS });
  return done(res);

  function done(r: NextResponse) {
    timing.push(`proxy;dur=${(performance.now() - t0).toFixed(1)}`);
    r.headers.set("Server-Timing", timing.join(", "));
    return r;
  }
}

export const config = {
  matcher: [
    // pages only: static files (art, voice clips), the voice list and the version check need no login
    // check (it would add a round trip to every clip, or send the login page instead of audio)
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|icons/|assets/|api/voices|api/version|manifest.webmanifest|sw.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp3|m4a|ogg|opus|webm|wav|aac|json)$).*)",
  ],
};
