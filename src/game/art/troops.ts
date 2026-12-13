import { shade } from "./isoSvg";
import { DEFAULT_THEME, type VillageTheme } from "@/lib/game/themes";

/**
 * Original chibi troop figures (front view, 64×80, big heads like our heroes),
 * drawn in code. The tunic / armour is the owner's village colour, so every
 * player's army looks like their own. Used on the Barracks screen and as
 * village + battle sprites.
 */

const OUT = `stroke="#1f2937" stroke-width="2" stroke-linejoin="round"`;
const SKIN = "#f2c29b";

function figure(opts: { body: string; scale?: number; hair: string; extra: string; behind?: string; belt?: string }) {
  const s = opts.scale ?? 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="80" viewBox="0 0 64 80">
  <ellipse cx="32" cy="75" rx="${16 * s}" ry="4" fill="rgba(0,0,0,0.25)"/>
  <g transform="translate(32 76) scale(${s}) translate(-32 -76)">
    ${opts.behind ?? ""}
    <rect x="23" y="56" width="7" height="16" rx="3" fill="#374151" ${OUT}/>
    <rect x="34" y="56" width="7" height="16" rx="3" fill="#374151" ${OUT}/>
    <rect x="18" y="36" width="28" height="24" rx="8" fill="${opts.body}" ${OUT}/>
    ${opts.belt ? `<rect x="18" y="52" width="28" height="4" fill="${opts.belt}"/>` : ""}
    <circle cx="32" cy="24" r="14" fill="${SKIN}" ${OUT}/>
    ${opts.hair}
    <circle cx="27" cy="25" r="2" fill="#1f2937"/><circle cx="37" cy="25" r="2" fill="#1f2937"/>
    <path d="M28 31 q4 3 8 0" fill="none" stroke="#1f2937" stroke-width="1.6" stroke-linecap="round"/>
    ${opts.extra}
  </g>
</svg>`;
}

const TROOPS: Record<string, (team: string) => string> = {
  brawler: (team) =>
    figure({
      body: team,
      belt: "#7c2d12",
      hair: `<path d="M18 22 q2 -14 14 -14 q12 0 14 14 q-6 -6 -14 -6 q-8 0 -14 6z" fill="#7c2d12" ${OUT}/>`,
      // club in the right hand
      extra: `<rect x="44" y="30" width="7" height="26" rx="3" transform="rotate(20 47 43)" fill="#92400e" ${OUT}/>
              <circle cx="47" cy="50" r="5" fill="${SKIN}" ${OUT}/><circle cx="17" cy="50" r="5" fill="${SKIN}" ${OUT}/>`,
    }),
  archer: (team) =>
    figure({
      body: team,
      belt: "#78350f",
      hair: `<path d="M17 24 q0 -16 15 -16 q15 0 15 16 l-4 -4 l-22 0z" fill="${shade(team, -0.25)}" ${OUT}/>
             <path d="M44 14 l8 -6 l-2 9z" fill="#facc15" ${OUT}/>`,
      // bow held in the left hand
      extra: `<path d="M12 30 q-10 18 0 36" fill="none" stroke="#78350f" stroke-width="3.5" stroke-linecap="round"/>
              <line x1="12" y1="30" x2="12" y2="66" stroke="#e5e7eb" stroke-width="1.2"/>
              <circle cx="14" cy="48" r="5" fill="${SKIN}" ${OUT}/><circle cx="47" cy="48" r="5" fill="${SKIN}" ${OUT}/>`,
    }),
  bomber: (team) =>
    figure({
      body: team,
      belt: "#f59e0b",
      hair: `<path d="M18 20 h28 v-4 q-14 -10 -28 0z" fill="#111827" ${OUT}/>
             <rect x="20" y="18" width="24" height="6" rx="2" fill="#111827"/>
             <circle cx="27" cy="25" r="4.5" fill="none" stroke="#f59e0b" stroke-width="2"/><circle cx="37" cy="25" r="4.5" fill="none" stroke="#f59e0b" stroke-width="2"/>`,
      // a big bomb held over the head
      behind: `<circle cx="44" cy="12" r="10" fill="#111827" ${OUT}/><path d="M47 3 q4 -5 8 -2" fill="none" stroke="#a16207" stroke-width="2"/>
               <circle cx="55" cy="1" r="3" fill="#facc15"/>`,
      extra: `<circle cx="47" cy="40" r="5" fill="${SKIN}" ${OUT}/><circle cx="17" cy="50" r="5" fill="${SKIN}" ${OUT}/>`,
    }),
  giant: (team) =>
    figure({
      body: team,
      belt: "#422006",
      scale: 1.12,
      hair: `<path d="M19 18 q13 -12 26 0 q-13 -4 -26 0z" fill="#422006" ${OUT}/>
             <path d="M24 33 q8 6 16 0 l-2 6 q-6 3 -12 0z" fill="#78350f"/>`,
      // shoulder pads (darker team colour) and big fists
      extra: `<circle cx="18" cy="40" r="7" fill="${shade(team, -0.3)}" ${OUT}/><circle cx="46" cy="40" r="7" fill="${shade(team, -0.3)}" ${OUT}/>
              <circle cx="13" cy="52" r="8" fill="${SKIN}" ${OUT}/><circle cx="51" cy="52" r="8" fill="${SKIN}" ${OUT}/>`,
    }),
};

export function troopSvg(id: string, theme: VillageTheme = DEFAULT_THEME): string {
  return (TROOPS[id] ?? TROOPS.brawler)(theme.roof);
}

/** Data URL for <img> use in React. */
export const troopImg = (id: string, theme?: VillageTheme) =>
  "data:image/svg+xml;charset=utf-8," + encodeURIComponent(troopSvg(id, theme));
