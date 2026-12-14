"use client";

import Link from "next/link";

import type { Building, BuildingDef, TroopDef, Village } from "@/lib/game/types";
import { BUILDING_INFO, VOICE_STUDIO_UNLOCKS } from "@/lib/game/buildings";
import { fmtDuration, fmtGold } from "@/lib/game/format";
import { mineAvailable } from "@/lib/game/mine";
import { Button, GoldCoin, Panel } from "./ui";
import { ArmyPanel } from "./ArmyPanel";
import { useGame } from "./GameContext";

function stats(type: Building["type"], d: BuildingDef | null, troops: TroopDef[]): [string, string][] {
  if (!d) return [];
  const hp: [string, string] = ["Hitpoints", fmtGold(d.hp)];
  switch (type) {
    case "town_hall":
      return [["Gold storage", fmtGold(d.storage_cap)], hp];
    case "gold_mine":
      return [["Gold per hour", fmtGold(d.gold_per_hour)], ["Holds up to", fmtGold(d.mine_cap)], ["Hitpoints", fmtGold(d.hp)]];
    case "gold_vault":
      return [["Gold storage", `+${fmtGold(d.storage_cap)}`], ["Raid protection", `${d.protect_pct}%`], ["Hitpoints", fmtGold(d.hp)]];
    case "cannon":
      return [["Damage", String(d.damage)], ["Range", `${d.range_tiles} tiles`], ["Hitpoints", fmtGold(d.hp)]];
    case "hero_hall":
      return [["Max hero level", String(d.level)], hp];
    case "barracks": {
      const names = troops.filter((t) => t.barracks_level <= d.level).map((t) => t.name);
      return [["Troops", names.join(", ") || "—"], hp];
    }
    case "army_camp":
      return [["Troop space", `+${d.capacity}`], hp];
    case "voice_studio":
      return [["Voice slots", `${Math.min(d.level, VOICE_STUDIO_UNLOCKS.length)} / ${VOICE_STUDIO_UNLOCKS.length}`], hp];
    case "archer_tower":
      return [["Damage", String(d.damage)], ["Range", `${d.range_tiles} tiles`], hp];
    case "bomb_tower":
      return [["Damage", String(d.damage)], ["Range", `${d.range_tiles} tiles`], ["Splash", `${d.splash_tiles} tiles`], hp];
    case "walls":
      return [["Hitpoints per segment", fmtGold(d.hp)]];
  }
}

