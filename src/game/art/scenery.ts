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

let uid = 0;
const rg = (id: string, c0: string, c1: string, fx = "35%", fy = "30%") =>
  `<radialGradient id="${id}" fx="${fx}" fy="${fy}"><stop offset="0" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></radialGradient>`;

/** Soft painted tree: round crown with a light side, trunk, soft shadow. */
export function treeSvg(variant: number): string {
  const greens = ["#3fae4f", "#4cbb57", "#349a45"];
  const g = greens[variant % greens.length];
  const id = `t${variant}${++uid}`;
  return svg(
    60, 88,
    `<defs>${rg(id, shade(g, 0.35), shade(g, -0.25))}${rg(id + "b", shade(g, 0.15), shade(g, -0.35))}</defs>` +
      `<ellipse cx="31" cy="81" rx="20" ry="6" fill="rgba(20,50,10,0.25)"/>` +
      `<path d="M26 80 q2 -14 1 -28 h7 q-1 14 2 28 z" fill="#8b5a2b"/><path d="M30 80 q1 -14 0 -28 h4 q-1 14 2 28 z" fill="#6f4520"/>` +
      `<circle cx="18" cy="46" r="14" fill="url(#${id}b)"/>` +
      `<circle cx="42" cy="45" r="14" fill="url(#${id}b)"/>` +
      `<circle cx="30" cy="30" r="20" fill="url(#${id})"/>` +
      `<circle cx="22" cy="23" r="6" fill="#ffffff" opacity="0.18"/>` +
      `<path d="M12 50 q18 10 36 0" fill="none" stroke="rgba(10,40,10,0.18)" stroke-width="3"/>`,
  );
}

export function rockSvg(): string {
  const id = `r${++uid}`;
  return svg(
    44, 32,
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d6d3d1"/><stop offset="1" stop-color="#78716c"/></linearGradient></defs>` +
      `<ellipse cx="22" cy="27" rx="18" ry="5" fill="rgba(20,40,10,0.22)"/>` +
      `<path d="M5 25 Q6 12 13 9 Q20 3 29 7 Q38 10 39 24 Q22 30 5 25 Z" fill="url(#${id})" stroke="rgba(40,30,20,0.25)" stroke-width="1"/>` +
      `<path d="M13 10 Q19 6 26 8" fill="none" stroke="#ffffff" stroke-opacity="0.5" stroke-width="2" stroke-linecap="round"/>` +
      `<path d="M27 9 Q26 17 36 22" fill="none" stroke="rgba(60,50,40,0.25)" stroke-width="1.5"/>`,
  );
}

export function bushSvg(): string {
  const id = `u${++uid}`;
  return svg(
    44, 34,
    `<defs>${rg(id, "#7bd36f", "#2f8a3a")}</defs>` +
      `<ellipse cx="22" cy="29" rx="17" ry="4.5" fill="rgba(20,50,10,0.22)"/>` +
      `<circle cx="13" cy="20" r="9" fill="url(#${id})"/>` +
      `<circle cx="31" cy="20" r="9" fill="url(#${id})"/>` +
      `<circle cx="22" cy="14" r="11" fill="url(#${id})"/>` +
      `<circle cx="18" cy="9" r="1.8" fill="#fca5a5"/><circle cx="28" cy="15" r="1.8" fill="#fca5a5"/><circle cx="12" cy="18" r="1.8" fill="#fca5a5"/>`,
  );
}

/** A leafless, twisty old tree (worth a bit more gold to clear). */
export function deadTreeSvg(): string {
  return svg(
    56, 76,
    `<ellipse cx="28" cy="70" rx="16" ry="5" fill="rgba(20,40,10,0.22)"/>` +
      `<path d="M24 70 q3 -18 -2 -30 q-8 -6 -12 -16 M24 46 q8 -10 18 -12 q6 -6 6 -14 M26 56 q10 -2 16 6 M22 38 q-4 -12 2 -22" ` +
      `fill="none" stroke="#6b4f3a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M24 70 q3 -18 -2 -30" fill="none" stroke="#8a6a50" stroke-width="2" stroke-linecap="round"/>` +
      `<path d="M10 24 l-4 -4 M48 20 l4 -5 M24 16 l-3 -5" stroke="#6b4f3a" stroke-width="3" stroke-linecap="round"/>`,
  );
}

