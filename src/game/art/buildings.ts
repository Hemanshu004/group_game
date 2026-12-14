import type { BuildingType } from "@/lib/game/types";
import { IsoSvg, facesOf, shade } from "./isoSvg";
import { DEFAULT_THEME, type VillageTheme } from "@/lib/game/themes";

/**
 * Original, code-drawn isometric buildings. Materials change by level tier:
 *   Lv 1–2 wood · Lv 3–5 stone · Lv 6+ stone with gold trim, banners and a glow.
 * Details are added level by level, and the scene draws higher levels a little
 * bigger. Roofs, banners, flags and wall trim use the owner's village colours.
 * Replace via art/manifest.ts.
 */

const STONE = "#a8a29e";
const WOOD = "#a16207";
const WOOD_LIGHT = "#c2864a";
const GOLD = "#facc15";
const GOLD_DARK = "#a16207";

/** The village owner's colours, set by buildingSvg() for the building being drawn. */
let T: VillageTheme = DEFAULT_THEME;

/** 1 = wood (Lv 1–2), 2 = stone (Lv 3–5), 3 = stone + gold (Lv 6+). */
export const tier = (level: number) => (level <= 2 ? 1 : level <= 5 ? 2 : 3);
/** Pick by tier from a [wood, stone, gold] triple. */
const byTier = <V,>(level: number, v: [V, V, V]) => v[tier(level) - 1];

/** A soft golden glow on the ground for top-tier buildings (drawn first). */
function glow(a: IsoSvg, level: number) {
  if (tier(level) < 3) return;
  const d = a.diamond(1.05, 0);
  const rx = (d.right[0] - d.left[0]) / 2, ry = (d.bottom[1] - d.top[1]) / 2;
  a.raw(
    `<defs><radialGradient id="gl"><stop offset="0" stop-color="#fde68a" stop-opacity="0.85"/>` +
      `<stop offset="1" stop-color="#fde68a" stop-opacity="0"/></radialGradient></defs>` +
      `<ellipse cx="${a.cx}" cy="${a.cy}" rx="${rx}" ry="${ry}" fill="url(#gl)"/>`,
  );
}

/** Two hanging banners in the village colour (gold-trimmed) on the left wall. */
function banners(a: IsoSvg, s: number, z: number, h: number) {
  const L = a.faceLen(s);
  const one = (x: number) =>
    `<path d="M${x} ${h - 2} h10 v-${h * 0.55} l-5 -5 l-5 5 z" fill="${T.roof}" stroke="${GOLD}" stroke-width="1.5"/>`;
  a.onFace("left", s, z, one(L * 0.08) + one(L * 0.86 - 10));
}

/** Little lamp posts / torches at the front corners from a given level. */
function torches(a: IsoSvg, s: number) {
  const d = a.diamond(s, 0);
  for (const [x, y] of [d.left, d.right]) {
    a.raw(`<rect x="${x - 1.5}" y="${y - 22}" width="3" height="22" fill="#57534e"/>` +
      `<circle cx="${x}" cy="${y - 24}" r="4" fill="#fbbf24" stroke="#b45309" stroke-width="1"/>`);
  }
}

function goldRidge(a: IsoSvg, s: number, z: number, h: number) {
  const d = a.diamond(s, z);
  const [ax, ay] = a.apex(z, h);
  a.raw(
    `<polyline points="${d.left.join(",")} ${ax},${ay} ${d.right.join(",")}" fill="none" stroke="${GOLD}" stroke-width="3" stroke-linejoin="round"/>` +
      `<line x1="${d.bottom[0]}" y1="${d.bottom[1]}" x2="${ax}" y2="${ay}" stroke="${GOLD}" stroke-width="3"/>`,
  );
}

/** Where the last drawn building's flag cloth hangs (the scene draws a waving flag there). */
let FLAG_AT: { x: number; y: number; w: number; h: number } | null = null;

let CHIMNEY_AT: { x: number; y: number; w: number; h: number } | null = null;

/** A small brick chimney (smoke is drawn by the scene, see buildingFlag). */
function chimney(a: IsoSvg, x: number, y: number) {
  a.raw(
    `<rect x="${x - 5}" y="${y - 18}" width="10" height="20" rx="1.5" fill="#a8553a" stroke="rgba(40,24,10,0.35)" stroke-width="1"/>` +
      `<rect x="${x - 6.5}" y="${y - 21}" width="13" height="5" rx="1.5" fill="#7c3a26"/>` +
      `<line x1="${x - 5}" y1="${y - 9}" x2="${x + 5}" y2="${y - 9}" stroke="rgba(0,0,0,0.18)"/>`,
  );
  CHIMNEY_AT = { x, y: y - 21, w: a.W, h: a.H };
}

