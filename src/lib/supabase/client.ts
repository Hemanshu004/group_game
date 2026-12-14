"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";

let client: SupabaseClient | null = null;

/** Game data must always be fresh: never answer a request from the browser's HTTP cache. */
/** No request may hang for ever (phone switching networks, sleeping radio): give up after 15 s. */
const REQUEST_TIMEOUT = 15000;
const noStore: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout?.(REQUEST_TIMEOUT);
  const signal = timeout && init?.signal && AbortSignal.any ? AbortSignal.any([init.signal, timeout]) : (init?.signal ?? timeout);
  return fetch(input, { ...init, cache: "no-store", signal });
};

/** One shared Supabase client for the browser. */
export function supabaseBrowser(): SupabaseClient {
  if (!client) client = createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: noStore } });
  return client;
}
