import Link from "next/link";

/** Friendly 404 (unknown page). */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-sky-400 to-green-500 p-6">
      <div className="max-w-sm rounded-3xl bg-white p-6 text-center shadow-xl">
        <div className="text-5xl">🗺️</div>
        <h1 className="font-display mt-2 text-3xl">Lost on the island?</h1>
        <p className="mt-1 font-bold text-slate-500">This page doesn&apos;t exist. Let&apos;s get you back to the villages.</p>
        <Link href="/map" className="font-display mt-4 inline-block rounded-2xl bg-sky-500 px-6 py-2 text-xl text-white shadow-[0_4px_0_#0369a1]">
          🏝️ Back to the map
        </Link>
      </div>
    </main>
  );
}
