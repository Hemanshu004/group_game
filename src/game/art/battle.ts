import { TILE_H, TILE_W } from "../iso";

/** Battle art, drawn in code: rubble, tombstones, projectiles, coins, fire. */

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** Rubble pile covering an n×n footprint (origin bottom-centre like the buildings). */
export function rubbleSvg(n: number): string {
  const w = n * TILE_W, h = n * TILE_H + 18;
  const cx = w / 2, cy = h - (n * TILE_H) / 2;
  const rx = w * 0.36, ry = n * TILE_H * 0.36;
  let stones = "";
  const cols = ["#a8a29e", "#78716c", "#8b5a2b", "#d6d3d1", "#57534e"];
  for (let i = 0; i < 9 + n * 3; i++) {
    const a = (i * 137.5 * Math.PI) / 180;
    const r = 0.25 + ((i * 53) % 70) / 100;
    const x = cx + Math.cos(a) * rx * r, y = cy + Math.sin(a) * ry * r - 4;
    const s = 4 + ((i * 7) % 6) * (n / 2);
    stones += `<path d="M${x - s} ${y} L${x - s / 3} ${y - s * 0.8} L${x + s * 0.7} ${y - s / 2} L${x + s} ${y + s / 3} L${x} ${y + s / 2} Z" fill="${cols[i % cols.length]}" stroke="rgba(30,20,10,0.5)" stroke-width="1"/>`;
  }
  return svg(
    w, h,
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx * 1.1}" ry="${ry * 1.1}" fill="#5b4a3a" opacity="0.55"/>` +
      `<ellipse cx="${cx}" cy="${cy - 2}" rx="${rx * 0.8}" ry="${ry * 0.7}" fill="#3f3329" opacity="0.6"/>` +
      stones +
      `<rect x="${cx - rx * 0.5}" y="${cy - 10}" width="${rx * 0.5}" height="4" rx="2" fill="#92400e" transform="rotate(-18 ${cx} ${cy})"/>` +
      `<rect x="${cx}" y="${cy - 6}" width="${rx * 0.45}" height="4" rx="2" fill="#7c2d12" transform="rotate(24 ${cx} ${cy})"/>`,
  );
}

export function tombstoneSvg(): string {
  return svg(
    24, 28,
    `<ellipse cx="12" cy="25" rx="10" ry="3" fill="rgba(0,0,0,0.25)"/>` +
      `<path d="M4 25 V10 a8 8 0 0 1 16 0 V25 Z" fill="#9ca3af" stroke="#374151" stroke-width="1.5"/>` +
      `<path d="M12 9 V19 M8 13 H16" stroke="#4b5563" stroke-width="2" stroke-linecap="round"/>`,
  );
}

export function arrowSvg(): string {
  return svg(28, 6, `<path d="M1 3 H22" stroke="#7c2d12" stroke-width="2"/><path d="M20 0 L28 3 L20 6 Z" fill="#475569"/><path d="M1 0 L5 3 L1 6" stroke="#f8fafc" stroke-width="1.5" fill="none"/>`);
}

export function ballSvg(): string {
  return svg(14, 14, `<circle cx="7" cy="7" r="6" fill="#1f2937"/><circle cx="5" cy="5" r="2" fill="#6b7280"/>`);
}

export function bombSvg(): string {
  return svg(
    18, 20,
    `<circle cx="9" cy="12" r="7" fill="#111827"/><circle cx="7" cy="10" r="2" fill="#4b5563"/>` +
      `<path d="M12 6 q3 -4 5 -3" stroke="#a16207" stroke-width="1.5" fill="none"/><circle cx="16.5" cy="3" r="2" fill="#f97316"/>`,
  );
}

export function orbSvg(): string {
  return svg(16, 16, `<circle cx="8" cy="8" r="7" fill="#c084fc" opacity="0.5"/><circle cx="8" cy="8" r="4" fill="#f5d0fe"/>`);
}

export function meteorSvg(): string {
  return svg(
    40, 56,
    `<path d="M20 0 L30 34 L10 34 Z" fill="#fb923c" opacity="0.55"/>` +
      `<circle cx="20" cy="40" r="14" fill="#7c2d12" stroke="#f97316" stroke-width="3"/>` +
      `<circle cx="15" cy="36" r="4" fill="#9a3412"/><circle cx="25" cy="44" r="3" fill="#9a3412"/>`,
  );
}

export function coinSvg(): string {
  return svg(16, 16, `<circle cx="8" cy="8" r="7" fill="#facc15" stroke="#a16207" stroke-width="1.5"/><path d="M8 4 V12" stroke="#a16207" stroke-width="1.5"/>`);
}

export function flameSvg(): string {
  return svg(16, 20, `<path d="M8 1 C12 6 15 9 15 13 a7 7 0 0 1 -14 0 C1 9 4 7 8 1 Z" fill="#f97316"/><path d="M8 8 C10 11 11 12 11 14 a3 3 0 0 1 -6 0 C5 12 6 11 8 8 Z" fill="#fde047"/>`);
}

export function smokeSvg(): string {
  return svg(20, 20, `<circle cx="10" cy="10" r="9" fill="#6b7280"/>`);
}

/** One iso tile diamond, white (tinted green / red for the deploy zone). */
export function tileMarkSvg(): string {
  return svg(TILE_W, TILE_H, `<polygon points="${TILE_W / 2},1 ${TILE_W - 1},${TILE_H / 2} ${TILE_W / 2},${TILE_H - 1} 1,${TILE_H / 2}" fill="#ffffff"/>`);
}
