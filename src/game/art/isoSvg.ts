import { TILE_H, TILE_W } from "../iso";

/**
 * Tiny helper for drawing isometric art as SVG.
 * A drawing covers an n×n footprint. The footprint's bottom corner sits at
 * the bottom-centre of the image, so sprites use origin (0.5, 1).
 */

type P = [number, number];
interface Diamond { top: P; right: P; bottom: P; left: P }
export interface Faces { top: string; left: string; right: string }

const OUTLINE = "rgba(40,24,10,0.45)";
const f1 = (n: number) => Math.round(n * 10) / 10;
const pts = (ps: P[]) => ps.map(([x, y]) => `${f1(x)},${f1(y)}`).join(" ");

/** Lighten (amt > 0) or darken (amt < 0) a #rrggbb colour. */
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    amt < 0 ? Math.round(c * (1 + amt)) : Math.round(c + (255 - c) * amt),
  );
  return "#" + ch.map((c) => c.toString(16).padStart(2, "0")).join("");
}

/** Top/left/right face colours from one base colour. */
export const facesOf = (base: string): Faces => ({
  top: shade(base, 0.12),
  left: shade(base, -0.08),
  right: shade(base, -0.28),
});

export class IsoSvg {
  readonly n: number;
  readonly W: number;
  readonly H: number;
  private parts: string[] = [];

  constructor(n: number, extraHeight: number) {
    this.n = n;
    this.W = n * TILE_W;
    this.H = n * TILE_H + extraHeight;
  }

  get cx() { return this.W / 2; }
  get cy() { return this.H - (this.n * TILE_H) / 2; }

  /** Diamond at scale s (1 = full footprint), elevation z, offset (dx, dy) px. */
  diamond(s: number, z: number, dx = 0, dy = 0): Diamond {
    const hw = (s * this.W) / 2;
    const hh = (s * this.n * TILE_H) / 2;
    const cx = this.cx + dx;
    const cy = this.cy - z + dy;
    return { top: [cx, cy - hh], right: [cx + hw, cy], bottom: [cx, cy + hh], left: [cx - hw, cy] };
  }

  raw(svg: string) { this.parts.push(svg); return this; }

  poly(ps: P[], fill: string, stroke: string | null = OUTLINE, sw = 1.5) {
    this.parts.push(
      `<polygon points="${pts(ps)}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"` : ""}/>`,
    );
    return this;
  }

  shadow(s = 0.96, opacity = 0.18) {
    const d = this.diamond(s, 0);
    return this.poly([d.top, d.right, d.bottom, d.left], `rgba(0,0,0,${opacity})`, null);
  }

  /** Flat diamond (a floor / plate). */
  plate(s: number, z: number, fill: string, dx = 0, dy = 0) {
    const d = this.diamond(s, z, dx, dy);
    return this.poly([d.top, d.right, d.bottom, d.left], fill);
  }

  /** A box: square footprint s, standing on z, h tall. */
  box(s: number, z: number, h: number, c: Faces, dx = 0, dy = 0) {
    const b = this.diamond(s, z, dx, dy);
    const t = this.diamond(s, z + h, dx, dy);
    this.poly([b.left, b.bottom, t.bottom, t.left], c.left);
    this.poly([b.bottom, b.right, t.right, t.bottom], c.right);
    this.poly([t.top, t.right, t.bottom, t.left], c.top);
    return this;
  }

  /** A four-sided pyramid roof. */
  pyramid(s: number, z: number, h: number, left: string, right: string, dx = 0, dy = 0) {
    const b = this.diamond(s, z, dx, dy);
    const apex: P = [this.cx + dx, this.cy - z - h + dy];
    this.poly([b.left, b.bottom, apex], left);
    this.poly([b.bottom, b.right, apex], right);
    return this;
  }

  /** Apex point of a pyramid (for flags etc.). */
  apex(z: number, h: number, dx = 0, dy = 0): P {
    return [this.cx + dx, this.cy - z - h + dy];
  }

  /**
   * Draw `inner` SVG onto the left or right wall of a box. Inside, x runs
   * along the wall in px (0 = left end) and y runs UP from the wall's base.
   */
  onFace(face: "left" | "right", s: number, z: number, inner: string, dx = 0, dy = 0) {
    const b = this.diamond(s, z, dx, dy);
    const [o, e] = face === "left" ? [b.left, b.bottom] : [b.bottom, b.right];
    const ux = e[0] - o[0];
    const uy = e[1] - o[1];
    const len = Math.hypot(ux, uy);
    this.parts.push(
      `<g transform="matrix(${(ux / len).toFixed(4)},${(uy / len).toFixed(4)},0,-1,${f1(o[0])},${f1(o[1])})">${inner}</g>`,
    );
    return this;
  }

  /** Length of a wall at scale s (for placing things with onFace). */
  faceLen(s: number) {
    return Math.hypot((s * this.W) / 2, (s * this.n * TILE_H) / 2);
  }

  toString() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.W}" height="${this.H}" viewBox="0 0 ${this.W} ${this.H}">${this.parts.join("")}</svg>`;
  }
}
