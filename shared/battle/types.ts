/**
 * Battle engine data shapes. The same setup + inputs always give the same
 * result, in the browser (to play) and in the Edge Function (to verify).
 */

export type Speed = "slow" | "medium" | "fast";
export type TroopTarget = "nearest" | "defenses" | "walls";
export type HeroTarget = "nearest" | "defenses" | "gold" | "groups" | "allies";

/** A defender building (walls are separate). Stats come from building_defs. */
export interface BuildingSetup {
  id: string;
  type: string;
  level: number;
  x: number;
  y: number;
  size: number;
  hp: number;
  /** Defenses: damage per second. */
  damage: number;
  range10: number; // tiles × 10
  splash10: number; // tiles × 10
}

export interface TroopSetup {
  id: string;
  count: number;
  hp: number;
  dps: number;
  range10: number;
  splash10: number;
  wallX: number;
  speed: Speed;
  target: TroopTarget;
  /** Bomber: dies in its blast; dps = blast damage. */
  explodes: boolean;
}

export interface HeroSetup {
  id: string;
  hp: number;
  dps: number;
  heal: number; // healing per second (Kanishka)
  healRange10: number;
  range10: number;
  splash10: number;
  speed: Speed;
  speedPct: number;
  target: HeroTarget;
  /** character_defs.ability with the star upgrades merged in. */
  ability: Record<string, number>;
  /** Ability power bonus in % (+8% per level). */
  powerPct: number;
  /** Ability cooldown in ticks (default 40 s) and first use after the drop (default 5 s). */
  cooldownTicks?: number;
  firstTicks?: number;
  /** Cast the ability by itself whenever it is ready and useful (defending heroes). */
  autoAbility?: boolean;
}

export interface BattleSetup {
  seed: number;
  /** Build grid size (24); the deploy band lies around it. */
  grid: number;
  buildings: BuildingSetup[];
  walls: { level: number; hp: number; tiles: [number, number][] };
  troops: TroopSetup[];
  heroes: HeroSetup[];
  /** The defender's heroes: they wait at the Hero Hall, fight attackers that come near
   *  and cast their abilities by themselves. Missing in battles from before Phase 3C. */
  defenders?: HeroSetup[];
}

export type BattleInput =
  | { t: number; a: "deploy"; kind: "troop" | "hero"; id: string; x: number; y: number }
  | { t: number; a: "ability"; id: string }
  | { t: number; a: "end" };

export interface BattleResult {
  stars: number;
  pct: number;
  thDestroyed: boolean;
  endTick: number;
  /** Troops deployed (they are gone after the battle). */
  used: Record<string, number>;
  heroesUsed: string[];
  /** Extra loot % from Gold Heist. */
  lootBonusPct: number;
  /** Defending heroes that fell. */
  defendersDown: string[];
}

/** Things that happened during a tick, for the renderer (sounds, effects). */
export type BattleEvent =
  | { k: "deploy"; uid: number }
  | { k: "swing"; uid: number; bid: number }
  | { k: "shot"; pid: number }
  | { k: "hitUnit"; uid: number; dmg: number }
  | { k: "hitBld"; bid: number; dmg: number }
  | { k: "heal"; uid: number; amt: number }
  | { k: "unitDie"; uid: number }
  | { k: "bldDown"; bid: number }
  | { k: "boom"; x: number; y: number; r: number; big: boolean }
  | { k: "ability"; uid: number; name: string; x: number; y: number; r: number; bids: number[]; uids?: number[] }
  | { k: "meteorWarn"; x: number; y: number; r: number; at: number }
  | { k: "revive"; uid: number }
  | { k: "star"; stars: number }
  | { k: "end" };
