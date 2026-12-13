/**
 * Hero progression maths: level, Lv5 passive, stars (ability upgrades), gear, bond, skins.
 * Every number comes from the `hero_progression_config` table (get_characters → config).
 * Integer maths only, so the Phase 3 battle engine (browser + Edge Function) can reuse it.
 */
import { heroStat } from "./characters";
import type { CharacterDef, Gear, GearSlot, Rarity } from "./types";

export interface PassiveDef {
  stat: "hp" | "dps" | "heal" | "speed" | "splash" | "range";
  pct?: number;
  add_tiles?: number;
  label: string;
}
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
  shop: { shards: { price_per_shard: number; daily_limit: number }; gear_chest: { price: number; daily_limit: number } };
}

export const GEAR_SLOTS: GearSlot[] = ["weapon", "armour"];

// ------------------------------------------------------------------ gear, stars, bond
export function gearPct(cfg: ProgressionConfig, g: Pick<Gear, "rarity" | "level">): number {
  const r = cfg.gear.rarities[g.rarity];
  return r ? r.base_pct + r.pct_per_level * (g.level - 1) : 0;
}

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

export const bondPct = (cfg: ProgressionConfig | null | undefined, level: number | null) =>
  cfg && level ? cfg.bond.stat_pct_per_level * (level - 1) : 0;

// ------------------------------------------------------------------ hero stats
export interface HeroBuild {
  level: number;
  stars: number;
  bondLevel: number | null;
  gear: Pick<Gear, "slot" | "rarity" | "level">[];
}

export interface HeroStats {
  hp: number;
  dps: number;
  heal: number;
  /** Tiles × 10 (integer). 0 = melee. */
  range10: number;
  splash10: number;
  speedPct: number;
  abilityPowerPct: number;
  /** character_defs.ability with the 3★ / 5★ upgrades merged in. */
  ability: Record<string, number>;
  passive: PassiveDef | null;
  passiveActive: boolean;
  gearPct: Record<GearSlot, number>;
  bondPct: number;
}

export const baseBuild = (level = 1): HeroBuild => ({ level, stars: 1, bondLevel: null, gear: [] });

export function heroStats(c: CharacterDef, b: HeroBuild, cfg?: ProgressionConfig | null): HeroStats {
  const g = c.growth_pct;
  const passive = cfg?.passives[c.id] ?? null;
  const passiveActive = Boolean(passive && cfg && b.level >= cfg.levels.passive_level);
  const pp = (stat: PassiveDef["stat"]) => (passiveActive && passive?.stat === stat ? (passive.pct ?? 0) : 0);

  const gp: Record<GearSlot, number> = { weapon: 0, armour: 0 };
  if (cfg) for (const it of b.gear) gp[it.slot] += gearPct(cfg, it);
  const bond = bondPct(cfg, b.bondLevel);
  const healer = c.role === "healer";
  const apply = (v: number, pct: number) => Math.floor((v * (100 + pct)) / 100);

  const ability: Record<string, number> = { ...c.ability };
  const ups = cfg?.star_abilities[c.id] ?? {};
  for (const s of Object.keys(ups).map(Number).sort((x, y) => x - y)) {
    if (b.stars >= s) Object.assign(ability, ups[String(s)].ability);
  }

  return {
    hp: apply(heroStat(c.hp, b.level, g), pp("hp") + gp.armour + bond),
    dps: apply(heroStat(c.dps, b.level, g), pp("dps") + (healer ? 0 : gp.weapon) + bond),
    heal: apply(heroStat(c.heal_per_sec, b.level, g), pp("heal") + (healer ? gp.weapon : 0) + bond),
    range10:
      Math.round(Number(c.range_tiles) * 10) +
      (passiveActive && passive?.stat === "range" ? (passive.add_tiles ?? 0) * 10 : 0),
    splash10: apply(Math.round(Number(c.splash_tiles) * 10), pp("splash")),
    speedPct: pp("speed"),
    abilityPowerPct: g * (b.level - 1),
    ability,
    passive,
    passiveActive,
    gearPct: gp,
    bondPct: bond,
  };
}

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
