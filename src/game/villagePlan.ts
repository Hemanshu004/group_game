import type { VillageLayout } from "@/lib/game/types";
import { pathTiles, wallTiles } from "@/lib/game/buildings";
import { VILLAGE_GRID } from "./iso";
import { mulberry32 } from "./rng";

/**
 * Everything about the village's ground, decided once from the (shared) layout:
 * paths, a pond, flower patches, rock clusters, trees, and where the village
 * chief and the Hero Hall heroes stand. Every village uses the same layout and
 * the same scenery (fixed seed); decorations stay outside the walls.
 */

export const BORDER = 4; // decorative ground beyond the build grid

export type Cell = [number, number];
/** A standing spot: x, y and the tile sum (x + y) it must draw in front of (0 = none). */
export type Spot = [number, number, number];

export interface VillagePlan {
  key: string;
  paths: Set<string>;
  water: Set<string>;
  shore: Set<string>;
  flowers: [number, number, number][]; // x, y, variant
  rocks: Cell[]; // positions (fractional)
  trees: [number, number, "tree" | "bush", number][]; // x, y, kind, variant
  /** Where the owner's character (the village chief) stands, next to the Town Hall. */
  chief: Spot | null;
  /** Spots in front of the Hero Hall for owned heroes. */
  hall: Spot[];
  /** Builder huts (tile of the hut's footprint top corner, 2×2 drawn as one sprite). */
  huts: Cell[];
}

/** Candidate builder hut spots (outside the walls, near the road), first ones used first. */
const HUT_SPOTS: Cell[] = [[23, 20], [26, 21], [25, 24], [20, 26], [-3, 18]];

const k = (x: number, y: number) => `${x},${y}`;

