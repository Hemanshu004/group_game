"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Button, Panel } from "@/components/ui";

/** Signed in and allowlisted, but the admin hasn't linked a character yet. */
export default function UnlinkedPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    supabaseBrowser().rpc("is_admin").then(({ data }) => setIsAdmin(Boolean(data)));
  }, []);

  async function signOut() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-b from-sky-400 to-sky-200 p-6">
      <Panel className="w-full max-w-md text-center">
        <h1 className="font-display text-4xl text-sky-600">Almost there!</h1>
        <p className="mt-3 text-lg text-slate-700">Ask Hemanshu to link your account to your character.</p>
        <p className="mt-1 text-sm text-slate-500">Once it&apos;s linked, reload this page and you&apos;re in.</p>
        <div className="mt-6 flex flex-col gap-2">
          {isAdmin && (
            <Button onClick={() => router.push("/settings")}>Open admin tools to link accounts</Button>
          )}
          <Button variant="ghost" onClick={() => window.location.reload()}>Check again</Button>
          <button onClick={signOut} className="mt-2 text-sm font-bold text-slate-400 underline">Sign out</button>
        </div>
      </Panel>
    </div>
  );
}
