/**
 * Tile grid + A* for the battle engine. Integer costs (straight 10, diagonal
 * 14), a binary heap with an insertion counter as tie-break, so the same map
 * always gives the same path.
 */
import { SUB } from "./math.ts";

const DIRS: [number, number, number][] = [
  [1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10],
  [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14],
];

export class Grid {
  readonly n: number;
  readonly off: number;
  readonly size: number;

  /** n × n tiles; tile coordinates run from `off` to `off + n - 1`. */
  constructor(n: number, off: number) {
    this.n = n;
    this.off = off;
    this.size = n * n;
  }

  key(x: number, y: number) {
    const i = x - this.off, j = y - this.off;
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }

  xy(k: number): [number, number] {
    return [(k % this.n) + this.off, Math.floor(k / this.n) + this.off];
  }

  /** Centre of a tile in sub-tiles. */
  center(k: number): [number, number] {
    const [x, y] = this.xy(k);
    return [x * SUB + SUB / 2, y * SUB + SUB / 2];
  }

  /** Chebyshev distance between two tiles. */
  distTile(a: number, b: number) {
    if (a < 0 || b < 0) return Infinity;
    const [ax, ay] = this.xy(a), [bx, by] = this.xy(b);
    return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
  }

  /**
   * Cheapest path from `start` to any tile where `goal(k)` is true.
   * `cost(k)` returns the extra cost of entering k, or -1 when k is blocked.
   * Returns the tiles to walk (start excluded), [] if already there, null if unreachable.
   */
  route(start: number, goal: (k: number) => boolean, cost: (k: number) => number, maxNodes = 4000): number[] | null {
    if (start < 0) return null;
    if (goal(start)) return [];
    const g = new Int32Array(this.size).fill(-1);
    const from = new Int32Array(this.size).fill(-1);
    const closed = new Uint8Array(this.size);
    const heap = new Heap();
    let order = 0;
    g[start] = 0;
    heap.push(0, order++, start);
    let seen = 0;
    while (heap.length) {
      const k = heap.pop();
      if (closed[k]) continue;
      closed[k] = 1;
      if (k !== start && goal(k)) {
        const path: number[] = [];
        for (let c = k; c !== start; c = from[c]) path.push(c);
        return path.reverse();
      }
      if (++seen > maxNodes) break;
      const [x, y] = this.xy(k);
      for (const [dx, dy, step] of DIRS) {
        const nk = this.key(x + dx, y + dy);
        if (nk < 0 || closed[nk]) continue;
        const c = cost(nk);
        if (c < 0) continue;
        // no cutting corners past blocked tiles
        if (dx !== 0 && dy !== 0) {
          const a = this.key(x + dx, y), b = this.key(x, y + dy);
          if (a < 0 || b < 0 || cost(a) !== 0 || cost(b) !== 0) continue;
        }
        const ng = g[k] + step + c;
        if (g[nk] >= 0 && ng >= g[nk]) continue;
        g[nk] = ng;
        from[nk] = k;
        heap.push(ng, order++, nk);
      }
    }
    return null;
  }
}

/** Min-heap of (cost, order, value). Dijkstra-style: no heuristic, goals are sets. */
class Heap {
  private c: number[] = [];
  private o: number[] = [];
  private v: number[] = [];
  get length() {
    return this.v.length;
  }
  private less(i: number, j: number) {
    return this.c[i] < this.c[j] || (this.c[i] === this.c[j] && this.o[i] < this.o[j]);
  }
  private swap(i: number, j: number) {
    [this.c[i], this.c[j]] = [this.c[j], this.c[i]];
    [this.o[i], this.o[j]] = [this.o[j], this.o[i]];
    [this.v[i], this.v[j]] = [this.v[j], this.v[i]];
  }
  push(cost: number, order: number, value: number) {
    this.c.push(cost);
    this.o.push(order);
    this.v.push(value);
    let i = this.v.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop() {
    const top = this.v[0];
    const last = this.v.length - 1;
    this.swap(0, last);
    this.c.pop();
    this.o.pop();
    this.v.pop();
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < this.v.length && this.less(l, m)) m = l;
      if (r < this.v.length && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return top;
  }
}
