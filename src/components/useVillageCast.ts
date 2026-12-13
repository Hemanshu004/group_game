"use client";

import { useMemo } from "react";
import type { VillageChief, VillageHero } from "@/game/scenes/VillageScene";
import type { Village } from "@/lib/game/types";
import { heroLook } from "@/lib/game/progression";
import { useGame } from "./GameContext";

/**
 * Who stands in a village and its colours:
 * - chief: the owner's own (linked) character, always by the Town Hall (identity only)
 * - heroes: the heroes the owner OWNS, at the Hero Hall (the chief's character is shown once, as chief)
 * - theme: the owner's village colours (village_colors) for roofs, flags and wall trim
 */
export function useVillageCast(village: Village | null, ownedIds: string[]) {
  const { characters, skinOf, themeOf } = useGame();
  const ownerId = village?.player.id;
  const ownerChar = village?.player.character_id ?? null;
  return useMemo(() => {
    const owner = ownerChar ? characters[ownerChar] : null;
    const chief: VillageChief | null = owner
      ? (() => {
          const look = heroLook(owner, skinOf(ownerId, owner.id));
          return { id: owner.id, artPath: look.art, look, label: `${owner.name}'s village` };
        })()
      : null;
    const heroes: VillageHero[] = ownedIds
      .filter((id) => id !== ownerChar)
      .map((id) => characters[id])
      .filter(Boolean)
      .map((c) => {
        const look = heroLook(c, skinOf(ownerId, c.id));
        return { id: c.id, artPath: look.art, look };
      });
    return { chief, heroes, theme: themeOf(ownerChar) };
  }, [characters, skinOf, themeOf, ownerId, ownerChar, ownedIds]);
}