/** A little cluster of red-capped mushrooms. */
export function mushroomSvg(): string {
  const one = (x: number, y: number, r: number) =>
    `<rect x="${x - r * 0.35}" y="${y - r * 0.2}" width="${r * 0.7}" height="${r * 1.1}" rx="${r * 0.3}" fill="#fef3c7" stroke="rgba(60,40,20,0.3)" stroke-width="0.8"/>` +
    `<path d="M${x - r} ${y} a${r} ${r * 0.85} 0 0 1 ${2 * r} 0 z" fill="#ef4444" stroke="rgba(80,20,20,0.35)" stroke-width="0.8"/>` +
    `<circle cx="${x - r * 0.4}" cy="${y - r * 0.4}" r="${r * 0.18}" fill="#fff"/><circle cx="${x + r * 0.3}" cy="${y - r * 0.55}" r="${r * 0.14}" fill="#fff"/>`;
  return svg(40, 30, `<ellipse cx="20" cy="26" rx="14" ry="3.5" fill="rgba(20,40,10,0.2)"/>` + one(13, 18, 7) + one(25, 15, 9) + one(32, 22, 5));
}

/** A waving flag cloth (origin at the pole: 0, 0.5). */
export function pennantSvg(color: string): string {
  return svg(26, 16, `<path d="M1 1 Q13 4 25 8 Q13 12 1 15 Z" fill="${color}" stroke="rgba(40,24,10,0.35)" stroke-width="1"/><path d="M1 3 Q10 5 18 8" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="1.5"/>`);
}

/** Small villager (original chibi), shirt colour by variant. */
export function villagerSvg(variant: number): string {
  const shirts = ["#0ea5e9", "#f59e0b", "#10b981", "#e11d48", "#8b5cf6"];
  const hair = ["#3f2a17", "#111827", "#7c2d12", "#a16207", "#1f2937"];
  const c = shirts[variant % shirts.length], hh = hair[variant % hair.length];
  const o = `stroke="#1f2937" stroke-width="1.4" stroke-linejoin="round"`;
  return svg(
    28, 40,
    `<ellipse cx="14" cy="37" rx="8" ry="2.5" fill="rgba(0,0,0,0.22)"/>` +
      `<rect x="9" y="27" width="4" height="9" rx="2" fill="#475569" ${o}/><rect x="15" y="27" width="4" height="9" rx="2" fill="#475569" ${o}/>` +
      `<rect x="6" y="17" width="16" height="13" rx="5" fill="${c}" ${o}/>` +
      `<circle cx="14" cy="11" r="7" fill="#f2c29b" ${o}/>` +
      `<path d="M7 10 q1 -7 7 -7 q6 0 7 7 q-3 -3 -7 -3 q-4 0 -7 3 z" fill="${hh}"/>` +
      `<circle cx="11.5" cy="12" r="0.9" fill="#1f2937"/><circle cx="16.5" cy="12" r="0.9" fill="#1f2937"/>` +
      (variant % 2 ? `<rect x="19" y="20" width="6" height="6" rx="1" fill="#a16207" ${o}/>` : `<path d="M10 15 q4 2 8 0" stroke="#1f2937" stroke-width="1" fill="none"/>`),
  );
}

/** Builder's hut: a little round-roofed workshop in the village colour. */
export function builderHutSvg(roof: string): string {
  const id = `h${++uid}`;
  return svg(
    72, 70,
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(roof, 0.25)}"/><stop offset="1" stop-color="${shade(roof, -0.2)}"/></linearGradient></defs>` +
      `<ellipse cx="38" cy="62" rx="30" ry="8" fill="rgba(20,40,10,0.22)"/>` +
      `<path d="M14 58 L14 34 L36 46 L36 66 Z" fill="#c2864a" stroke="rgba(40,24,10,0.3)"/>` +
      `<path d="M36 66 L36 46 L60 34 L60 56 Z" fill="#9a6535" stroke="rgba(40,24,10,0.3)"/>` +
      `<path d="M20 61 v-12 a5 5 0 0 1 10 5 v12 z" fill="#4a2e17"/>` +
      `<path d="M8 36 Q22 16 37 8 Q52 16 66 36 Q50 50 36 48 Q22 50 8 36 Z" fill="url(#${id})" stroke="rgba(40,24,10,0.3)"/>` +
      `<path d="M37 8 L36 48" stroke="rgba(255,255,255,0.35)" stroke-width="1.5"/>` +
      `<rect x="48" y="16" width="6" height="12" fill="#78716c"/>` +
      // hammer sign
      `<rect x="44" y="44" width="12" height="9" rx="2" fill="#fde68a" stroke="#78350f"/><path d="M47 51 l5 -5 M49 45 h5" stroke="#374151" stroke-width="1.6"/>`,
  );
}

export function snowSvg(): string {
  return svg(8, 8, `<circle cx="4" cy="4" r="3" fill="#ffffff" opacity="0.9"/>`);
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
