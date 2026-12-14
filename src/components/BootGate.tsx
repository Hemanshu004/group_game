"use client";

import { useGame } from "./GameContext";

/** Covers the screen while the game starts; on failure shows the reason + Retry (never loads for ever). */
export function BootGate() {
  const { boot, refreshMe } = useGame();
  if (boot.state === "ok") return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gradient-to-b from-sky-400 to-green-500 p-6">
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-xl">
        {boot.state === "loading" ? (
          <>
            <div className="font-display text-3xl text-slate-800">Gang Clash</div>
            <div className="mx-auto mt-4 h-2 w-48 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full w-1/3 animate-[boot_1.2s_ease-in-out_infinite] rounded-full bg-green-500" />
            </div>
            <p className="mt-3 text-sm font-bold text-slate-500">{boot.step}</p>
          </>
        ) : (
          <>
            <div className="text-5xl">📡</div>
            <h1 className="font-display mt-2 text-2xl text-slate-800">Couldn&apos;t load the game</h1>
            <p className="mt-2 break-words rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{boot.reason}</p>
            <p className="mt-2 text-xs text-slate-400">Your village is safe on the server. Trying again by itself…</p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                onClick={() => void refreshMe()}
                className="font-display rounded-2xl bg-green-500 px-5 py-2 text-lg text-white shadow-[0_4px_0_#15803d] active:translate-y-[2px]"
              >
                🔄 Retry
              </button>
              <button
                onClick={() => window.location.reload()}
                className="font-display rounded-2xl bg-slate-200 px-5 py-2 text-lg text-slate-700 shadow-[0_4px_0_#94a3b8] active:translate-y-[2px]"
              >
                Reload
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