export function BuildingPanel({
  b,
  village,
  serverNow,
  busy,
  troops,
  readOnly = false,
  onUpgrade,
  onCollect,
  onClose,
  onTrain,
  onDismiss,
}: {
  b: Building;
  village: Village;
  serverNow: number;
  busy: boolean;
  troops: TroopDef[];
  /** Visiting a friend: stats only. */
  readOnly?: boolean;
  onUpgrade?: () => void;
  onCollect?: () => void;
  onClose: () => void;
  onTrain?: (troop: string) => void;
  onDismiss?: (troop: string) => void;
}) {
  const { themeOf } = useGame();
  const info = BUILDING_INFO[b.type];
  const cur = stats(b.type, b.current, troops);
  const nxt = stats(b.type, b.next, troops);
  if (b.type === "town_hall" && !readOnly) cur.splice(1, 0, ["Builders", String(village.builders)]);
  const upgrading = Boolean(b.upgrade_ends_at);
  const th = village.player.town_hall_level;
  const gold = village.player.gold;

  let blocker: string | null = null;
  if (!b.next) blocker = "Max level reached";
  else if (th < b.next.required_th) blocker = `Needs Town Hall level ${b.next.required_th}`;
  else if (village.busy_builders >= village.builders)
    blocker = village.builders === 1 ? "Your builder is busy" : "All builders are busy";
  else if (gold < b.next.cost) blocker = `Need ${fmtGold(b.next.cost - gold)} more gold`;

  const avail = mineAvailable(b, serverNow);

  return (
    <Panel className="max-h-[78vh] w-full max-w-sm overflow-y-auto sm:max-h-[calc(100dvh-8.5rem)]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-2xl">{info.name}</h3>
          <p className="text-sm font-bold text-sky-600">
            {b.level ? `Level ${b.level}` : "Not built yet"} <span className="text-slate-400">/ {b.max_level}</span>
          </p>
        </div>
        <button onClick={onClose} className="text-2xl leading-none text-slate-400" aria-label="Close">×</button>
      </div>
      <p className="mt-1 text-sm text-slate-500">{info.blurb}</p>

      {cur.length > 0 && (
        <table className="mt-3 w-full text-sm">
          <tbody>
            {cur.map(([k, v], i) => (
              <tr key={k} className="border-t border-slate-100">
                <td className="py-1 text-slate-500">{k}</td>
                <td className="py-1 text-right font-bold">{v}</td>
                {nxt[i] && !upgrading && (
                  <td className="w-24 py-1 text-right font-bold text-green-600">{nxt[i][1] !== v ? `→ ${nxt[i][1]}` : ""}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {b.type === "voice_studio" && b.level > 0 && (
        <Link
          href="/voices"
          className="font-display mt-3 block rounded-2xl bg-sky-500 px-4 py-2 text-center text-lg text-white shadow-[0_4px_0_#0369a1] active:translate-y-[2px]"
        >
          🎙️ Open the Voice Tower
        </Link>
      )}
      {b.type === "voice_studio" && (
        <ul className="mt-3 grid grid-cols-1 gap-1 text-sm">
          {VOICE_STUDIO_UNLOCKS.map((u, i) => (
            <li key={u.slot} className={`flex justify-between rounded-lg px-2 py-1 ${b.level > i ? "bg-green-50 font-bold" : "bg-slate-50 text-slate-400"}`}>
              <span>
                {b.level > i ? "🎙️" : "🔒"} Lv{i + 1} · {u.slot}
              </span>
              <span>{u.effect} effect</span>
            </li>
          ))}
          <li className="mt-1 text-center text-xs text-slate-400">Recording arrives with the voices update.</li>
        </ul>
      )}

      {!readOnly && (b.type === "barracks" || b.type === "army_camp") && b.level > 0 && onTrain && onDismiss && (
        <ArmyPanel
          village={village}
          troops={troops}
          theme={themeOf(village.player.character_id)}
          busy={busy}
          onTrain={onTrain}
          onDismiss={onDismiss}
        />
      )}

      {readOnly ? null : (
      <>
      {b.type === "gold_mine" && b.level > 0 && !upgrading && (
        <div className="mt-3 flex items-center justify-between rounded-2xl bg-yellow-50 p-2.5">
          <span className="flex items-center gap-1.5 font-bold text-yellow-900">
            <GoldCoin /> {fmtGold(avail)} ready
          </span>
          <Button variant="gold" className="px-4 py-1.5 text-base" onClick={onCollect} disabled={busy || avail < 1}>
            Collect
          </Button>
        </div>
      )}

      <div className="mt-4">
        {upgrading && b.upgrade_ends_at && b.upgrade_started_at ? (
          <UpgradeProgress start={b.upgrade_started_at} end={b.upgrade_ends_at} now={serverNow} to={b.level + 1} />
        ) : b.next ? (
          <>
            <div className="mb-2 flex justify-between text-sm font-bold text-slate-500">
              <span className="flex items-center gap-1">
                <GoldCoin className="h-4 w-4" /> {fmtGold(b.next.cost)}
              </span>
              <span>⏱ {fmtDuration(b.next.build_seconds)}</span>
            </div>
            <Button className="w-full" onClick={onUpgrade} disabled={busy || Boolean(blocker)}>
              {b.level ? `Upgrade to level ${b.next.level}` : "Build"}
            </Button>
            {blocker && <p className="mt-2 text-center text-xs font-bold text-red-600">{blocker}</p>}
            {b.type === "gold_mine" && !blocker && (
              <p className="mt-2 text-center text-xs text-slate-400">The mine pays out and pauses while it upgrades.</p>
            )}
          </>
        ) : (
          <p className="text-center font-bold text-slate-400">Max level reached</p>
        )}
      </div>
      </>
      )}
    </Panel>
  );
}

function UpgradeProgress({ start, end, now, to }: { start: string; end: string; now: number; to: number }) {
  const s = Date.parse(start);
  const e = Date.parse(end);
  const t = Math.min(1, Math.max(0, (now - s) / Math.max(1, e - s)));
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm font-bold">
        <span className="text-slate-600">🔨 Upgrading to level {to}</span>
        <span className="text-sky-600">{fmtDuration((e - now) / 1000)}</span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-green-500 transition-[width]" style={{ width: `${t * 100}%` }} />
      </div>
    </div>
  );
}
