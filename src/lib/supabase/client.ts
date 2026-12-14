"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";

let client: SupabaseClient | null = null;

/** Game data must always be fresh: never answer a request from the browser's HTTP cache. */
const noStore: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });

/** One shared Supabase client for the browser. */
export function supabaseBrowser(): SupabaseClient {
  if (!client) client = createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: noStore } });
  return client;
}