/** A flag pole; the cloth is a separate sprite so it can wave (see buildingFlag). */
function flag(a: IsoSvg, x: number, y: number, _color: string, pole = 30) {
  a.raw(
    `<line x1="${x}" y1="${y}" x2="${x}" y2="${y - pole}" stroke="#57534e" stroke-width="3" stroke-linecap="round"/>` +
      `<circle cx="${x}" cy="${y - pole - 1}" r="2.5" fill="#facc15"/>`,
  );
  FLAG_AT = { x, y: y - pole + 7, w: a.W, h: a.H };
}

function townHall(level: number): IsoSvg {
  const t = tier(level);
  const roof = shade(T.roof, byTier(level, [0.05, -0.04, -0.14]));
  const wall = byTier(level, [WOOD_LIGHT, "#e7e5e4", "#f5f5f4"]);
  const a = new IsoSvg(4, 185);

  glow(a, level);
  a.shadow();
  a.box(0.9, 0, 18, facesOf(t === 1 ? WOOD : STONE), 0, 0, t === 1 ? "planks" : "stones");
  if (t >= 2) a.box(0.9, 18, 3, facesOf(shade(T.roof, -0.1))); // coloured trim

  // corner towers from Town Hall 4
  if (level >= 4) {
    for (const dx of [-a.W * 0.36, a.W * 0.36]) {
      a.box(0.16, 18, 56, facesOf(shade(STONE, 0.1)), dx, 0);
      a.pyramid(0.22, 74, 22, roof, shade(roof, -0.3), dx, 0);
    }
  }

  a.box(0.66, 18, 52, facesOf(wall));
  const L = a.faceLen(0.66);
  // door (left wall) and windows (both walls)
  a.onFace("left", 0.66, 18,
    `<path d="M${L / 2 - 12} 0 v26 a12 12 0 0 0 24 0 v-26 z" fill="#5b3a1e" stroke="rgba(40,24,10,0.35)" stroke-width="1.5"/>` +
    `<rect x="${L * 0.12}" y="28" width="11" height="14" rx="2" fill="#3f2a17"/>` +
    `<rect x="${L * 0.8}" y="28" width="11" height="14" rx="2" fill="#3f2a17"/>`);
  a.onFace("right", 0.66, 18,
    [0.18, 0.45, 0.72].map((p) => `<rect x="${L * p}" y="26" width="11" height="15" rx="2" fill="#3f2a17"/>`).join(""));
  // timber bands on early levels, stone blocks later
  if (t >= 2) {
    const blocks = [12, 24, 36].map((y) => `<line x1="0" y1="${y}" x2="${L}" y2="${y}" stroke="rgba(40,24,10,0.18)" stroke-width="1"/>`).join("");
    a.onFace("left", 0.66, 18, blocks);
    a.onFace("right", 0.66, 18, blocks);
  }
  if (t === 3) banners(a, 0.66, 18, 50);
  if (t === 1) {
    a.onFace("left", 0.66, 18, `<rect x="0" y="46" width="${L}" height="5" fill="#7c4a1e"/>`);
    a.onFace("right", 0.66, 18, `<rect x="0" y="46" width="${L}" height="5" fill="#6b3f19"/>`);
  }

  a.pyramid(0.86, 70, 62, roof, shade(roof, -0.3));
  if (t === 3) goldRidge(a, 0.86, 70, 62);
  {
    const [cx0, cy0] = a.apex(70, 62);
    chimney(a, cx0 + 24, cy0 + 30);
  }
  if (level >= 2) torches(a, 0.96);

  const [ax, ay] = a.apex(70, 62);
  if (level >= 8) {
    a.raw(`<circle cx="${ax}" cy="${ay - 6}" r="9" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="2"/>`);
    flag(a, ax, ay - 14, T.flag, 26);
  } else {
    flag(a, ax, ay, T.flag);
  }
  return a;
}

