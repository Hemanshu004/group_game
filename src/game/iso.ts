/** Isometric grid maths shared by the scenes and the art. */

export const TILE_W = 64;
export const TILE_H = 32;
export const VILLAGE_GRID = 24;

/** Screen position of the TOP corner of tile (x, y). */
export function tileToWorld(x: number, y: number) {
  return { x: ((x - y) * TILE_W) / 2, y: ((x + y) * TILE_H) / 2 };
}

/** Screen position of the BOTTOM corner of an n×n footprint starting at (x, y). */
export function footprintBottom(x: number, y: number, n: number) {
  return tileToWorld(x + n, y + n);
}

/** Screen position of the centre of an n×n footprint. */
export function footprintCenter(x: number, y: number, n: number) {
  return tileToWorld(x + n / 2, y + n / 2);
}
