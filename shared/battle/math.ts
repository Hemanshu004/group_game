/**
 * Integer helpers for the deterministic battle engine. Everything in the
 * engine is an integer: positions are in sub-tiles (1 tile = SUB), time is in
 * ticks (TPS per second). No Math.random, no floating-point state.
 */

export const SUB = 100; // sub-tiles per tile
export const TPS = 10; // ticks per second
export const BATTLE_TICKS = 180 * TPS; // 3 minutes

/** floor(sqrt(n)) for a non-negative integer, exact. */
export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** Integer division rounding toward zero. */
export const idiv = (a: number, b: number) => Math.trunc(a / b);

/** Distance between two points (sub-tiles). */
export const dist = (ax: number, ay: number, bx: number, by: number) => isqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** Distance from a point to an axis-aligned rectangle (0 inside). */
export function distToRect(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
  const dy = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
  return isqrt(dx * dx + dy * dy);
}

/** Scale by a percentage with integer maths: v × (100 + pct) / 100. */
export const pct = (v: number, p: number) => idiv(v * (100 + p), 100);

/** Small seeded PRNG (mulberry32) returning integers in [0, 2^32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}
