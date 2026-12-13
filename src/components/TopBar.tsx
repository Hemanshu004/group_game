"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useGame } from "@/components/GameContext";
import { GoldCoin } from "@/components/ui";
import { CharacterPortrait } from "@/components/CharacterArt";
import { fmtGold } from "@/lib/game/format";
import { skinArt } from "@/lib/game/progression";

/**
 * Top of every game screen: player card (avatar, name, level badge) · tabs ·
 * stacked resource bars (gold / storage, trophies, free builders).
 */
const TABS = [
  { href: "/map", label: "World", icon: "🌍" },
  { href: "/village", label: "Village", icon: "🏡" },
  { href: "/leaderboard", label: "Leaderboard", icon: "🏆" },
  { href: "/settings", label: "Settings", icon: "⚙️" },
];

/** One row of the top-right resource stack. */
function Resource({ icon, children, bar }: { icon: ReactNode; children: ReactNode; bar?: number }) {
  return (
    <div className="relative flex h-7 min-w-[7.5rem] short:h-6 items-center gap-1.5 overflow-hidden rounded-xl border-2 border-white/80 bg-slate-900/75 pl-1 pr-2.5 text-sm font-extrabold text-white shadow-[0_3px_0_rgba(0,0,0,0.25)] sm:min-w-[9.5rem]">
      {bar !== undefined && (
        <div className="absolute inset-y-0 left-0 bg-yellow-500/45" style={{ width: `${Math.min(100, Math.max(0, bar * 100))}%` }} />
      )}
      <span className="relative flex h-5 w-5 items-center justify-center">{icon}</span>
      <span className="relative ml-auto tabular-nums">{children}</span>
    </div>
  );
}

export function TopBar() {
  const path = usePathname();
  const { me, myCharacter, groupName, skinOf, status } = useGame();
  const skin = skinOf(me?.id, myCharacter?.id);
  const cap = status?.capacity ?? 0;
  // the battle screen has its own full-screen HUD
  if (path.startsWith("/attack")) return null;
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-start justify-between gap-2 p-1.5 sm:p-3">
      {/* player card */}
      <Link
        href="/characters"
        className="pointer-events-auto flex items-center gap-2 rounded-2xl border-2 border-white bg-white/95 py-1 pl-1 pr-2 shadow-[0_4px_0_rgba(15,23,42,0.18)] sm:pr-4"
        title={groupName}
      >
        <span className="relative">
          {myCharacter ? (
            <CharacterPortrait src={skinArt(myCharacter, skin)} name={myCharacter.name} size={40} ring={myCharacter.color} skin={skin} />
          ) : (
            <div className="h-10 w-10 rounded-full bg-slate-200" />
          )}
          <span
            className="font-display absolute -bottom-1.5 -right-2 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-white bg-sky-500 px-1 text-xs text-white shadow"
            title="Player level: goes up with every upgrade"
          >
            {status?.player_level ?? "·"}
          </span>
        </span>
        <span className="hidden flex-col whitespace-nowrap leading-tight sm:flex">
          <span className="font-display text-lg text-slate-800">{myCharacter?.name ?? me?.display_name ?? groupName}</span>
          <span className="text-xs font-bold text-slate-500 short:hidden">Level {status?.player_level ?? "…"} · TH {me?.town_hall_level ?? "…"}</span>
        </span>
      </Link>

      {/* tabs */}
      <nav className="pointer-events-auto flex gap-1 rounded-2xl border-2 border-white bg-white/95 p-1 shadow-[0_4px_0_rgba(15,23,42,0.18)]">
        {TABS.map((t) => {
          const active = path.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              title={t.label}
              className={`font-display flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-base short:py-1 transition active:translate-y-[2px] lg:px-4 lg:text-lg ${
                active ? "bg-sky-500 text-white shadow-[0_3px_0_#0369a1]" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <span aria-hidden>{t.icon}</span>
              <span className={active ? "inline" : "hidden lg:inline"}>{t.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* resources */}
      <div className="pointer-events-auto flex flex-col items-end gap-1">
        <Resource icon={<GoldCoin className="h-5 w-5" />} bar={cap ? (me?.gold ?? 0) / cap : undefined}>
          {me ? fmtGold(me.gold) : "…"}
          {cap > 0 && <span className="font-semibold text-white/70"> / {fmtGold(cap)}</span>}
        </Resource>
        <Resource icon={<span className="text-base">🏆</span>}>{me ? fmtGold(me.trophies) : "…"}</Resource>
        <Resource icon={<span className="text-base">🔨</span>}>
          {status ? `${status.builders - status.busy_builders}/${status.builders}` : "…"}
          <span className="font-semibold text-white/70"> free</span>
        </Resource>
      </div>
    </header>
  );
}

