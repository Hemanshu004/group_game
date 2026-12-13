/**
 * Hero battle stats: level, Lv5 passive, stars (ability upgrades), gear and bond.
 * One integer formula for the Heroes screen, the browser battle and the Edge Function:
 *   stat = levelStat × (100 + passive% + gear% + bond%) / 100
 * Plain data in (character_defs row + hero_progression_config), plain data out.
 */
import { TPS } from "./math.ts";
import type { HeroSetup, HeroTarget, Speed } from "./types.ts";

/** The character_defs columns the battle needs. */
export interface HeroDef {
  id: string;
  role: string;
  hp: number;
  dps: number;
  heal_per_sec: number;
  heal_range_tiles: number | string;
  range_tiles: number | string;
  splash_tiles: number | string;
  speed: Speed;
  target_pref: HeroTarget;
  ability: Record<string, number>;
  ability_cooldown_seconds?: number | null;
  ability_first_seconds?: number | null;
  growth_pct: number;
}

export interface PassiveDef {
  stat: "hp" | "dps" | "heal" | "speed" | "splash" | "range";
  pct?: number;
  add_tiles?: number;
  label: string;
}

/** The hero_progression_config keys the battle needs. */
export interface HeroCfg {
  levels: { passive_level: number };
  passives: Record<string, PassiveDef>;
  star_abilities: Record<string, Record<string, { ability: Record<string, number> }>>;
  gear: { rarities: Record<string, { base_pct: number; pct_per_level: number }> };
  bond: { stat_pct_per_level: number };
}

export interface GearPiece {
  slot: "weapon" | "armour";
  rarity: string;
  level: number;
}

export interface HeroBuild {
  level: number;
  stars: number;
  bondLevel: number | null;
  gear: GearPiece[];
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
  gearPct: Record<"weapon" | "armour", number>;
  bondPct: number;
}

/** Same formula as the SQL hero_stat(): base × (100 + growth × (level − 1)) / 100. */
export function heroStat(base: number, level: number, growthPct = 8): number {
  return Math.floor((base * (100 + growthPct * (level - 1))) / 100);
}

export function gearPct(cfg: Pick<HeroCfg, "gear">, g: Pick<GearPiece, "rarity" | "level">): number {
  const r = cfg.gear.rarities[g.rarity];
  return r ? r.base_pct + r.pct_per_level * (g.level - 1) : 0;
}

export const bondPct = (cfg: Pick<HeroCfg, "bond"> | null | undefined, level: number | null) =>
  cfg && level ? cfg.bond.stat_pct_per_level * (level - 1) : 0;

export function heroStats(c: HeroDef, b: HeroBuild, cfg?: HeroCfg | null): HeroStats {
  const g = c.growth_pct;
  const passive = cfg?.passives[c.id] ?? null;
  const passiveActive = Boolean(passive && cfg && b.level >= cfg.levels.passive_level);
  const pp = (stat: PassiveDef["stat"]) => (passiveActive && passive?.stat === stat ? (passive.pct ?? 0) : 0);

  const gp: Record<"weapon" | "armour", number> = { weapon: 0, armour: 0 };
  if (cfg) for (const it of b.gear) gp[it.slot] += gearPct(cfg, it);
  const bond = bondPct(cfg, b.bondLevel);
  const healer = c.role === "healer";
  const apply = (v: number, p: number) => Math.floor((v * (100 + p)) / 100);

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

/** Default ability timing (character_defs.ability_cooldown_seconds / ability_first_seconds). */
export const ABILITY_COOLDOWN_S = 40;
export const ABILITY_FIRST_S = 5;

/** A hero as the engine wants it. */
export function heroSetup(c: HeroDef, b: HeroBuild, cfg: HeroCfg | null | undefined): HeroSetup {
  const s = heroStats(c, b, cfg);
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
    // seconds → ticks (the engine counts in ticks)
    cooldownTicks: Math.round(Number(c.ability_cooldown_seconds ?? ABILITY_COOLDOWN_S)) * TPS,
    firstTicks: Math.round(Number(c.ability_first_seconds ?? ABILITY_FIRST_S)) * TPS,
  };
}