/** FNV-1a: a stable 32-bit seed from a string. */
export function seedOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function planVillage(layout: VillageLayout): VillagePlan {
  const G = VILLAGE_GRID;
  const key = String(seedOf(JSON.stringify(layout)));
  const rand = mulberry32(20261212);
  const ri = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1)); // integer in [a, b]

  // ---- what is taken already
  const blocked = new Set<string>(); // building footprints (built or not)
  const foot = new Map<number, { x: number; y: number; size: number; type: string }>();
  for (const s of layout.slots) {
    if (s.type === "walls") continue;
    foot.set(s.slot, s);
    for (let x = s.x; x < s.x + s.size; x++) for (let y = s.y; y < s.y + s.size; y++) blocked.add(k(x, y));
  }
  const walls = new Set<string>();
  for (const r of layout.walls) for (const [x, y] of wallTiles(r)) walls.add(k(x, y));
  const paths = pathTiles(layout.paths ?? []);
  // the walled town (with a 1-tile margin): no scenery in there
  const wallPts = layout.walls.flatMap((r) => r.points ?? []);
  const wx0 = Math.min(...wallPts.map((q) => q[0]), G) - 1, wy0 = Math.min(...wallPts.map((q) => q[1]), G) - 1;
  const wx1 = Math.max(...wallPts.map((q) => q[0]), -1) + 1, wy1 = Math.max(...wallPts.map((q) => q[1]), -1) + 1;
  const inTown = (x: number, y: number) => x >= wx0 && x <= wx1 && y >= wy0 && y <= wy1;

  const inWorld = (x: number, y: number) => x >= -BORDER && y >= -BORDER && x < G + BORDER && y < G + BORDER;
  const solid = (x: number, y: number) => blocked.has(k(x, y)) || walls.has(k(x, y));

  // ---- chief + hero spots (picked first; scenery keeps away from them)
  const taken: Spot[] = [];
  const spotsAround = (f: { x: number; y: number; size: number }, count: number, minGap: number): Spot[] => {
    const cands: { c: Spot; score: number }[] = [];
    const fx = f.x + f.size, fy = f.y + f.size; // front corner
    for (let x = f.x - 2; x <= fx + 1; x++) {
      for (let y = f.y - 2; y <= fy + 1; y++) {
        if (x >= f.x && x < fx && y >= f.y && y < fy) continue;
        if (!inWorld(x, y) || x < -BORDER + 1 || y < -BORDER + 1) continue;
        if (solid(x, y)) continue;
        // never stand right behind a building (it would hide them)
        if (blocked.has(k(x + 1, y)) || blocked.has(k(x, y + 1)) || blocked.has(k(x + 1, y + 1))) continue;
        const front = x >= fx || y >= fy;
        const dist = Math.max(f.x - x, x - (fx - 1), f.y - y, y - (fy - 1), 0);
        const centred = Math.abs(x - y - (fx - fy)) * 0.2;
        // standing along a front face, they must draw over the whole building
        cands.push({ c: [x + 0.5, y + 0.5, front ? fx + fy : 0], score: (front ? 0 : 6) + dist * 2 + centred });
      }
    }
    cands.sort((a, b) => a.score - b.score);
    const out: Spot[] = [];
    for (const { c } of cands) {
      if (out.length >= count) break;
      if ([...taken, ...out].some(([tx, ty]) => Math.hypot(tx - c[0], ty - c[1]) < minGap)) continue;
      out.push(c);
    }
    taken.push(...out);
    return out;
  };

  const th = [...foot.values()].find((f) => f.type === "town_hall");
  const hh = [...foot.values()].find((f) => f.type === "hero_hall");
  const chief = th ? (spotsAround(th, 1, 1)[0] ?? null) : null;
  const hall = hh ? spotsAround(hh, 6, 1.25) : [];
  // obstacles (tappable) and builder huts keep their own ground
  const obst = new Set<string>();
  for (const o of layout.obstacles ?? []) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) obst.add(k(o.x + dx, o.y + dy));
  const huts: Cell[] = [];
  for (const [hx, hy] of HUT_SPOTS) {
    const cells = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => [hx + dx, hy + dy] as Cell);
    if (cells.some(([x, y]) => solid(x, y) || paths.has(k(x, y)) || !inWorld(x, y) || obst.has(k(x, y)))) continue;
    huts.push([hx, hy]);
    for (let x = hx - 1; x <= hx + 2; x++) for (let y = hy - 1; y <= hy + 2; y++) obst.add(k(x, y));
  }
  const nearSpot = (x: number, y: number, r: number) => taken.some(([tx, ty]) => Math.hypot(tx - x - 0.5, ty - y - 0.5) < r);

  // ---- water: a pond, or a stream along one side of the island
  const water = new Set<string>();
  const shore = new Set<string>();
  const free = (x: number, y: number) =>
    inWorld(x, y) && !inTown(x, y) && !solid(x, y) && !obst.has(k(x, y)) && !paths.has(k(x, y)) && !water.has(k(x, y)) && !nearSpot(x, y, 1.6);
  {
    for (let tries = 0; tries < 60; tries++) {
      const cx = ri(-BORDER + 2, G + BORDER - 3), cy = ri(-BORDER + 2, G + BORDER - 3);
      const rx = 1.3 + rand() * 1.2, ry = 1.1 + rand() * 1.0;
      const tiles: Cell[] = [], rim: Cell[] = [];
      for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
        for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
          const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (d <= 1) tiles.push([x, y]);
          else if (d <= 1.9) rim.push([x, y]);
        }
      }
      if (tiles.length < 4 || !tiles.every(([x, y]) => free(x, y)) || !rim.every(([x, y]) => !solid(x, y))) continue;
      tiles.forEach(([x, y]) => water.add(k(x, y)));
      rim.forEach(([x, y]) => inWorld(x, y) && !paths.has(k(x, y)) && shore.add(k(x, y)));
      break;
    }
  }

  // ---- flowers, rock clusters, trees
  const used = new Set<string>();
  const place = (x: number, y: number) => {
    if (!free(x, y) || shore.has(k(x, y)) || used.has(k(x, y))) return false;
    used.add(k(x, y));
    return true;
  };

  const flowers: [number, number, number][] = [];
  for (let i = 0, n = ri(10, 18); i < 200 && flowers.length < n; i++) {
    const x = ri(-BORDER, G + BORDER - 1), y = ri(-BORDER, G + BORDER - 1);
    if (place(x, y)) flowers.push([x, y, ri(0, 4)]);
  }

  const rocks: Cell[] = [];
  for (let c = 0, n = ri(3, 5); c < n; c++) {
    for (let tries = 0; tries < 30; tries++) {
      const x = ri(-BORDER, G + BORDER - 1), y = ri(-BORDER, G + BORDER - 1);
      if (!place(x, y)) continue;
      rocks.push([x + 0.5, y + 0.5]);
      for (let j = 0, m = ri(1, 3); j < m; j++) {
        const nx = x + ri(-1, 1), ny = y + ri(-1, 1);
        if (place(nx, ny)) rocks.push([nx + 0.3 + rand() * 0.4, ny + 0.3 + rand() * 0.4]);
      }
      break;
    }
  }

  // trees and bushes outside the walls, never right in front of a building
  const trees: [number, number, "tree" | "bush", number][] = [];
  for (let i = 0, n = 46; i < n * 6 && trees.length < n; i++) {
    const x = ri(-BORDER, G + BORDER - 1), y = ri(-BORDER, G + BORDER - 1);
    const hides = [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [2, 2], [2, 0], [0, 2]].some(([dx, dy]) => solid(x - dx, y - dy));
    if (hides) continue;
    // the front edges stay lighter (bushes), the back is a forest
    const front = x + y > G + 6;
    if (!place(x, y)) continue;
    trees.push([x + 0.2 + rand() * 0.6, y + 0.2 + rand() * 0.6, front && rand() < 0.6 ? "bush" : "tree", ri(0, 2)]);
  }

  return { key, paths, water, shore, flowers, rocks, trees, chief, hall, huts };
}
