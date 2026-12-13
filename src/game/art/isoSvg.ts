import { TILE_H, TILE_W } from "../iso";

/**
 * Tiny helper for drawing isometric art as SVG.
 * A drawing covers an n×n footprint. The footprint's bottom corner sits at
 * the bottom-centre of the image, so sprites use origin (0.5, 1).
 */

type P = [number, number];
interface Diamond { top: P; right: P; bottom: P; left: P }
export interface Faces { top: string; left: string; right: string }

const OUTLINE = "rgba(40,24,10,0.28)";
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

export type Texture = "planks" | "stones";

/**
 * Soft painted look: faces get a vertical gradient (light at the top, darker
 * "ambient occlusion" at the base), roofs bow outwards and shade towards the
 * eaves, shadows are blurred, outlines are thin. Every building uses this.
 */
export class IsoSvg {
  readonly n: number;
  readonly W: number;
  readonly H: number;
  private parts: string[] = [];
  private gid = 0;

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

  /** A vertical gradient (top → bottom), returns its url(). */
  grad(top: string, mid: string, bottom: string, midAt = 0.7): string {
    const id = `g${++this.gid}`;
    this.parts.push(
      `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0" stop-color="${top}"/><stop offset="${midAt}" stop-color="${mid}"/><stop offset="1" stop-color="${bottom}"/>` +
        `</linearGradient></defs>`,
    );
    return `url(#${id})`;
  }

  /** Face fill: lighter top, base darkened (ambient occlusion). */
  private faceFill(c: string) {
    return this.grad(shade(c, 0.12), c, shade(c, -0.22), 0.72);
  }

  poly(ps: P[], fill: string, stroke: string | null = OUTLINE, sw = 1) {
    this.parts.push(
      `<polygon points="${pts(ps)}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"` : ""}/>`,
    );
    return this;
  }

  /** Soft drop shadow + contact shadow under the building (blurred, a little to the right). */
  shadow(s = 0.96, opacity = 0.22) {
    const d = this.diamond(s * 1.05, 0, this.W * 0.03, 2);
    const id = `s${++this.gid}`;
    const rx = (d.right[0] - d.left[0]) / 2, ry = (d.bottom[1] - d.top[1]) / 2;
    this.parts.push(
      `<defs><radialGradient id="${id}"><stop offset="0.55" stop-color="#1a2e05" stop-opacity="${opacity}"/>` +
        `<stop offset="1" stop-color="#1a2e05" stop-opacity="0"/></radialGradient></defs>` +
        `<ellipse cx="${f1(this.cx + this.W * 0.03)}" cy="${f1(this.cy + 2)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="url(#${id})"/>`,
    );
    return this;
  }

  /** Flat diamond (a floor / plate). */
  plate(s: number, z: number, fill: string, dx = 0, dy = 0) {
    const d = this.diamond(s, z, dx, dy);
    return this.poly([d.top, d.right, d.bottom, d.left], this.grad(shade(fill, 0.1), fill, shade(fill, -0.08), 0.6));
  }

  /** A box: square footprint s, standing on z, h tall. */
  box(s: number, z: number, h: number, c: Faces, dx = 0, dy = 0, tex?: Texture) {
    const b = this.diamond(s, z, dx, dy);
    const t = this.diamond(s, z + h, dx, dy);
    this.poly([b.left, b.bottom, t.bottom, t.left], this.faceFill(c.left));
    this.poly([b.bottom, b.right, t.right, t.bottom], this.faceFill(c.right));
    this.poly([t.top, t.right, t.bottom, t.left], this.grad(shade(c.top, 0.14), c.top, shade(c.top, -0.04), 0.6));
    // soft highlight on the top front edges
    this.parts.push(
      `<polyline points="${pts([t.left, t.bottom, t.right])}" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="1.2" stroke-linejoin="round"/>`,
    );
    if (tex && h >= 6) {
      const L = this.faceLen(s);
      const inner = tex === "planks" ? planks(L, h) : stones(L, h);
      this.onFace("left", s, z, inner, dx, dy);
      this.onFace("right", s, z, inner, dx, dy);
    }
    return this;
  }

  /** A four-sided pyramid roof. */
  /** A four-sided roof whose ridges bow outwards a little (rounded, soft look). */
  pyramid(s: number, z: number, h: number, left: string, right: string, dx = 0, dy = 0) {
    const b = this.diamond(s, z, dx, dy);
    const apex: P = [this.cx + dx, this.cy - z - h + dy];
    const bow = (a: P, c: P, out: number): string => {
      // quadratic control point pushed away from the face centre
      const mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2;
      return `Q${f1(mx + out)},${f1(my - Math.abs(out) * 0.35)} ${f1(c[0])},${f1(c[1])}`;
    };
    const k = Math.max(2, s * this.W * 0.035);
    const face = (p0: P, p1: P, fill: string, o0: number, o1: number) =>
      this.parts.push(
        `<path d="M${f1(p0[0])},${f1(p0[1])} L${f1(p1[0])},${f1(p1[1])} ${bow(p1, apex, o1)} ${bow(apex, p0, o0)} Z" ` +
          `fill="${this.grad(shade(fill, 0.18), fill, shade(fill, -0.12), 0.55)}" stroke="${OUTLINE}" stroke-width="1" stroke-linejoin="round"/>`,
      );
    face(b.left, b.bottom, left, -k, 0);
    face(b.bottom, b.right, right, 0, k);
    // eaves shadow + ridge highlight
    this.parts.push(
      `<polyline points="${pts([b.left, b.bottom, b.right])}" fill="none" stroke="rgba(0,0,0,0.22)" stroke-width="2.5" stroke-linejoin="round"/>` +
        `<line x1="${f1(b.bottom[0])}" y1="${f1(b.bottom[1])}" x2="${f1(apex[0])}" y2="${f1(apex[1])}" stroke="rgba(255,255,255,0.4)" stroke-width="1.5" stroke-linecap="round"/>`,
    );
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

/** Wood planks across a wall (x along, y up). */
function planks(L: number, h: number): string {
  let out = "";
  for (let y = 5; y < h - 1; y += 6) out += `<line x1="1" y1="${y}" x2="${f1(L - 1)}" y2="${y}" stroke="rgba(60,30,10,0.28)" stroke-width="1"/>`;
  for (let x = L * 0.3; x < L; x += L * 0.37) out += `<circle cx="${f1(x)}" cy="${f1(h * 0.5)}" r="0.9" fill="rgba(60,30,10,0.4)"/>`;
  return out;
}

/** Rounded stones in offset rows. */
function stones(L: number, h: number): string {
  let out = "";
  const rowH = 6;
  for (let r = 0, y = 1; y + rowH <= h; r++, y += rowH) {
    const w = 11;
    for (let x = r % 2 ? -w / 2 : 0; x < L; x += w) {
      const x0 = Math.max(0.5, x + 0.6), x1 = Math.min(L - 0.5, x + w - 0.6);
      if (x1 - x0 < 3) continue;
      out += `<rect x="${f1(x0)}" y="${f1(y + 0.6)}" width="${f1(x1 - x0)}" height="${rowH - 1.2}" rx="2" fill="rgba(255,255,255,0.08)" stroke="rgba(40,30,20,0.22)" stroke-width="0.8"/>`;
    }
  }
  return out;
}
