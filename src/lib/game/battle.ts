/**
 * Glue between the server's battle rows and the shared engine (/shared/battle).
 */
import type { BattleResult, Snapshot } from "@shared/battle/index.ts";
import type { Village } from "./types";

export type { SnapHero } from "@shared/battle/index.ts";

/** start_battle's snapshot: the engine snapshot plus who is defending. */
export interface BattleSnapshot extends Snapshot {
  defender: { id: string; name: string; character_id: string | null; town_hall_level: number; gold: number; trophies: number };
  troops: (Snapshot["troops"][number] & { housing: number })[];
}

export interface RaidRewards {
  by_stars: Record<"1" | "2" | "3", { loot: number; bonus: number; trophies: number }>;
  cap: number;
  lose_trophies: number;
  max_heist_pct: number;
}

export interface StartBattle {
  battle_id: string;
  seed: number;
  snapshot: BattleSnapshot;
  rewards: RaidRewards;
  /** This attack is a Revenge (it skipped the same-target cooldown). */
  revenge?: boolean;
}

export interface FinishBattle {
  stars: number;
  pct: number;
  loot: number;
  bonus: number;
  trophies: number;
  used: Record<string, number>;
  gold: number;
  heist_pct: number;
  /** Set when the battle was closed as a loss instead of finished: left / timeout / late. */
  closed?: "left" | "timeout" | "late";
  /** The Edge Function re-ran the battle and this is its result (false: test-bot practice). */
  verified?: boolean;
  /** The server's own re-run (Edge Function), to compare with what the player saw. */
  verified_result?: BattleResult | null;
  /** The deployed Edge Function runs the same engine as this app. */
  engine_match?: boolean;
  /** Hero rewards for a won raid. */
  shards?: Record<string, number>;
  chests?: number;
  royalties?: { player: string; character: string; gold: number }[];
}

/** attack_status(target): may I attack, and if not, exactly why. */
export interface AttackStatus {
  ok: boolean;
  code: "not_found" | "own_village" | "battle_in_progress" | "shielded" | "under_attack" | "cooldown" | null;
  reason: string | null;
  until: string | null;
  /** A valid Revenge was passed (it skips the same-target cooldown). */
  revenge: boolean;
  max_heroes: number;
}

/** One row of the battle log (get_battle_log). */
export interface LogEntry {
  id: string;
  /** The other player (attacker in defenses, defender in my attacks). */
  other: string;
  name: string;
  character_id: string | null;
  is_bot: boolean;
  stars: number;
  pct: number;
  loot: number;
  /** My trophy change. */
  trophies: number;
  closed: "left" | "timeout" | "late" | null;
  at: string;
  replay: boolean;
  revenge: boolean;
  new: boolean;
}

export interface BattleLog {
  defenses: LogEntry[];
  attacks: LogEntry[];
  unseen: number;
  shield_until: string | null;
}

/** get_battle_replay */
export interface Replay {
  id: string;
  snapshot: BattleSnapshot;
  inputs: import("@shared/battle/index.ts").BattleInput[];
  result: (Partial<BattleResult> & { closed?: string }) | null;
  stars: number;
  pct: number;
  loot: number;
  bonus: number;
  trophies: number;
  def_trophies: number;
  verified: boolean;
  closed: string | null;
  at: string;
  attacker: { id: string; name: string; character_id: string | null };
  defender: { id: string; name: string; character_id: string | null };
}

/** The defender's base as an engine snapshot, for the scout view (before start_battle). */
export function villageSnapshot(v: Village): Snapshot {
  const walls = v.buildings.find((b) => b.type === "walls" && b.level > 0);
  return {
    seed: 1,
    grid: 24,
    buildings: v.buildings
      .filter((b) => b.type !== "walls" && b.level > 0 && b.current)
      .map((b) => ({
        id: b.id, type: b.type, level: b.level, x: b.grid_x, y: b.grid_y, size: b.size,
        hp: b.current!.hp, damage: b.current!.damage, range_tiles: b.current!.range_tiles, splash_tiles: b.current!.splash_tiles,
      })),
    walls: {
      level: walls?.level ?? 0,
      hp: walls?.current?.hp ?? 0,
      rings: (v.wall_rings ?? []).map((r) => ({ points: r.points })),
    },
    troops: [],
  };
}
