/**
 * Village colours: one pair per character (village_colors table, editable by the
 * admin in Dev tools). `roof` paints roofs, banners, tents and wall trim; `flag`
 * paints flags. Materials (wood → stone → gold trims) still change with level.
 */
export interface VillageTheme {
  /** Changes whenever the colours change (used in texture keys). */
  id: string;
  roof: string;
  flag: string;
}

export interface VillageColorRow {
  character_id: string;
  roof: string;
  flag: string;
}

export const makeTheme = (roof: string, flag: string): VillageTheme => ({
  id: `${roof}${flag}`.replace(/#/g, "").toLowerCase(),
  roof,
  flag,
});

/** Same as the migration's defaults; used until village_colors is loaded. */
export const DEFAULT_COLORS: Record<string, { roof: string; flag: string }> = {
  hemanshu:   { roof: "#2563eb", flag: "#60a5fa" }, // blue
  shailendra: { roof: "#7c3aed", flag: "#a78bfa" }, // purple
  kanishka:   { roof: "#16a34a", flag: "#4ade80" }, // green
  aarya:      { roof: "#db2777", flag: "#f472b6" }, // pink
  nirmal:     { roof: "#ea580c", flag: "#fb923c" }, // orange
  subhash:    { roof: "#dc2626", flag: "#f87171" }, // red
};

/** Villages whose owner has no character (e.g. a test bot) */
export const DEFAULT_THEME: VillageTheme = makeTheme("#b45309", "#f97316");

export function themeFor(
  characterId: string | null | undefined,
  colors: Record<string, VillageColorRow>,
): VillageTheme {
  if (!characterId) return DEFAULT_THEME;
  const c = colors[characterId] ?? DEFAULT_COLORS[characterId];
  return c ? makeTheme(c.roof, c.flag) : DEFAULT_THEME;
}
