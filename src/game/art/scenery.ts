import { TILE_H, TILE_W } from "../iso";
import { shade } from "./isoSvg";

/** Ground tiles and decorations, all drawn in code. */

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

const diamond = (fill: string, stroke: string) =>
  `<polygon points="${TILE_W / 2},0 ${TILE_W},${TILE_H / 2} ${TILE_W / 2},${TILE_H} 0,${TILE_H / 2}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;

export const GRASS_COLORS = ["#7cc243", "#76bb3e", "#82c84a"];

export function grassTileSvg(variant: number): string {
  const base = GRASS_COLORS[variant % GRASS_COLORS.length];
  const tufts =
    variant % 3 === 1
      ? `<path d="M22 14 l2 -5 l2 5 M40 20 l2 -4 l2 4" stroke="${shade(base, -0.25)}" stroke-width="1.5" fill="none"/>`
      : "";
  return svg(TILE_W, TILE_H, diamond(base, shade(base, -0.08)) + tufts);
}

export function pathTileSvg(): string {
  return svg(TILE_W, TILE_H, diamond("#d6b27a", "#c49a5c"));
}

export function treeSvg(variant: number): string {
  const greens = ["#2f9e44", "#37b24d", "#2b8a3e"];
  const g = greens[variant % greens.length];
  return svg(
    56, 84,
    `<ellipse cx="28" cy="78" rx="18" ry="6" fill="rgba(0,0,0,0.18)"/>` +
      `<rect x="24" y="52" width="8" height="26" rx="3" fill="#8b5a2b" stroke="rgba(40,24,10,0.45)"/>` +
      `<circle cx="18" cy="44" r="14" fill="${shade(g, -0.12)}" stroke="rgba(20,40,20,0.4)"/>` +
      `<circle cx="38" cy="42" r="14" fill="${shade(g, -0.18)}" stroke="rgba(20,40,20,0.4)"/>` +
      `<circle cx="28" cy="28" r="18" fill="${g}" stroke="rgba(20,40,20,0.4)"/>` +
      `<circle cx="22" cy="22" r="6" fill="${shade(g, 0.25)}" opacity="0.6"/>`,
  );
}

export function rockSvg(): string {
  return svg(
    40, 28,
    `<ellipse cx="20" cy="23" rx="16" ry="5" fill="rgba(0,0,0,0.15)"/>` +
      `<path d="M6 22 L10 10 L20 5 L31 9 L35 21 Z" fill="#a8a29e" stroke="rgba(40,24,10,0.45)" stroke-width="1.5"/>` +
      `<path d="M20 5 L22 14 L35 21" fill="none" stroke="#78716c" stroke-width="1.5"/>`,
  );
}

export function bushSvg(): string {
  return svg(
    40, 30,
    `<ellipse cx="20" cy="26" rx="15" ry="4" fill="rgba(0,0,0,0.15)"/>` +
      `<circle cx="13" cy="18" r="8" fill="#2f9e44" stroke="rgba(20,40,20,0.4)"/>` +
      `<circle cx="27" cy="18" r="8" fill="#2b8a3e" stroke="rgba(20,40,20,0.4)"/>` +
      `<circle cx="20" cy="13" r="9" fill="#40c057" stroke="rgba(20,40,20,0.4)"/>`,
  );
}

/** Pond / stream water tile (variant shifts the ripple so water doesn't look tiled). */
export function waterTileSvg(variant: number): string {
  const ripple = variant % 2
    ? `<path d="M18 13 q5 -3 10 0 M34 20 q5 -3 10 0" stroke="#bfe6ff" stroke-width="1.6" fill="none" opacity="0.8"/>`
    : `<path d="M26 11 q5 -3 10 0 M20 21 q4 -2 8 0" stroke="#bfe6ff" stroke-width="1.6" fill="none" opacity="0.8"/>`;
  return svg(TILE_W, TILE_H, diamond("#4aa8e8", "#3b95d4") + ripple);
}

/** Sandy shore tile around water. */
export function shoreTileSvg(): string {
  return svg(TILE_W, TILE_H, diamond("#e3cf94", "#d4bd7d"));
}

export const FLOWER_COLORS = ["#f472b6", "#facc15", "#ffffff", "#c084fc", "#fb923c"];

/** A flat patch of little flowers that sits on a grass tile. */
export function flowersSvg(variant: number): string {
  const c1 = FLOWER_COLORS[variant % FLOWER_COLORS.length];
  const c2 = FLOWER_COLORS[(variant + 2) % FLOWER_COLORS.length];
  const dots: [number, number, string][] = [
    [20, 12, c1], [30, 9, c2], [40, 13, c1], [26, 18, c2], [36, 19, c1], [46, 17, c2], [16, 17, c2], [32, 24, c1],
  ];
  return svg(
    TILE_W, TILE_H,
    dots.map(([x, y, c]) =>
      `<circle cx="${x}" cy="${y}" r="2.6" fill="${c}" stroke="rgba(60,40,20,0.35)" stroke-width="0.6"/>` +
      `<circle cx="${x}" cy="${y}" r="0.9" fill="#a16207"/>`).join(""),
  );
}

/** A little builder (hard hat, vest), seen from the front; the hammer is a separate sprite. */
export function builderSvg(): string {
  const o = `stroke="#1f2937" stroke-width="1.6" stroke-linejoin="round"`;
  return svg(
    32, 44,
    `<ellipse cx="16" cy="41" rx="9" ry="2.5" fill="rgba(0,0,0,0.25)"/>` +
      `<rect x="10" y="30" width="5" height="10" rx="2" fill="#1e3a8a" ${o}/>` +
      `<rect x="17" y="30" width="5" height="10" rx="2" fill="#1e3a8a" ${o}/>` +
      `<rect x="7" y="18" width="18" height="15" rx="5" fill="#f97316" ${o}/>` +
      `<rect x="13" y="18" width="2" height="15" fill="#fde047"/><rect x="17" y="18" width="2" height="15" fill="#fde047"/>` +
      `<circle cx="16" cy="12" r="7.5" fill="#f2c29b" ${o}/>` +
      `<path d="M7.5 11 a8.5 8 0 0 1 17 0 z" fill="#facc15" ${o}/>` +
      `<rect x="6" y="10" width="20" height="2.5" rx="1" fill="#eab308"/>` +
      `<circle cx="13.5" cy="13.5" r="1" fill="#1f2937"/><circle cx="18.5" cy="13.5" r="1" fill="#1f2937"/>`,
  );
}

/** The builder's hammer; rotate it around its handle end (origin 0.5, 1). */
export function hammerSvg(): string {
  return svg(
    16, 22,
    `<rect x="6.5" y="6" width="3" height="16" rx="1.2" fill="#92400e" stroke="#1f2937" stroke-width="1"/>` +
      `<rect x="1" y="1" width="14" height="6" rx="1.5" fill="#6b7280" stroke="#1f2937" stroke-width="1.2"/>`,
  );
}

/** Soft dust puff (particles). */
export function dustSvg(): string {
  return svg(16, 16, `<circle cx="8" cy="8" r="7" fill="#e7d3b0"/>`);
}

/** Four-pointed sparkle (level-up burst). */
export function sparkleSvg(): string {
  return svg(20, 20, `<path d="M10 0 L12.5 7.5 L20 10 L12.5 12.5 L10 20 L7.5 12.5 L0 10 L7.5 7.5 Z" fill="#fde047" stroke="#f59e0b" stroke-width="1"/>`);
}
