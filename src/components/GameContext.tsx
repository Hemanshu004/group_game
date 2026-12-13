"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { CharacterDef, MyStatus, Player, TroopDef, Village } from "@/lib/game/types";
import { themeFor, type VillageColorRow, type VillageTheme } from "@/lib/game/themes";
import { fmtGold } from "@/lib/game/format";
import { Toast } from "./ui";
import { setVoicePlayer } from "@/lib/audio/voice";
import { skinDef, type ProgressionConfig, type SkinDef } from "@/lib/game/progression";

interface GameState {
  me: Player | null;
  /** All six characters, by id. */
  characters: Record<string, CharacterDef>;
  myCharacter: CharacterDef | null;
  /** Troop types (troop_defs), sorted. */
  troops: TroopDef[];
  /** hero_progression_config (null until loaded). */
  config: ProgressionConfig | null;
  /** The skin a player's copy of a character is wearing (null = default look). */
  skinOf: (playerId: string | undefined, characterId: string | null | undefined) => SkinDef | null;
  refreshSkins: () => Promise<void>;
  /** Village colours for a character's owner (roofs, flags, wall trim). */
  themeOf: (characterId: string | null | undefined) => VillageTheme;
  refreshColors: () => Promise<void>;
  /** Top bar: storage, builders, player level (null until loaded). */
  status: MyStatus | null;
  refreshStatus: () => Promise<void>;
  /** The village screen hands over fresher numbers after every action. */
  setStatusFromVillage: (v: Village) => void;
  isAdmin: boolean;
  groupName: string;
  refreshMe: () => Promise<void>;
  setMe: (p: Player) => void;
}

const Ctx = createContext<GameState | null>(null);

export function useGame() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useGame must be used inside <GameProvider>");
  return v;
}

export function GameProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [me, setMe] = useState<Player | null>(null);
  // voice settings are kept per player
  useEffect(() => setVoicePlayer(me?.id), [me?.id]);
  const [characters, setCharacters] = useState<Record<string, CharacterDef>>({});
  const [isAdmin, setIsAdmin] = useState(false);
  const [groupName, setGroupName] = useState("Gang Clash");
  const [config, setConfig] = useState<ProgressionConfig | null>(null);
  const [skins, setSkins] = useState<Record<string, string>>({});
  const [troops, setTroops] = useState<TroopDef[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [colors, setColors] = useState<Record<string, VillageColorRow>>({});
  const [status, setStatus] = useState<MyStatus | null>(null);
  const bonusAsked = useRef(false);

  const refreshColors = useCallback(async () => {
    const { data } = await supabaseBrowser().from("village_colors").select("character_id, roof, flag");
    setColors(Object.fromEntries(((data ?? []) as VillageColorRow[]).map((r) => [r.character_id, r])));
  }, []);

  const refreshStatus = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("my_status");
    if (data) setStatus(data as MyStatus);
  }, []);

  const setStatusFromVillage = useCallback((v: Village) => {
    if (v.visit) return;
    setStatus({
      capacity: v.capacity,
      builders: v.builders,
      busy_builders: v.busy_builders,
      player_level: v.player_level ?? 1,
    });
  }, []);

  const refreshSkins = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("hero_skins");
    const rows = (data ?? []) as { player_id: string; character_id: string; skin: string }[];
    setSkins(Object.fromEntries(rows.map((r) => [`${r.player_id}/${r.character_id}`, r.skin])));
  }, []);

  const refreshMe = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) {
      router.replace("/login");
      return;
    }
    const [{ data: player }, { data: admin }, { data: settings }, { data: defs }, { data: cfg }, { data: troopRows }] = await Promise.all([
      sb.from("players").select("*").eq("id", auth.user.id).maybeSingle(),
      sb.rpc("is_admin"),
      sb.from("game_settings").select("group_name").maybeSingle(),
      sb.from("character_defs").select("*").order("sort"),
      sb.from("hero_progression_config").select("key, value"),
      sb.from("troop_defs").select("*").order("sort"),
    ]);
    if (!player) {
      router.replace("/login?error=not_allowed");
      return;
    }
    setIsAdmin(Boolean(admin));
    if (settings?.group_name) setGroupName(settings.group_name);
    setCharacters(Object.fromEntries(((defs ?? []) as CharacterDef[]).map((c) => [c.id, c])));
    const cfgRows = (cfg ?? []) as { key: string; value: unknown }[];
    if (cfgRows.length) setConfig(Object.fromEntries(cfgRows.map((r) => [r.key, r.value])) as unknown as ProgressionConfig);
    setTroops((troopRows ?? []) as TroopDef[]);
    if (player.character_id) {
      refreshSkins();
      refreshColors();
      refreshStatus();
    }
    setMe(player as Player);
    // Daily login bonus: once per IST day, granted server-side.
    if (player.character_id && !bonusAsked.current) {
      bonusAsked.current = true;
      const { data: bonus } = await sb.rpc("claim_daily_bonus");
      const r = bonus as { granted: boolean; gold: number } | null;
      if (r?.granted) {
        const { data: fresh } = await sb.from("players").select("*").eq("id", auth.user.id).maybeSingle();
        if (fresh) setMe(fresh as Player);
        setToast(`☀️ Daily bonus: +${fmtGold(r.gold)} gold`);
        window.setTimeout(() => setToast(null), 3500);
      }
    }
    // Not linked to a character yet: only the admin may still open Settings.
    if (!player.character_id && !(admin && window.location.pathname.startsWith("/settings"))) {
      router.replace("/unlinked");
    }
  }, [router, refreshSkins, refreshColors, refreshStatus]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshMe();
  }, [refreshMe]);

  // Re-check when navigating (e.g. the admin just linked themselves)
  useEffect(() => {
    if (me && !me.character_id && !(isAdmin && path.startsWith("/settings"))) router.replace("/unlinked");
  }, [path, me, isAdmin, router]);

  const myCharacter = useMemo(
    () => (me?.character_id ? (characters[me.character_id] ?? null) : null),
    [me, characters],
  );

  const skinOf = useCallback(
    (playerId: string | undefined, characterId: string | null | undefined) =>
      playerId && characterId ? skinDef(config, skins[`${playerId}/${characterId}`]) : null,
    [config, skins],
  );

  const themeOf = useCallback((characterId: string | null | undefined) => themeFor(characterId, colors), [colors]);

  return (
    <Ctx.Provider
      value={{
        me, characters, myCharacter, troops, config, skinOf, refreshSkins, themeOf, refreshColors,
        status, refreshStatus, setStatusFromVillage, isAdmin, groupName, refreshMe, setMe,
      }}
    >
      {children}
      <Toast message={toast} />
    </Ctx.Provider>
  );
}