function goldMine(level: number): IsoSvg {
  const t = tier(level);
  const a = new IsoSvg(3, 115);
  a.shadow();
  glow(a, level);
  a.box(0.86, 0, 8, facesOf(t === 1 ? WOOD : STONE), 0, 0, t === 1 ? "planks" : "stones");

  // mine cart with gold (front-left)
  a.box(0.17, 8, 12, facesOf("#6b7280"), -44, 8);
  for (const [x, y] of [[-48, -6], [-40, -8], [-44, -12]]) {
    a.raw(`<circle cx="${a.cx + x}" cy="${a.cy + y}" r="5" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1.2"/>`);
  }

  // wooden hut
  a.box(0.5, 8, 36, facesOf(byTier(level, ["#b45309", "#a8a29e", "#d6d3d1"])));
  const L = a.faceLen(0.5);
  const planks = (w: number) =>
    [8, 16, 24, 32].map((y) => `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="rgba(60,30,10,0.35)" stroke-width="1.2"/>`).join("");
  a.onFace("left", 0.5, 8,
    planks(L) +
    `<path d="M${L / 2 - 11} 0 v20 h22 v-20 z" fill="#1c1208"/>` +
    `<path d="M${L / 2 - 14} 0 v24 h28 v-24" fill="none" stroke="#78350f" stroke-width="4"/>`);
  a.onFace("right", 0.5, 8, planks(L));

  const roof = byTier(level, ["#7c2d12", shade(T.roof, -0.1), shade(T.roof, -0.2)]);
  a.pyramid(0.64, 44, 28, roof, shade(roof, -0.3));
  if (t === 3) goldRidge(a, 0.64, 44, 28);

  // gold pile (front-right), bigger with level
  const nuggets = Math.min(12, 2 + level);
  for (let i = 0; i < nuggets; i++) {
    const x = a.cx + 30 + (i % 4) * 7 - (i > 3 ? 4 : 0);
    const y = a.cy + 10 - Math.floor(i / 4) * 6;
    a.raw(`<circle cx="${x}" cy="${y}" r="5.5" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1.2"/>`);
  }
  return a;
}

function goldVault(level: number): IsoSvg {
  const t = tier(level);
  const band = byTier(level, ["#57534e", T.roof, GOLD]);
  const a = new IsoSvg(3, 100);
  glow(a, level);
  a.shadow();
  a.box(0.88, 0, 10, facesOf(t === 1 ? WOOD : "#9ca3af"));
  a.box(0.66, 10, 44, facesOf(byTier(level, ["#b7791f", "#cbd5e1", "#f1f5f9"])));
  const L = a.faceLen(0.66);
  const bands = `<rect x="0" y="12" width="${L}" height="5" fill="${band}"/><rect x="0" y="34" width="${L}" height="5" fill="${band}"/>`;
  a.onFace("left", 0.66, 10,
    bands +
    `<circle cx="${L / 2}" cy="22" r="14" fill="${band}" stroke="rgba(40,24,10,0.32)" stroke-width="1.5"/>` +
    `<circle cx="${L / 2}" cy="22" r="8" fill="${shade(band, -0.35)}"/>` +
    `<path d="M${L / 2 - 8} 22 h16 M${L / 2} 14 v16" stroke="${shade(band, 0.4)}" stroke-width="2"/>`);
  a.onFace("right", 0.66, 10, bands);

  // big coin on the roof
  const top = a.diamond(0.66, 54);
  const cx = top.top[0];
  const cy = (top.top[1] + top.bottom[1]) / 2;
  a.raw(
    `<ellipse cx="${cx}" cy="${cy}" rx="26" ry="13" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="2"/>` +
      `<ellipse cx="${cx}" cy="${cy}" rx="16" ry="8" fill="none" stroke="${GOLD_DARK}" stroke-width="2"/>`,
  );
  if (level >= 4) {
    for (const p of [top.left, top.right, top.top]) {
      a.raw(`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${band}" stroke="rgba(40,24,10,0.32)"/>`);
    }
  }
  return a;
}

