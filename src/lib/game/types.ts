/** Shapes returned by the Postgres RPCs (see supabase/migrations). */

import type { ProgressionConfig } from "./progression";

export type HeroRole = "warrior" | "tank" | "archer" | "rogue" | "mage" | "healer";
export type BuildingType =
  | "town_hall" | "gold_mine" | "gold_vault" | "cannon" | "hero_hall"
  | "barracks" | "army_camp" | "voice_studio" | "archer_tower" | "bomb_tower" | "walls";

export interface Player {
  id: string;
  display_name: string;
  is_bot: boolean;
  character_id: string | null;
  gold: number;
  trophies: number;
  weekly_trophies: number;
  town_hall_level: number;
  map_spot: number;
  created_at: string;
}

export interface BuildingDef {
  type: BuildingType;
  level: number;
  cost: number;
  build_seconds: number;
  required_th: number;
  hp: number;
  gold_per_hour: number;
  mine_cap: number;
  storage_cap: number;
  protect_pct: number;
  damage: number;
  range_tiles: number;
  capacity: number;
  splash_tiles: number;
}

export interface Building {
  id: string;
  slot: number;
  type: BuildingType;
  level: number;
  upgrade_started_at: string | null;
  upgrade_ends_at: string | null;
  last_collected_at: string;
  mine_available: number;
  grid_x: number;
  grid_y: number;
  size: number;
  current: BuildingDef | null;
  next: BuildingDef | null;
  max_level: number;
}

export interface Village {
  server_now: string;
  player: Player;
  capacity: number;
  builders: number;
  busy_builders: number;
  /** 1 + every upgrade done (buildings, hero levels, heroes unlocked). */
  player_level?: number;
  buildings: Building[];
  /** Wall rings visible at this Town Hall level. */
  wall_rings: WallRing[];
  layout: VillageLayout;
  /** Your army (absent when visiting someone else). */
  army?: Army;
  /** True for a read-only visit. */
  visit?: boolean;
  /** Hero upgrades running now (each keeps a builder busy at the Hero Hall). */
  hero_upgrades?: number;
  /** Cleared obstacles: id → when it grows back (ISO time). */
  cleared_obstacles?: Record<string, string>;
  /** Gold for clearing each kind of obstacle. */
  obstacle_rewards?: Partial<Record<ObstacleKind, number>>;
}

export interface WallRing {
  ring: number;
  unlock_th: number;
  /** Closed outline (axis-aligned corner points); every tile on it is a wall segment. */
  points: [number, number][];
}

/** The one shared village layout: every slot (built or not), wall outline and path. */
export interface VillageLayout {
  /** Polylines of [x, y] tile points; paths are 2 tiles wide. */
  paths: [number, number][][];
  slots: { slot: number; type: BuildingType; unlock_th: number; x: number; y: number; size: number }[];
  walls: WallRing[];
  /** Tappable rocks, bushes, trees… round the village (same for everyone). */
  obstacles?: VillageObstacle[];
}

export type ObstacleKind = "rock" | "tree" | "bush" | "mushroom" | "dead_tree" | "flowers";
export interface VillageObstacle {
  id: number;
  kind: ObstacleKind;
  x: number;
  y: number;
}

/** Top-bar numbers for the signed-in player (my_status RPC). */
export interface MyStatus {
  capacity: number;
  builders: number;
  busy_builders: number;
  player_level: number;
}

export interface TroopDef {
  id: string;
  name: string;
  sort: number;
  color: string;
  description: string;
  housing: number;
  hp: number;
  dps: number;
  range_tiles: number;
  splash_tiles: number;
  wall_damage_x: number;
  speed: "slow" | "medium" | "fast";
  target_pref: "nearest" | "defenses" | "walls";
  cost: number;
  barracks_level: number;
  /** Dies when it attacks (Bomber); dps is then the one-time blast damage. */
  explodes: boolean;
}

export interface Army {
  capacity: number;
  used: number;
  /** Trained troops by id (training is instant). */
  troops: Record<string, number>;
}

/** A row of character_defs: the six fixed characters and their balance numbers. */
export interface CharacterDef {
  id: string;
  name: string;
  role: HeroRole;
  color: string;
  sort: number;
  hp: number;
  dps: number;
  heal_per_sec: number;
  heal_range_tiles: number;
  range_tiles: number;
  splash_tiles: number;
  speed: "slow" | "medium" | "fast";
  target_pref: "nearest" | "defenses" | "gold" | "groups" | "allies";
  ability_name: string;
  ability_desc: string;
  ability: Record<string, number>;
  /** Ability cooldown (default 40 s) and first use after the drop (default 5 s). */
  ability_cooldown_seconds: number;
  ability_first_seconds: number;
  growth_pct: number;
  art_path: string;
}

export interface HeroLevelDef {
  level: number;
  cost: number;
  build_seconds: number;
}

export interface UnlockTier {
  nth: number;
  gold: number;
  royalty_pct: number;
}

/** One card on the Characters screen (get_characters RPC). */
export interface CharacterEntry extends CharacterDef {
  owned: boolean;
  is_mine: boolean;
  level: number | null;
  upgrade_started_at: string | null;
  upgrade_ends_at: string | null;
  next_level: HeroLevelDef | null;
  owner: { name: string; is_bot: boolean } | null;
  stars: number | null;
  shards: number | null;
  /** Chosen skin (null = automatic). */
  skin: string | null;
  /** The skin actually shown right now. */
  effective_skin: string;
  available_skins: string[];
  /** Bond with a friend's hero (null for your own character or a locked one). */
  bond_level: number | null;
  bond_raids: number | null;
}

export type GearSlot = "weapon" | "armour";
export type Rarity = "common" | "rare" | "epic" | "legendary";

export interface Gear {
  id: string;
  slot: GearSlot;
  rarity: Rarity;
  level: number;
  name: string;
  equipped_on: string | null;
  source: string;
  created_at: string;
}

export interface ChestRow {
  id: string;
  kind: string;
  created_at: string;
}

export interface CharactersState {
  server_now: string;
  gold: number;
  town_hall_level: number;
  hero_hall_level: number;
  builders: number;
  busy_builders: number;
  my_character: string;
  next_unlock: UnlockTier | null;
  characters: CharacterEntry[];
  ist_today: string;
  daily_chest_ready: boolean;
  config: ProgressionConfig;
  gear: Gear[];
  chests: ChestRow[];
}

export interface FeedItem {
  id: number;
  kind: string;
  text: string;
  created_at: string;
}
