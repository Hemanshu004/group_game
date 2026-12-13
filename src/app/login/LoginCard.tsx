"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Button, Panel } from "@/components/ui";

const MESSAGES: Record<string, string> = {
  not_allowed: "This Google account isn't on the Gang Clash list. Ask the admin to add your email.",
};

export default function LoginCard() {
  const params = useSearchParams();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [hashError, setHashError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const code = params.get("error");
  const error = hashError ?? (code ? (MESSAGES[code] ?? code) : null);

  useEffect(() => {
    // Some auth errors come back in the URL hash instead of the query
    const h = new URLSearchParams(window.location.hash.slice(1));
    const msg = h.get("error_description");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (msg) setHashError(msg.replace(/\+/g, " "));
    supabaseBrowser().auth.getSession().then(({ data }) => setSignedIn(Boolean(data.session)));
  }, []);

  async function signIn() {
    setBusy(true);
    const { error } = await supabaseBrowser().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback`, queryParams: { prompt: "select_account" } },
    });
    if (error) {
      setHashError(error.message);
      setBusy(false);
    }
  }

  async function signOut() {
    await supabaseBrowser().auth.signOut();
    setSignedIn(false);
    router.replace("/login");
    router.refresh();
  }

  return (
    <Panel className="w-full max-w-sm text-center">
      <h1 className="font-display text-5xl text-sky-600 drop-shadow-[0_3px_0_#0c4a6e33]">Gang Clash</h1>
      <p className="mt-2 text-slate-600">A private village &amp; raid game for six friends.</p>
      {error && <p className="mt-4 rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p>}
      {signedIn && code === "not_allowed" ? (
        <Button variant="ghost" className="mt-6 w-full" onClick={signOut}>
          Sign out
        </Button>
      ) : (
        <Button className="mt-6 w-full" onClick={signIn} disabled={busy}>
          {busy ? "Opening Google…" : "Sign in with Google"}
        </Button>
      )}
      <p className="mt-4 text-xs text-slate-400">All gold is pretend. No real money, ever.</p>
    </Panel>
  );
}