function cannon(level: number): IsoSvg {
  const t = tier(level);
  const barrel = byTier(level, ["#374151", "#1f2937", "#27272a"]);
  const ring = level >= 2 ? byTier(level, ["#9ca3af", shade(T.roof, -0.1), GOLD]) : null;
  const a = new IsoSvg(3, 80);
  glow(a, level);
  a.shadow();
  a.box(0.62, 0, 16, facesOf(t === 1 ? WOOD : STONE), 0, 0, t === 1 ? "planks" : "stones");
  if (t >= 2) a.box(0.62, 16, 2, facesOf(T.roof));
  a.plate(0.46, 16, shade(STONE, -0.2));
  a.box(0.26, 16, 12, facesOf("#92400e"));

  // barrel aims down-left, towards the village edge
  const px = a.cx;
  const py = a.cy - 36;
  const len = Math.hypot(2, 1);
  const dx = -2 / len, dy = 1 / len;      // forward
  const nx = -dy, ny = dx;                // sideways
  const back = 14, front = 40, w = 9;
  const P = (f: number, s: number) => `${(px + dx * f + nx * s).toFixed(1)},${(py + dy * f + ny * s).toFixed(1)}`;
  a.raw(
    `<circle cx="${px + nx * 13}" cy="${py + ny * 13 + 10}" r="8" fill="#78350f" stroke="rgba(40,24,10,0.32)"/>` +
      `<polygon points="${P(-back, w)} ${P(front, w - 2)} ${P(front, -(w - 2))} ${P(-back, -w)}" fill="${barrel}" stroke="rgba(0,0,0,0.5)" stroke-width="1.5"/>` +
      `<circle cx="${px - dx * back}" cy="${py - dy * back}" r="${w}" fill="${shade(barrel, 0.15)}" stroke="rgba(0,0,0,0.5)"/>` +
      (ring
        ? `<polygon points="${P(front - 10, w)} ${P(front - 4, w)} ${P(front - 4, -w)} ${P(front - 10, -w)}" fill="${ring}"/>` +
          `<polygon points="${P(6, w + 0.5)} ${P(11, w + 0.5)} ${P(11, -w - 0.5)} ${P(6, -w - 0.5)}" fill="${ring}"/>`
        : "") +
      `<ellipse cx="${px + dx * front}" cy="${py + dy * front}" rx="6" ry="${w - 1}" transform="rotate(-27 ${px + dx * front} ${py + dy * front})" fill="#111827"/>` +
      `<circle cx="${px - nx * 13}" cy="${py - ny * 13 + 10}" r="8" fill="#92400e" stroke="rgba(40,24,10,0.32)"/>`,
  );
  return a;
}

function heroHall(level: number): IsoSvg {
  const t = tier(level);
  const banner = shade(T.roof, byTier(level, [0.06, -0.02, -0.12]));
  const a = new IsoSvg(3, 125);
  glow(a, level);
  a.shadow();
  a.box(0.86, 0, 10, facesOf(t === 1 ? WOOD : STONE), 0, 0, t === 1 ? "planks" : "stones");
  // columns at the four corners
  const d = a.diamond(0.62, 10);
  for (const [x, y] of [d.left, d.top, d.right]) {
    a.raw(`<rect x="${x - 5}" y="${y - 40}" width="10" height="40" fill="#e7e5e4" stroke="rgba(40,24,10,0.3)" stroke-width="1.5"/>`);
  }
  a.box(0.6, 10, 40, facesOf(byTier(level, [WOOD_LIGHT, "#d6c7a1", "#f5f5f4"])));
  const L = a.faceLen(0.6);
  a.onFace("left", 0.6, 10,
    `<path d="M${L / 2 - 12} 0 v24 a12 12 0 0 0 24 0 v-24 z" fill="#3f2a17"/>` +
    `<rect x="${L * 0.12}" y="8" width="9" height="30" fill="${banner}" stroke="rgba(40,24,10,0.32)"/>` +
    `<rect x="${L * 0.82}" y="8" width="9" height="30" fill="${banner}" stroke="rgba(40,24,10,0.32)"/>`);
  a.onFace("right", 0.6, 10,
    `<circle cx="${L / 2}" cy="24" r="10" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="2"/>` +
    `<path d="M${L / 2 - 5} 24 l5 -6 l5 6 l-5 6 z" fill="${banner}"/>`);
  // gable roof as a low pyramid + a sword-and-shield crest on top
  a.pyramid(0.76, 50, 30, banner, shade(banner, -0.3));
  if (t === 3) goldRidge(a, 0.76, 50, 30);
  if (level >= 4) torches(a, 0.9);
  const [ax, ay] = a.apex(50, 30);
  a.raw(
    `<line x1="${ax}" y1="${ay}" x2="${ax}" y2="${ay - 22}" stroke="#e5e7eb" stroke-width="4" stroke-linecap="round"/>` +
      `<line x1="${ax - 8}" y1="${ay - 8}" x2="${ax + 8}" y2="${ay - 8}" stroke="${GOLD}" stroke-width="4" stroke-linecap="round"/>` +
      (level >= 10 ? `<circle cx="${ax}" cy="${ay - 26}" r="6" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="2"/>` : ""),
  );
  return a;
}

