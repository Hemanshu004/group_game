"use client";

import type { ReactNode } from "react";
import { GameProvider } from "@/components/GameContext";
import { TopBar } from "@/components/TopBar";
import { BootGate } from "@/components/BootGate";

export default function GameLayout({ children }: { children: ReactNode }) {
  return (
    <GameProvider>
      <TopBar />
      <main className="fixed inset-0">{children}</main>
      <BootGate />
      <div className="rotate-hint pointer-events-none fixed inset-x-0 bottom-3 z-40 justify-center">
        <span className="rounded-full bg-slate-900/80 px-4 py-1.5 text-sm font-bold text-white">
          ↻ Turn your phone sideways for the best view
        </span>
      </div>
    </GameProvider>
  );
}
