"use client";

import type { TroopDef, Village } from "@/lib/game/types";
import type { VillageTheme } from "@/lib/game/themes";
import { troopImg } from "@/game/art/troops";
import { GoldCoin } from "./ui";

const SPEED = { slow: "🐢 slow", medium: "🚶 medium", fast: "🏃 fast" } as const;
const TARGET = { nearest: "nearest building", defenses: "defenses only", walls: "walls" } as const;

/**
 * Army section of the Barracks and Army Camp panels. Training is instant:
 * tap a troop card to pay its gold, and it joins your army right away.
 */
export function ArmyPanel({
  village,
  troops,
  theme,
  busy,
  onTrain,
  onDismiss,
}: {
  village: Village;
  troops: TroopDef[];
  theme: VillageTheme;
  busy: boolean;
  onTrain: (troop: string) => void;
  onDismiss: (troop: string) => void;
}) {
  const army = village.army;
  if (!army) return null;
  const barracks = Math.max(0, ...village.buildings.filter((b) => b.type === "barracks").map((b) => b.level));
  const free = army.capacity - army.used;
  const gold = village.player.gold;
  const pct = army.capacity ? Math.min(100, (army.used / army.capacity) * 100) : 0;

  return (
    <div className="mt-3">
      <div className="flex items-center justify-between text-sm font-extrabold text-slate-700">
        <span>⛺ Army</span>
        <span className={free <= 0 && army.capacity > 0 ? "text-red-600" : ""}>
          {army.used} / {army.capacity}
        </span>
      </div>
      <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-sky-500 transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      {army.capacity === 0 && (
        <p className="mt-1 text-xs font-bold text-red-600">Build an Army Camp to have room for troops.</p>
      )}

      <p className="mt-2 text-xs font-semibold text-slate-500">
        Tap a troop to train it instantly. Troops used in a battle are gone afterwards.
      </p>
      <div className="mt-1.5 grid grid-cols-2 gap-2">
        {troops.map((t) => {
          const locked = barracks < t.barracks_level;
          const have = army.troops[t.id] ?? 0;
          const why = locked
            ? `Barracks level ${t.barracks_level}`
            : free < t.housing
              ? "Army Camps full"
              : gold < t.cost
                ? "Not enough gold"
                : null;
          return (
            <div key={t.id} className="relative">
              <button
                onClick={() => onTrain(t.id)}
                disabled={busy || why !== null}
                title={why ?? `Train 1 ${t.name}`}
                className={`flex w-full flex-col items-center rounded-2xl border-2 bg-white p-1.5 pb-2 text-center shadow-[0_4px_0_#cbd5e1] transition active:translate-y-[3px] active:shadow-none disabled:active:translate-y-0 ${
                  locked ? "border-slate-200 opacity-50 grayscale" : why ? "border-slate-200 opacity-75" : "border-sky-200 hover:border-sky-400"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={troopImg(t.id, theme)} alt="" className="h-16 w-14 object-contain" />
                <span className="font-display text-base leading-tight">{t.name}</span>
                <span className="text-[11px] leading-tight text-slate-500">
                  {t.range_tiles > 0 ? `🏹 ${Number(t.range_tiles)} tiles` : t.explodes ? "💥 explodes" : "⚔️ melee"} · {SPEED[t.speed]}
                </span>
                <span className="text-[11px] leading-tight text-slate-500">
                  ❤️ {t.hp} · {t.explodes ? `💥 ${t.dps}` : `${t.dps}/s`} · 🎯 {TARGET[t.target_pref]}
                </span>
                {locked ? (
                  <span className="mt-1 text-xs font-bold text-red-600">🔒 Barracks {t.barracks_level}</span>
                ) : (
                  <span className="mt-1 flex items-center gap-2 text-sm font-extrabold">
                    <span className="flex items-center gap-0.5 text-yellow-800">
                      <GoldCoin className="h-3.5 w-3.5" /> {t.cost}
                    </span>
                    <span className="text-slate-600">🏠 {t.housing}</span>
                  </span>
                )}
              </button>
              {have > 0 && (
                <span className="font-display pointer-events-none absolute -right-1 -top-1 rounded-full border-2 border-white bg-sky-500 px-1.5 text-sm text-white shadow">
                  ×{have}
                </span>
              )}
              {have > 0 && (
                <button
                  className="absolute -left-1 -top-1 h-6 w-6 rounded-full border-2 border-white bg-slate-200 text-xs font-bold text-slate-500 shadow hover:bg-red-100 hover:text-red-600 disabled:opacity-40"
                  onClick={() => onDismiss(t.id)}
                  disabled={busy}
                  title={`Dismiss one ${t.name} (no refund)`}
                  aria-label={`Dismiss one ${t.name}`}
                >
                  −
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