function barracks(level: number): IsoSvg {
  const t = tier(level);
  const roof = shade(T.roof, byTier(level, [0.04, -0.06, -0.16]));
  const a = new IsoSvg(3, 110);
  glow(a, level);
  a.shadow();
  a.box(0.88, 0, 10, facesOf(t === 1 ? WOOD : STONE), 0, 0, t === 1 ? "planks" : "stones");
  a.box(0.62, 10, 34, facesOf(byTier(level, [WOOD_LIGHT, "#a8a29e", "#d6d3d1"])));
  const L = a.faceLen(0.62);
  const logs = [6, 13, 20, 27].map((y) => `<line x1="0" y1="${y}" x2="${L}" y2="${y}" stroke="rgba(60,30,10,0.35)" stroke-width="1.4"/>`).join("");
  a.onFace("left", 0.62, 10,
    logs +
    `<path d="M${L / 2 - 12} 0 v20 a12 10 0 0 0 24 0 v-20 z" fill="#3f2a17"/>`);
  // crossed swords on the right wall
  a.onFace("right", 0.62, 10,
    logs +
    `<g stroke-linecap="round"><line x1="${L / 2 - 12}" y1="6" x2="${L / 2 + 12}" y2="30" stroke="#e5e7eb" stroke-width="4"/>` +
    `<line x1="${L / 2 + 12}" y1="6" x2="${L / 2 - 12}" y2="30" stroke="#e5e7eb" stroke-width="4"/>` +
    `<line x1="${L / 2 - 16}" y1="12" x2="${L / 2 - 6}" y2="8" stroke="${GOLD}" stroke-width="3"/>` +
    `<line x1="${L / 2 + 6}" y1="8" x2="${L / 2 + 16}" y2="12" stroke="${GOLD}" stroke-width="3"/></g>`);
  if (t === 3) banners(a, 0.62, 10, 32);
  a.pyramid(0.74, 44, 30, roof, shade(roof, -0.3));
  if (t === 3) goldRidge(a, 0.74, 44, 30);
  const [ax, ay] = a.apex(44, 30);
  flag(a, ax, ay, T.flag, 24);
  // training dummy (front-right)
  const dx = a.cx + 46, dy = a.cy + 8;
  a.raw(`<line x1="${dx}" y1="${dy}" x2="${dx}" y2="${dy - 30}" stroke="#78350f" stroke-width="4"/>` +
    `<line x1="${dx - 11}" y1="${dy - 20}" x2="${dx + 11}" y2="${dy - 20}" stroke="#78350f" stroke-width="4"/>` +
    `<circle cx="${dx}" cy="${dy - 34}" r="7" fill="#e7c88f" stroke="#78350f" stroke-width="2"/>`);
  return a;
}

function armyCamp(level: number): IsoSvg {
  const t = tier(level);
  const tent = shade(T.roof, byTier(level, [0.1, 0, -0.12]));
  const a = new IsoSvg(3, 64);
  glow(a, level);
  a.plate(0.94, 0, "#c79a5b");
  a.plate(0.8, 0, "#b98a4c");
  // little fence posts on the corners
  const d = a.diamond(0.9, 0);
  for (const [x, y] of [d.left, d.top, d.right, d.bottom]) {
    a.raw(`<rect x="${x - 3}" y="${y - 14}" width="6" height="14" rx="2" fill="${t === 1 ? "#78350f" : "#78716c"}"/>` +
      (t === 3 ? `<circle cx="${x}" cy="${y - 15}" r="3" fill="${GOLD}"/>` : ""));
  }
  // tents: two, a third from level 3
  const tents = level >= 3 ? [[-30, -6], [26, -10], [-2, -22]] : [[-30, -6], [26, -10]];
  for (const [dx, dy] of tents) {
    a.pyramid(0.24, 0, 34, tent, shade(tent, -0.3), dx, dy);
  }
  // campfire
  // campfire ring + logs (the flames are animated by the scene)
  a.raw(`<ellipse cx="${a.cx}" cy="${a.cy + 14}" rx="13" ry="6.5" fill="#78716c" stroke="#57534e" stroke-width="2"/>` +
    `<ellipse cx="${a.cx}" cy="${a.cy + 14}" rx="8" ry="3.8" fill="#3f2a17"/>` +
    `<path d="M${a.cx - 8} ${a.cy + 16} l16 -4 M${a.cx - 8} ${a.cy + 12} l16 4" stroke="#7c4a1e" stroke-width="3" stroke-linecap="round"/>`);
  if (level >= 2) flag(a, a.cx, a.cy - 18, T.flag, 34);
  return a;
}

