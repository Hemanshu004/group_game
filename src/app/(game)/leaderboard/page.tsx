"use client";

import { useCallback, useEffect, useState } from "react";
import { useGame } from "@/components/GameContext";
import { CharacterPortrait } from "@/components/CharacterArt";
import { GoldCoin, Panel } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { fmtGold } from "@/lib/game/format";
import { skinArt } from "@/lib/game/progression";
import type { Player } from "@/lib/game/types";

type Row = Pick<Player, "id" | "display_name" | "is_bot" | "character_id" | "gold" | "trophies" | "weekly_trophies" | "town_hall_level">;

const TABS = [
  { id: "gold", label: "Richest", icon: "💰", value: (r: Row) => r.gold },
  { id: "trophies", label: "Trophies", icon: "🏆", value: (r: Row) => r.trophies },
  { id: "weekly", label: "This week", icon: "📅", value: (r: Row) => r.weekly_trophies },
  { id: "th", label: "Town Hall", icon: "🏛️", value: (r: Row) => r.town_hall_level },
] as const;

const CROWNS = ["#facc15", "#cbd5e1", "#d97706"]; // gold, silver, bronze

function Crown({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 24 18" className="h-6 w-8 drop-shadow" aria-hidden>
      <path d="M2 16 L3 4 L8 9 L12 2 L16 9 L21 4 L22 16 Z" fill={color} stroke="rgba(0,0,0,0.35)" strokeWidth="1.2" strokeLinejoin="round" />
      <circle cx="12" cy="11" r="1.8" fill="#ef4444" />
    </svg>
  );
}

export default function LeaderboardPage() {
  const { me, characters, skinOf } = useGame();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("gold");

  const myId = me?.id;
  const load = useCallback(() => {
    if (!myId) return;
    supabaseBrowser()
      .from("players")
      .select("id, display_name, is_bot, character_id, gold, trophies, weekly_trophies, town_hall_level")
      .then(({ data, error }) => !error && data && setRows(data as Row[]));
  }, [myId]);
  useEffect(() => load(), [load]);
  useLive(["players"], load);

  const t = TABS.find((x) => x.id === tab)!;
  const sorted = [...(rows ?? [])].sort((a, b) => t.value(b) - t.value(a) || a.display_name.localeCompare(b.display_name));

  return (
    <div className="h-full overflow-y-auto bg-gradient-to-b from-sky-200 to-sky-100 px-3 pb-10 pt-28">
      <Panel className="mx-auto w-full max-w-2xl !p-3 sm:!p-5">
        <h1 className="font-display text-3xl text-slate-800">🏆 Leaderboard</h1>
        <div className="mt-3 grid grid-cols-4 gap-1.5">
          {TABS.map((x) => (
            <button
              key={x.id}
              onClick={() => setTab(x.id)}
              className={`font-display flex flex-col items-center rounded-xl px-1 py-1.5 text-sm transition active:translate-y-[2px] sm:flex-row sm:justify-center sm:gap-1.5 sm:text-base ${
                tab === x.id ? "bg-sky-500 text-white shadow-[0_3px_0_#0369a1]" : "bg-slate-100 text-slate-600 shadow-[0_3px_0_#cbd5e1]"
              }`}
            >
              <span className="text-lg">{x.icon}</span>
              {x.label}
            </button>
          ))}
        </div>

        <ol className="mt-4 flex flex-col gap-2">
          {rows === null && <li className="p-4 text-center text-slate-400">Loading…</li>}
          {sorted.map((r, i) => {
            const c = r.character_id ? characters[r.character_id] : null;
            const isMe = r.id === me?.id;
            const skin = c ? skinOf(r.id, c.id) : null;
            return (
              <li
                key={r.id}
                className={`flex items-center gap-3 rounded-2xl px-3 py-2 ${
                  isMe ? "bg-yellow-100 ring-[3px] ring-yellow-400" : "bg-slate-50"
                }`}
              >
                <span className="font-display w-8 text-center text-2xl text-slate-500">{i + 1}</span>
                <span className="relative">
                  {c ? (
                    <CharacterPortrait src={skinArt(c, skin)} name={c.name} size={44} ring={c.color} skin={skin} />
                  ) : (
                    <span className="block h-11 w-11 rounded-full bg-slate-200" />
                  )}
                  {i < 3 && (
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2">
                      <Crown color={CROWNS[i]} />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-display block truncate text-lg text-slate-800">
                    {c?.name ?? r.display_name}
                    {isMe && <span className="ml-1.5 text-sm text-yellow-700">(you)</span>}
                    {r.is_bot && <span className="ml-1.5 text-xs text-red-500">bot</span>}
                  </span>
                  <span className="text-xs font-bold text-slate-500">Town Hall {r.town_hall_level}</span>
                </span>
                <span className="font-display flex items-center gap-1 text-xl text-slate-800">
                  {tab === "gold" && <GoldCoin className="h-5 w-5" />}
                  {tab === "th" ? `TH ${t.value(r)}` : fmtGold(t.value(r))}
                  {(tab === "trophies" || tab === "weekly") && <span className="text-base">🏆</span>}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-center text-xs text-slate-400">Weekly trophies reset every Monday 00:00 IST (with the weekly champion, Phase 5).</p>
      </Panel>
    </div>
  );
}
