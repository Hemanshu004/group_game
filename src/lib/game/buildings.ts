import type { BuildingType } from "./types";

export const BUILDING_INFO: Record<BuildingType, { name: string; blurb: string }> = {
  town_hall:  { name: "Town Hall",  blurb: "The heart of your village. Its level unlocks new buildings and higher levels." },
  gold_mine:  { name: "Gold Mine",  blurb: "Digs up gold over time. Tap it to collect before it fills up." },
  gold_vault: { name: "Gold Vault", blurb: "Raises how much gold you can hold, and protects part of it from raids." },
  cannon:     { name: "Cannon",     blurb: "Ground defense. Fires at attackers that come close." },
  hero_hall:  { name: "Hero Hall",  blurb: "Trains your heroes. Its level is the highest level any hero can reach (max Town Hall + 2)." },
  barracks:   { name: "Barracks",   blurb: "Trains troops with gold. Higher levels unlock new troops." },
  army_camp:  { name: "Army Camp",  blurb: "Houses your trained troops. More levels, more room." },
  voice_studio: { name: "Voice Tower", blurb: "Every hero's voice pack: tap the tower to listen. Its level unlocks voice slots and effects." },
  archer_tower: { name: "Archer Tower", blurb: "Ranged defense. Shoots attackers from far away." },
  bomb_tower: { name: "Bomb Tower", blurb: "Splash defense. Its bombs hit every attacker near the blast." },
  walls:      { name: "Walls",      blurb: "Fixed wall rings that slow attackers down. One upgrade raises every segment." },
};

/** Phase 4 preview: what each Voice Studio level unlocks. */
export const VOICE_STUDIO_UNLOCKS: { slot: string; effect: string }[] = [
  { slot: "Battle cry", effect: "Deep" },
  { slot: "Victory", effect: "Chipmunk" },
  { slot: "Defeat", effect: "Robot" },
  { slot: "Ability shout", effect: "Echo + Megaphone" },
  { slot: "Taunt", effect: "Giant" },
];

/** Every tile on a wall ring's outline (walks each axis-aligned edge). */
export function wallTiles(r: { points?: [number, number][]; x0?: number; y0?: number; x1?: number; y1?: number }): [number, number][] {
  const out: [number, number][] = [];
  const seen = new Set<string>();
  // (before the unique-villages migration, rings were plain rectangles)
  const pts: [number, number][] =
    r.points ?? [[r.x0 ?? 0, r.y0 ?? 0], [r.x1 ?? 0, r.y0 ?? 0], [r.x1 ?? 0, r.y1 ?? 0], [r.x0 ?? 0, r.y1 ?? 0]];
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
    for (let k = 0; k <= n; k++) {
      const t: [number, number] = [x0 + dx * k, y0 + dy * k];
      const key = `${t[0]},${t[1]}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(t);
      }
    }
  }
  return out;
}

/** Every tile of the layout's paths (2 tiles wide), as "x,y" keys. */
export function pathTiles(paths: [number, number][][]): Set<string> {
  const out = new Set<string>();
  for (const pl of paths) {
    for (let i = 0; i + 1 < pl.length; i++) {
      const [x0, y0] = pl[i];
      const [x1, y1] = pl[i + 1];
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
      for (let k = 0; k <= n; k++) {
        for (const w of [0, 1]) out.add(`${x0 + dx * k + (dy ? w : 0)},${y0 + dy * k + (dx ? w : 0)}`);
      }
    }
  }
  return out;
}