/**
 * Voice Tower (type voice_studio): a slim tower in the village colour with a big loudspeaker horn
 * and a microphone on top, sound waves (more with level), wood → stone → gold trim like the rest.
 */
function voiceTower(level: number): IsoSvg {
  const t = tier(level);
  const colour = T.roof;
  const body = byTier(level, [WOOD_LIGHT, "#d6d3d1", "#f5f5f4"]);
  const a = new IsoSvg(3, 170);
  glow(a, level);
  a.shadow(0.75);
  a.box(0.66, 0, 10, facesOf(t === 1 ? WOOD : STONE), 0, 0, t === 1 ? "planks" : "stones");
  // the tower: body with colour bands and a little door
  a.box(0.38, 10, 66, facesOf(body));
  const L = a.faceLen(0.38);
  const bands = [18, 40].map((y) => `<rect x="0" y="${y}" width="${L}" height="6" fill="${colour}"/>`).join("");
  a.onFace("left", 0.38, 10, bands + `<path d="M${L / 2 - 6} 66 v-14 a6 6 0 0 1 12 0 v14 z" fill="#1c1208"/>`);
  a.onFace("right", 0.38, 10, bands + `<circle cx="${L / 2}" cy="${30}" r="5" fill="#1f2937" stroke="${colour}" stroke-width="2"/>`);
  // platform
  a.box(0.52, 76, 7, facesOf(shade(colour, -0.15)));
  const P = a.diamond(0.52, 83);
  const cx = P.top[0];
  const cy = (P.top[1] + P.bottom[1]) / 2;
  // big loudspeaker horn pointing out to the right, on a post
  const horn = t === 3 ? GOLD : "#e2e8f0";
  a.raw(
    `<rect x="${cx - 3}" y="${cy - 26}" width="6" height="26" fill="#334155"/>` +
      `<path d="M${cx - 6} ${cy - 40} l10 -4 l26 -14 v44 l-26 -14 l-10 -4 z" fill="${horn}" stroke="#334155" stroke-width="2.5" stroke-linejoin="round"/>` +
      `<ellipse cx="${cx + 30}" cy="${cy - 36}" rx="5" ry="22" fill="${colour}" stroke="#334155" stroke-width="2.5"/>` +
      `<rect x="${cx - 12}" y="${cy - 46}" width="10" height="16" rx="3" fill="#475569" stroke="#334155" stroke-width="2"/>`,
  );
  // microphone on the left of the platform
  a.raw(
    `<line x1="${cx - 22}" y1="${cy}" x2="${cx - 22}" y2="${cy - 24}" stroke="#334155" stroke-width="3"/>` +
      `<rect x="${cx - 29}" y="${cy - 44}" width="14" height="22" rx="7" fill="#cbd5e1" stroke="#334155" stroke-width="2.2"/>` +
      `<line x1="${cx - 29}" y1="${cy - 35}" x2="${cx - 15}" y2="${cy - 35}" stroke="${colour}" stroke-width="2.5"/>`,
  );
  // sound waves out of the horn
  for (let i = 1; i <= Math.min(3, 1 + Math.floor(level / 2)); i++) {
    a.raw(`<path d="M${cx + 38 + i * 8} ${cy - 50 - i * 3} q${9 + i} ${14 + i * 3} 0 ${28 + i * 6}" fill="none" stroke="${colour}" stroke-width="3.2" stroke-linecap="round" opacity="${1 - i * 0.18}"/>`);
  }
  if (t === 3) flag(a, P.left[0] + 4, P.left[1] - 2, T.flag, 22);
  return a;
}

