"use client";

import { useEffect } from "react";
import { reloadForNewVersion } from "@/lib/appVersion";

/** Friendly error screen for anything that crashes inside a page. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // an old open tab after a new deploy: load the new version instead of showing an error
    reloadForNewVersion(error);
  }, [error]);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-sky-400 to-green-500 p-6">
      <div className="max-w-sm rounded-3xl bg-white p-6 text-center shadow-xl">
        <div className="text-5xl">💥</div>
        <h1 className="font-display mt-2 text-3xl">Oops, something broke</h1>
        <p className="mt-1 font-bold text-slate-500">
          Your village and gold are safe — they live on the server. Try again, or go back to the map.
        </p>
        {error.digest && <p className="mt-2 text-xs text-slate-400">Error code: {error.digest}</p>}
        <div className="mt-4 flex justify-center gap-2">
          <button onClick={reset} className="font-display rounded-2xl bg-green-500 px-5 py-2 text-lg text-white shadow-[0_4px_0_#15803d]">
            🔄 Try again
          </button>
          <a href="/map" className="font-display rounded-2xl bg-sky-500 px-5 py-2 text-lg text-white shadow-[0_4px_0_#0369a1]">
            🏝️ Map
          </a>
        </div>
      </div>
    </main>
  );
}
