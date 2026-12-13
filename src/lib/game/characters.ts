import type { HeroRole } from "./types";

export const ROLE_LABEL: Record<HeroRole, string> = {
  warrior: "Warrior",
  tank: "Tank",
  archer: "Archer",
  rogue: "Rogue",
  mage: "Mage",
  healer: "Healer",
};

/** Same formula as the SQL hero_stat(): base × (100 + growth × (level − 1)) / 100. */
export { heroStat } from "@shared/battle/heroes.ts";
