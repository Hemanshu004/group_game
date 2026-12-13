import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

/** Google sends the user back here after sign-in. */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const toLogin = (msg: string) =>
    NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, url.origin));

  // e.g. the allowlist hook said no
  const err = url.searchParams.get("error_description") ?? url.searchParams.get("error");
  if (err) return toLogin(err);

  const code = url.searchParams.get("code");
  if (!code) return toLogin("Sign-in was cancelled.");

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return toLogin(error.message);

  // The proxy decides between /onboarding and /map.
  return NextResponse.redirect(new URL("/map", url.origin));
}
