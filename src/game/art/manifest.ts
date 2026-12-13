import type { BuildingType } from "@/lib/game/types";
import { buildingSvg, wallSegmentSvg } from "./buildings";
import { troopSvg } from "./troops";
import {
  arrowSvg, ballSvg, bombSvg, coinSvg, flameSvg, meteorSvg, orbSvg, rubbleSvg, smokeSvg, tileMarkSvg, tombstoneSvg,
} from "./battle";
import {
  builderHutSvg, builderSvg, bushSvg, deadTreeSvg, dustSvg, mushroomSvg, pennantSvg, snowSvg, villagerSvg, flowersSvg, grassTileSvg, hammerSvg, pathTileSvg, rockSvg, shoreTileSvg, sparkleSvg, treeSvg, waterTileSvg,
} from "./scenery";
import { DEFAULT_THEME, type VillageTheme } from "@/lib/game/themes";

/**
 * ART MANIFEST — the only file that decides what each sprite looks like.
 *
 * Buildings and scenery are original art drawn in code ("svg"); the six
 * characters are image files (public/assets/characters/*.webp). To swap in a licensed
 * pack later (e.g. Kenney CC0), return { kind: "image", url, ... } for that
 * key and add the pack to CREDITS.md. Scenes never draw art themselves.
 *
 * Every sprite's origin is (0.5, 1): bottom-centre sits on the footprint's
 * bottom corner (buildings) or the tile's bottom corner (tiles, decor).
 */

export type ArtEntry =
  | { kind: "svg"; svg: () => string }
  | { kind: "image"; url: string; scale?: number };

export interface ArtRef { key: string; entry: ArtEntry }

const svgArt = (key: string, svg: () => string): ArtRef => ({ key, entry: { kind: "svg", svg } });

export const Art = {
  /** A building in the village owner's colour theme. */
  building: (type: BuildingType, level: number, size: number, theme: VillageTheme = DEFAULT_THEME): ArtRef =>
    svgArt(`b-${type}-${level}-${size}-${theme.id}`, () => buildingSvg(type, level, size, theme).toString()),
  wall: (level: number, theme: VillageTheme = DEFAULT_THEME): ArtRef =>
    svgArt(`wall-${level}-${theme.id}`, () => wallSegmentSvg(level, theme)),
  builder: (): ArtRef => svgArt("builder", builderSvg),
  hammer: (): ArtRef => svgArt("hammer", hammerSvg),
  dust: (): ArtRef => svgArt("dust", dustSvg),
  sparkle: (): ArtRef => svgArt("sparkle", sparkleSvg),
  /** A troop in its owner's village colour. */
  troop: (id: string, theme: VillageTheme = DEFAULT_THEME): ArtRef =>
    svgArt(`troop-${id}-${theme.id}`, () => troopSvg(id, theme)),
  grass: (variant: number): ArtRef => svgArt(`grass-${variant % 3}`, () => grassTileSvg(variant % 3)),
  path: (): ArtRef => svgArt("path", pathTileSvg),
  water: (variant: number): ArtRef => svgArt(`water-${variant % 2}`, () => waterTileSvg(variant % 2)),
  shore: (): ArtRef => svgArt("shore", shoreTileSvg),
  flowers: (variant: number): ArtRef => svgArt(`flowers-${variant % 5}`, () => flowersSvg(variant % 5)),
  tree: (variant: number): ArtRef => svgArt(`tree-${variant % 3}`, () => treeSvg(variant % 3)),
  rock: (): ArtRef => svgArt("rock", rockSvg),
  deadTree: (): ArtRef => svgArt("dead-tree", deadTreeSvg),
  mushroom: (): ArtRef => svgArt("mushroom", mushroomSvg),
  pennant: (color: string): ArtRef => svgArt(`pennant-${color}`, () => pennantSvg(color)),
  villager: (v: number): ArtRef => svgArt(`villager-${v % 5}`, () => villagerSvg(v % 5)),
  builderHut: (theme: VillageTheme = DEFAULT_THEME): ArtRef => svgArt(`builder-hut-${theme.id}`, () => builderHutSvg(theme.roof)),
  snow: (): ArtRef => svgArt("snow", snowSvg),
  bush: (): ArtRef => svgArt("bush", bushSvg),
  // battle
  rubble: (size: number): ArtRef => svgArt(`rubble-${size}`, () => rubbleSvg(size)),
  tombstone: (): ArtRef => svgArt("tombstone", tombstoneSvg),
  arrow: (): ArtRef => svgArt("arrow", arrowSvg),
  ball: (): ArtRef => svgArt("ball", ballSvg),
  bomb: (): ArtRef => svgArt("bomb", bombSvg),
  orb: (): ArtRef => svgArt("orb", orbSvg),
  meteor: (): ArtRef => svgArt("meteor", meteorSvg),
  coin: (): ArtRef => svgArt("coin", coinSvg),
  flame: (): ArtRef => svgArt("flame", flameSvg),
  smoke: (): ArtRef => svgArt("smoke", smokeSvg),
  tileMark: (): ArtRef => svgArt("tile-mark", tileMarkSvg),
  /** Fixed character art from public/assets/characters (512×640). */
  character: (artPath: string): ArtRef => ({
    key: `char-${artPath}`,
    entry: { kind: "image", url: artPath, scale: 1 },
  }),
};
