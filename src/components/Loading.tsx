"use client";

/** A small "loading" badge over the game screen (never an empty village or missing heroes). */
export function Loading({ label = "Loading…", className = "" }: { label?: string; className?: string }) {
  return (
    <div className={`pointer-events-none fixed inset-0 z-10 flex items-center justify-center ${className}`}>
      <div className="flex items-center gap-2 rounded-full bg-slate-900/75 px-4 py-2 text-sm font-extrabold text-white shadow-lg">
        <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
        {label}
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
