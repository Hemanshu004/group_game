"use client";

import { useEffect, useState } from "react";

/**
 * A small "loading" badge over the game screen (never an empty village or missing heroes).
 * Never loads for ever: with an error, or after 8 s, it shows the reason and a Retry button.
 */
export function Loading({
  label = "Loading…",
  className = "",
  error = null,
  onRetry,
}: {
  label?: string;
  className?: string;
  error?: string | null;
  onRetry?: () => void;
}) {
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(t);
  }, [attempt]);
  useEffect(() => {
    if (error) console.error(`[game] ${label} failed: ${error}`);
  }, [error, label]);
  const stuck = Boolean(error) || slow;
  return (
    <div className={`pointer-events-none fixed inset-0 z-10 flex items-center justify-center ${className}`}>
      <div className="pointer-events-auto flex max-w-[90vw] flex-col items-center gap-2 rounded-2xl bg-slate-900/80 px-4 py-2 text-sm font-extrabold text-white shadow-lg">
        <div className="flex items-center gap-2">
          {!error && <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          {error ? `Couldn't load: ${error}` : slow ? `${label} (taking longer than usual)` : label}
        </div>
        {stuck && onRetry && (
          <button
            onClick={() => {
              setSlow(false);
              setAttempt((a) => a + 1); // the 8 s clock starts again
              onRetry();
            }}
            className="rounded-xl bg-green-500 px-3 py-1 text-white shadow-[0_3px_0_#15803d] active:translate-y-[2px]"
          >
            🔄 Retry
          </button>
        )}
      </div>
    </div>
  );
}

/** Grey placeholder cards while the heroes load. */
export function HeroSkeletons({ count = 6, className = "" }: { count?: number; className?: string }) {
  return (
    <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-56 animate-pulse rounded-2xl bg-white/20" />
      ))}
    </div>
  );
}
