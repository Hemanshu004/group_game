/**
 * Glue between the server's battle rows and the shared engine (/shared/battle).
 */
import { ABILITY_COOLDOWN_S, ABILITY_FIRST_S, TPS, type HeroSetup, type Snapshot } from "@shared/battle/index.ts";
import { heroStats, type HeroBuild, type ProgressionConfig } from "./progression";
import type { CharacterDef, Gear, Village } from "./types";

export interface SnapHero {
  id: string;
  level: number;
  stars: number;
  bond_level: number | null;
  gear: Pick<Gear, "slot" | "rarity" | "level">[];
}

/** start_battle's snapshot: the engine snapshot plus who is defending and the heroes' builds. */
export interface BattleSnapshot extends Snapshot {
  defender: { id: string; name: string; character_id: string | null; town_hall_level: number; gold: number; trophies: number };
  heroes: SnapHero[];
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
}

/** attack_status(target): may I attack, and if not, exactly why. */
export interface AttackStatus {
  ok: boolean;
  code: "not_found" | "own_village" | "friends_later" | "battle_in_progress" | null;
  reason: string | null;
  until: string | null;
  max_heroes: number;
}

/** A hero's battle stats: level, Lv5 passive, stars, gear and bond (same maths as the Heroes screen). */
export function heroSetup(c: CharacterDef, h: SnapHero, cfg: ProgressionConfig | null): HeroSetup {
  const build: HeroBuild = { level: h.level, stars: h.stars, bondLevel: h.bond_level, gear: h.gear };
  const s = heroStats(c, build, cfg);
  return {
    id: c.id,
    hp: s.hp,
    dps: s.dps,
    heal: s.heal,
    healRange10: Math.round(Number(c.heal_range_tiles) * 10),
    range10: s.range10,
    splash10: s.splash10,
    speed: c.speed,
    speedPct: s.speedPct,
    target: c.target_pref,
    ability: s.ability,
    powerPct: s.abilityPowerPct,
    // seconds → ticks (the engine counts in ticks); defaults if the migration is not run yet
    cooldownTicks: Math.round(Number(c.ability_cooldown_seconds ?? ABILITY_COOLDOWN_S)) * TPS,
    firstTicks: Math.round(Number(c.ability_first_seconds ?? ABILITY_FIRST_S)) * TPS,
  };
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