function archerTower(level: number): IsoSvg {
  const t = tier(level);
  const body = byTier(level, [WOOD, "#a8a29e", "#e7e5e4"]);
  const roof = shade(T.roof, byTier(level, [0.05, -0.05, -0.15]));
  const a = new IsoSvg(3, 155);
  glow(a, level);
  a.shadow(0.7);
  a.box(0.5, 0, 10, facesOf(t === 1 ? "#78350f" : STONE));
  a.box(0.32, 10, 62, facesOf(body));
  const L = a.faceLen(0.32);
  a.onFace("left", 0.32, 10, `<rect x="${L / 2 - 4}" y="24" width="8" height="16" rx="3" fill="#1c1208"/>`);
  a.onFace("right", 0.32, 10, `<rect x="${L / 2 - 4}" y="34" width="8" height="16" rx="3" fill="#1c1208"/>`);
  // lookout platform with railing
  a.box(0.5, 72, 6, facesOf(shade(body, -0.1)));
  const P = a.diamond(0.5, 78);
  for (const [x, y] of [P.left, P.top, P.right, P.bottom]) {
    a.raw(`<rect x="${x - 2.5}" y="${y - 14}" width="5" height="14" fill="${shade(body, -0.25)}"/>`);
  }
  a.pyramid(0.56, 92, 30, roof, shade(roof, -0.3));
  // bow emblem on the platform
  const bx = P.bottom[0], by = P.bottom[1] - 4;
  a.raw(`<path d="M${bx - 9} ${by - 12} q9 12 0 24" fill="none" stroke="#78350f" stroke-width="3"/>` +
    `<line x1="${bx - 9}" y1="${by - 12}" x2="${bx - 9}" y2="${by + 12}" stroke="#f5f5f4" stroke-width="1.5"/>` +
    `<line x1="${bx - 12}" y1="${by}" x2="${bx + 8}" y2="${by}" stroke="#f5f5f4" stroke-width="2"/>`);
  if (t === 3) goldRidge(a, 0.56, 92, 30);
  if (t === 3) {
    const [ax, ay] = a.apex(92, 30);
    flag(a, ax, ay, T.flag, 20);
  }
  return a;
}

function bombTower(level: number): IsoSvg {
  const band = byTier(level, ["#78350f", T.roof, GOLD]);
  const a = new IsoSvg(3, 115);
  glow(a, level);
  a.shadow(0.8);
  a.box(0.62, 0, 12, facesOf(tier(level) === 1 ? WOOD : "#78716c"), 0, 0, tier(level) === 1 ? "planks" : "stones");
  a.box(0.48, 12, 40, facesOf(byTier(level, [WOOD_LIGHT, "#a8a29e", "#d6d3d1"])));
  const L = a.faceLen(0.48);
  const bricks = [10, 20, 30].map((y) => `<line x1="0" y1="${y}" x2="${L}" y2="${y}" stroke="rgba(40,24,10,0.25)" stroke-width="1.2"/>`).join("");
  a.onFace("left", 0.48, 12, bricks + `<rect x="0" y="34" width="${L}" height="5" fill="${band}"/>`);
  a.onFace("right", 0.48, 12, bricks + `<rect x="0" y="34" width="${L}" height="5" fill="${band}"/>`);
  a.box(0.56, 52, 6, facesOf("#57534e"));
  // the bomb on top
  const top = a.diamond(0.56, 58);
  const cx = top.top[0];
  const cy = (top.top[1] + top.bottom[1]) / 2 - 16;
  a.raw(`<circle cx="${cx}" cy="${cy}" r="17" fill="#1f2937" stroke="#000" stroke-width="2"/>` +
    `<circle cx="${cx - 6}" cy="${cy - 6}" r="5" fill="#4b5563"/>` +
    `<rect x="${cx - 5}" y="${cy - 22}" width="10" height="7" fill="#57534e"/>` +
    `<path d="M${cx} ${cy - 22} q6 -10 12 -6" fill="none" stroke="#a16207" stroke-width="2.5"/>` +
    `<circle cx="${cx + 13}" cy="${cy - 28}" r="4" fill="${GOLD}"/><circle cx="${cx + 13}" cy="${cy - 28}" r="2" fill="#f97316"/>`);
  return a;
}

/**
 * One wall segment (1×1): wood (Lv 1–2) → stone (Lv 3–5) → reinforced stone
 * with iron bands and gold studs (Lv 6+); stone walls get a trim in the village
 * colour. Level 0 = wooden stakes marking where the wall will go.
 */
