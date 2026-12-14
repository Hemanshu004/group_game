import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before every page:
 *  1. keeps the Supabase login cookie fresh
 *  2. not logged in            -> /login
 *  3. logged in, no player row -> /login?error=not_allowed
 *  4. not linked to a character -> /unlinked ("Ask Hemanshu to link your account")
 */
export async function proxy(request: NextRequest) {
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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return isLogin ? response : redirect("/login");

  const { data: player } = await supabase
    .from("players")
    .select("character_id")
    .eq("id", user.id)
    .maybeSingle();

  if (!player) {
    // Signed in with Google but not (or no longer) on the allowlist.
    return isLogin ? response : redirect("/login?error=not_allowed");
  }

  const isUnlinkedPage = path.startsWith("/unlinked");

  if (!player.character_id) {
    // Not linked to a character yet. The admin can still reach Settings to link people.
    if (isUnlinkedPage) return response;
    if (path.startsWith("/settings")) {
      const { data: admin } = await supabase.rpc("is_admin");
      if (admin) return response;
    }
    return redirect("/unlinked");
  }
  if (isUnlinkedPage || isLogin || path === "/") return redirect("/map");

  return response;
}

export const config = {
  matcher: [
    // pages only: static files (art, voice clips), the voice list and the version check need no login
    // check (it would add a round trip to every clip, or send the login page instead of audio)
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|icons/|assets/|api/voices|api/version|manifest.webmanifest|sw.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp3|m4a|ogg|opus|webm|wav|aac|json)$).*)",
  ],
};
