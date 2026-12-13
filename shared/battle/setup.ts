/**
 * Turns a battle snapshot (as start_battle stores it) into an engine setup.
 * Plain data in, plain data out, so the browser and the Edge Function build
 * exactly the same battle.
 */
import type { BattleSetup, HeroSetup, Speed, TroopTarget } from "./types.ts";

export interface SnapBuilding {
  id: string;
  type: string;
  level: number;
  x: number;
  y: number;
  size: number;
  hp: number;
  damage: number;
  range_tiles: number;
  splash_tiles: number | string;
}
export interface SnapTroop {
  id: string;
  count: number;
  hp: number;
  dps: number;
  range_tiles: number | string;
  splash_tiles: number | string;
  wall_damage_x: number;
  speed: Speed;
  target_pref: TroopTarget;
  explodes: boolean;
}
export interface Snapshot {
  seed: number;
  grid: number;
  buildings: SnapBuilding[];
  walls: { level: number; hp: number; rings: { points: [number, number][] }[] };
  troops: SnapTroop[];
}

/** Tiles × 10 as an integer ("1.5" → 15). */
export const t10 = (v: number | string) => Math.round(Number(v) * 10);

/** Every tile on the outline of a ring (axis-aligned edges). */
export function ringTiles(points: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
    for (let k = 0; k <= n; k++) {
      const x = x0 + dx * k, y = y0 + dy * k;
      if (!seen.has(`${x},${y}`)) {
        seen.add(`${x},${y}`);
        out.push([x, y]);
      }
    }
  }
  return out;
}

export function buildSetup(s: Snapshot, heroes: HeroSetup[]): BattleSetup {
  const tiles: [number, number][] = [];
  const seen = new Set<string>();
  for (const r of s.walls.rings) {
    for (const t of ringTiles(r.points)) {
      if (!seen.has(`${t[0]},${t[1]}`)) {
        seen.add(`${t[0]},${t[1]}`);
        tiles.push(t);
      }
    }
  }
  return {
    seed: s.seed >>> 0,
    grid: s.grid,
    buildings: s.buildings
      .filter((b) => b.type !== "walls" && b.level > 0)
      .map((b) => ({
        id: b.id, type: b.type, level: b.level, x: b.x, y: b.y, size: b.size, hp: b.hp,
        damage: b.damage, range10: t10(b.range_tiles), splash10: t10(b.splash_tiles),
      })),
    walls: { level: s.walls.level, hp: s.walls.hp, tiles: s.walls.level > 0 ? tiles : [] },
    troops: s.troops
      .filter((t) => t.count > 0)
      .map((t) => ({
        id: t.id, count: t.count, hp: t.hp, dps: t.dps, range10: t10(t.range_tiles), splash10: t10(t.splash_tiles),
        wallX: t.wall_damage_x, speed: t.speed, target: t.target_pref, explodes: t.explodes,
      })),
    heroes,
  };
}
