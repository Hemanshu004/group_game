/**
 * Hero progression maths: level, Lv5 passive, stars (ability upgrades), gear, bond, skins.
 * Every number comes from the `hero_progression_config` table (get_characters → config).
 * Integer maths only, so the Phase 3 battle engine (browser + Edge Function) can reuse it.
 */
import { heroStats as sharedHeroStats, type HeroBuild, type HeroStats, type PassiveDef } from "@shared/battle/heroes.ts";
import type { CharacterDef, Gear, GearSlot, Rarity } from "./types";

// one formula for the Heroes screen and the battle (browser + Edge Function)
export { gearPct, bondPct } from "@shared/battle/heroes.ts";
export type { HeroBuild, HeroStats, PassiveDef };

export interface StarAbility {
  label: string;
  ability: Record<string, number>;
}
export interface RarityDef {
  label: string;
  color: string;
  base_pct: number;
  pct_per_level: number;
  upgrade_cost: number[];
}
export interface SkinDef {
  label: string;
  kind: "champion" | "seasonal" | "birthday";
  emoji?: string;
  glow?: string;
  tint?: string;
  filter?: string;
  from?: string;
  to?: string;
  /** Optional real skin art per character id. */
  art?: Record<string, string>;
}

export interface ProgressionConfig {
  levels: { passive_level: number };
  passives: Record<string, PassiveDef>;
  stars: { max: number; shards_to_reach: Record<string, number> };
  star_abilities: Record<string, Record<string, StarAbility>>;
  shard_sources: { raid_win: { min: number; max: number }; daily_chest: { min: number; max: number } };
  gear: {
    max_level: number;
    slots: Record<GearSlot, { label: string; emoji: string; boosts: string }>;
    rarities: Record<Rarity, RarityDef>;
    names: Record<GearSlot, Record<Rarity, string>>;
  };
  chests: { raid: { per_three_star_raid: number; rarity_weights: Record<Rarity, number> } };
  skins: Record<string, SkinDef>;
  bond: { max_level: number; raids_for_level: Record<string, number>; stat_pct_per_level: number; friend_loot_pct: number };
}

export const GEAR_SLOTS: GearSlot[] = ["weapon", "armour"];

// ------------------------------------------------------------------ gear, stars, bond
/** Gold to raise this gear one level, or null at max level. */
export function gearUpgradeCost(cfg: ProgressionConfig, g: Pick<Gear, "rarity" | "level">): number | null {
  if (g.level >= cfg.gear.max_level) return null;
  return cfg.gear.rarities[g.rarity]?.upgrade_cost[g.level - 1] ?? null;
}

/** Shards needed for the next star, or null at max stars. */
export function nextStarCost(cfg: ProgressionConfig, stars: number): number | null {
  if (stars >= cfg.stars.max) return null;
  return cfg.stars.shards_to_reach[String(stars + 1)] ?? null;
}

/** Total raids needed for the next bond level, or null at max. */
export function nextBondRaids(cfg: ProgressionConfig, level: number): number | null {
  if (level >= cfg.bond.max_level) return null;
  return cfg.bond.raids_for_level[String(level + 1)] ?? null;
}

// ------------------------------------------------------------------ hero stats
export const baseBuild = (level = 1): HeroBuild => ({ level, stars: 1, bondLevel: null, gear: [] });

/** Hero stats with this config (the same function the battle engine uses). */
export const heroStats = (c: CharacterDef, b: HeroBuild, cfg?: ProgressionConfig | null): HeroStats => sharedHeroStats(c, b, cfg);

const TARGET_LABEL: Record<CharacterDef["target_pref"], string> = {
  nearest: "Nearest building",
  defenses: "Defenses",
  gold: "Gold mines & vaults",
  groups: "Groups of buildings",
  allies: "Follows the army",
};

const tiles = (t10: number) => `${t10 % 10 === 0 ? t10 / 10 : (t10 / 10).toFixed(1)} tiles`;

/** Stat rows (label, value) for the detail table. */
export function statRows(c: CharacterDef, s: HeroStats): [string, string][] {
  const rows: [string, string][] = [["HP", s.hp.toLocaleString("en-IN")]];
  if (c.role === "healer") {
    rows.push(["Heals", `${s.heal} HP/s · ${c.heal_range_tiles} tiles`]);
  } else {
    rows.push(["Damage/s", `${s.dps}${s.splash10 > 0 ? ` · splash ${tiles(s.splash10)}` : ""}`]);
    rows.push(["Range", s.range10 > 0 ? tiles(s.range10) : "Melee"]);
  }
  const speed = c.speed[0].toUpperCase() + c.speed.slice(1);
  rows.push(["Speed", s.speedPct ? `${speed} +${s.speedPct}%` : speed]);
  rows.push(["Targets first", TARGET_LABEL[c.target_pref]]);
  rows.push(["Ability power", s.abilityPowerPct > 0 ? `+${s.abilityPowerPct}%` : "Base"]);
  return rows;
}

// ------------------------------------------------------------------ skins
export function skinDef(cfg: ProgressionConfig | null | undefined, key: string | null | undefined): SkinDef | null {
  if (!cfg || !key || key === "default") return null;
  return cfg.skins[key] ?? null;
}

export const skinArt = (c: Pick<CharacterDef, "id" | "art_path">, skin: SkinDef | null) =>
  skin?.art?.[c.id] ?? c.art_path;

/** CSS filter for a skinned character image. */
export function skinFilter(skin: SkinDef | null): string | undefined {
  if (!skin) return undefined;
  const parts = [skin.filter, skin.glow ? `drop-shadow(0 0 6px ${skin.glow}) drop-shadow(0 0 14px ${skin.glow}aa)` : ""];
  return parts.filter(Boolean).join(" ") || undefined;
}

/** What the Phaser scenes need to draw a skinned hero. */
export interface HeroLook {
  art: string;
  glow: number | null;
  tint: number | null;
  badge: string | null;
}

const hex = (h?: string) => (h ? parseInt(h.replace("#", ""), 16) : null);

export function heroLook(c: Pick<CharacterDef, "id" | "art_path">, skin: SkinDef | null): HeroLook {
  return { art: skinArt(c, skin), glow: hex(skin?.glow), tint: hex(skin?.tint), badge: skin?.emoji ?? null };
}

export const lookKey = (l: HeroLook) => `${l.art}|${l.glow ?? ""}|${l.tint ?? ""}|${l.badge ?? ""}`;