export function wallSegmentSvg(level: number, theme: VillageTheme = DEFAULT_THEME): string {
  T = theme;
  const a = new IsoSvg(1, 40);
  if (level < 1) {
    const d = a.diamond(0.5, 0);
    for (const [x, y] of [d.left, d.right, d.top, d.bottom]) {
      a.raw(`<rect x="${x - 2}" y="${y - 12}" width="4" height="12" rx="1.5" fill="#a16207" opacity="0.85"/>`);
    }
    return a.toString();
  }
  const t = tier(level);
  if (t === 1) {
    // wooden palisade
    a.box(1, 0, 16, facesOf("#a16207"));
    const top = a.diamond(1, 16);
    for (const [x, y] of [top.left, top.top, top.right, top.bottom]) {
      a.raw(`<path d="M${x - 5} ${y} l5 -9 l5 9 z" fill="#92400e" stroke="rgba(40,24,10,0.3)" stroke-width="1"/>`);
    }
    return a.toString();
  }
  const L = a.faceLen(1);
  if (t === 2) {
    a.box(1, 0, 18, facesOf("#a8a29e"));
    const seams = `<line x1="0" y1="9" x2="${L}" y2="9" stroke="rgba(0,0,0,0.25)" stroke-width="1.2"/>` +
      `<line x1="${L / 2}" y1="0" x2="${L / 2}" y2="9" stroke="rgba(0,0,0,0.2)"/>`;
    const trim = `<rect x="0" y="13" width="${L}" height="4" fill="${T.roof}"/>`;
    a.onFace("left", 1, 0, seams + trim);
    a.onFace("right", 1, 0, seams + trim);
    return a.toString();
  }
  // reinforced: taller dark stone, iron bands, gold studs, coloured cap
  a.box(1, 0, 22, facesOf("#57534e"));
  const iron = `<rect x="0" y="5" width="${L}" height="3" fill="#27272a"/><rect x="0" y="15" width="${L}" height="3" fill="#27272a"/>` +
    `<circle cx="${L * 0.3}" cy="11" r="1.8" fill="${GOLD}"/><circle cx="${L * 0.7}" cy="11" r="1.8" fill="${GOLD}"/>` +
    `<rect x="0" y="18" width="${L}" height="4" fill="${T.roof}"/>`;
  a.onFace("left", 1, 0, iron);
  a.onFace("right", 1, 0, iron);
  a.box(0.4, 22, 4, facesOf(GOLD));
  return a.toString();
}

/** Empty plot (level 0): a dirt patch with a small sign. */
function plot(n: number): IsoSvg {
  const a = new IsoSvg(n, 40);
  a.plate(0.9, 0, "#b08150");
  a.plate(0.7, 0, "#a0703f");
  a.raw(
    `<rect x="${a.cx - 2}" y="${a.cy - 34}" width="4" height="30" fill="#78350f"/>` +
      `<rect x="${a.cx - 16}" y="${a.cy - 40}" width="32" height="16" rx="3" fill="#d9a86c" stroke="#78350f" stroke-width="2"/>`,
  );
  return a;
}

/**
 * Where a building's flag cloth goes, as a fraction of its image (x from the
 * left, y from the top), or null if it has no flag pole.
 */
export function buildingFlag(type: BuildingType, level: number, size: number): { fx: number; fy: number } | null {
  return buildingAnchors(type, level, size).flag;
}

type Anchor = { fx: number; fy: number } | null;
const anchorCache = new Map<string, { flag: Anchor; chimney: Anchor }>();

/** Where the flag cloth and the chimney smoke start, as fractions of the art (x from left, y from top). */
export function buildingAnchors(type: BuildingType, level: number, size: number): { flag: Anchor; chimney: Anchor } {
  const key = `${type}-${level}-${size}`;
  let hit = anchorCache.get(key);
  if (!hit) {
    buildingSvg(type, level, size);
    const f = FLAG_AT as { x: number; y: number; w: number; h: number } | null;
    const c = CHIMNEY_AT as { x: number; y: number; w: number; h: number } | null;
    hit = { flag: f ? { fx: f.x / f.w, fy: f.y / f.h } : null, chimney: c ? { fx: c.x / c.w, fy: c.y / c.h } : null };
    anchorCache.set(key, hit);
  }
  return hit;
}

export function buildingSvg(type: BuildingType, level: number, size: number, theme: VillageTheme = DEFAULT_THEME): IsoSvg {
  T = theme;
  FLAG_AT = null;
  CHIMNEY_AT = null;
  if (level < 1) return plot(size);
  switch (type) {
    case "town_hall": return townHall(level);
    case "gold_mine": return goldMine(level);
    case "gold_vault": return goldVault(level);
    case "cannon": return cannon(level);
    case "hero_hall": return heroHall(level);
    case "barracks": return barracks(level);
    case "army_camp": return armyCamp(level);
    case "voice_studio": return voiceTower(level);
    case "archer_tower": return archerTower(level);
    case "bomb_tower": return bombTower(level);
    case "walls": return plot(1); // walls are drawn segment by segment (wallSegmentSvg)
  }
}
