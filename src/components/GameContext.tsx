"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { CharacterDef, MyStatus, Player, TroopDef, Village } from "@/lib/game/types";
import { themeFor, type VillageColorRow, type VillageTheme } from "@/lib/game/themes";
import { fmtGold } from "@/lib/game/format";
import { Toast } from "./ui";
import { setVoicePlayer } from "@/lib/audio/voice";
import { startLive, useLive } from "@/lib/live";
import { maybeReloadAfterNavigation, watchVersion } from "@/lib/appVersion";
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
  /** Start-up progress / error (the whole app waits for it). */
  boot: BootState;
  setMe: (p: Player) => void;
}

export type BootState = { state: "loading"; step: string } | { state: "error"; reason: string } | { state: "ok" };

/** Nothing at start-up may wait for ever: after this long it counts as failed (with the reason). */
const BOOT_TIMEOUT = 8000;
function withTimeout<T>(p: PromiseLike<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error(`no answer after ${ms / 1000} s while ${what}`)), ms);
    Promise.resolve(p).then(
      (v) => (window.clearTimeout(t), resolve(v)),
      (e) => (window.clearTimeout(t), reject(e)),
    );
  });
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
  const meRef = useRef<Player | null>(null);
  const [boot, setBoot] = useState<BootState>({ state: "loading", step: "Starting…" });

  const refreshColors = useCallback(async () => {
    const { data, error } = await supabaseBrowser().from("village_colors").select("character_id, roof, flag");
    if (!error && data) setColors(Object.fromEntries((data as VillageColorRow[]).map((r) => [r.character_id, r])));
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

  const applySkins = useCallback((rows: { player_id: string; character_id: string; skin: string }[]) => {
    setSkins(Object.fromEntries(rows.map((r) => [`${r.player_id}/${r.character_id}`, r.skin])));
  }, []);

  const refreshSkins = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("hero_skins");
    if (!error && Array.isArray(data)) applySkins(data);
  }, [applySkins]);

  /** Just my players row (gold, trophies, Town Hall …) + the top-bar status. */
  const refreshPlayer = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data: s } = await sb.auth.getSession();
    const uid = s.session?.user.id;
    if (!uid) return;
    const [{ data: player, error }] = await Promise.all([
      sb.from("players").select("*").eq("id", uid).maybeSingle(),
      refreshStatus(),
    ]);
    if (!error && player) setMe(player as Player);
  }, [refreshStatus]);

  const retryTimer = useRef<number | undefined>(undefined);
  const refreshMeRef = useRef<() => Promise<void>>(async () => {});
  const retries = useRef(0);

  /**
   * Everything the app needs when it opens, in one call (game_boot). A failed request (phone just
   * woke up, flaky signal, login token being refreshed) never replaces good data with empty lists:
   * the old data stays on screen and the load is retried.
   */
  const refreshMe = useCallback(async () => {
    const sb = supabaseBrowser();
    window.clearTimeout(retryTimer.current);
    const firstLoad = !meRef.current;
    /** Show the reason (first load only: later reloads keep the screen and retry quietly). */
    const fail = (reason: string, err?: unknown) => {
      console.error(`[game] start-up failed: ${reason}`, err ?? "");
      if (firstLoad) setBoot({ state: "error", reason });
      const wait = Math.min(15000, 2000 * 2 ** retries.current++);
      retryTimer.current = window.setTimeout(() => void refreshMeRef.current(), wait);
    };
    if (firstLoad) setBoot((b) => (b.state === "error" ? b : { state: "loading", step: "Checking your login…" }));

    try {
      // the login is stored on this device: no network needed to know who I am
      const { data: sess } = await withTimeout(sb.auth.getSession(), BOOT_TIMEOUT, "checking your login");
      const user = sess.session?.user;
      if (!user) {
        // signed out (or the login expired for good): the server check sends us to /login
        const { data: again, error } = await withTimeout(sb.auth.getUser(), BOOT_TIMEOUT, "checking your login");
        if (!again.user && !error?.message?.match(/fetch|network/i)) router.replace("/login");
        else fail(`could not check your login (${error?.message ?? "no answer"})`, error);
        return;
      }
      if (firstLoad) setBoot({ state: "loading", step: "Loading your game…" });

      type Boot = {
        player: Player | null; is_admin: boolean; group_name: string | null; characters: CharacterDef[];
        config: Record<string, unknown>; troops: TroopDef[]; colors: VillageColorRow[] | null;
        skins: { player_id: string; character_id: string; skin: string }[] | null; status: MyStatus | null; bonus_due: boolean;
      };
      let boot: Boot | null = null;
      const r = await withTimeout(sb.rpc("game_boot"), BOOT_TIMEOUT, "loading the game (game_boot)");
      if (!r.error) boot = r.data as Boot;
      else {
        // game_boot missing (migration 18 not run) or failing: the old separate reads still work
        console.warn(`[game] game_boot failed (${r.error.code}: ${r.error.message}); using the separate reads`);
        const [p, a, st, d, c, t, col, sk, ms] = await withTimeout(
          Promise.all([
            sb.from("players").select("*").eq("id", user.id).maybeSingle(),
            sb.rpc("is_admin"),
            sb.from("game_settings").select("group_name").maybeSingle(),
            sb.from("character_defs").select("*").order("sort"),
            sb.from("hero_progression_config").select("key, value"),
            sb.from("troop_defs").select("*").order("sort"),
            sb.from("village_colors").select("character_id, roof, flag"),
            sb.rpc("hero_skins"),
            sb.rpc("my_status"),
          ]),
          BOOT_TIMEOUT,
          "loading the game",
        );
        const bad = [p, d, c, t].find((x) => x.error)?.error;
        if (bad) return fail(`${bad.message}${bad.code ? ` (${bad.code})` : ""}`, bad);
        const pl = p.data as Player | null;
        boot = {
          player: pl, is_admin: Boolean(a.data), group_name: st.data?.group_name ?? null,
          characters: (d.data ?? []) as CharacterDef[],
          config: Object.fromEntries(((c.data ?? []) as { key: string; value: unknown }[]).map((x) => [x.key, x.value])),
          troops: (t.data ?? []) as TroopDef[], colors: col.error ? null : (col.data as VillageColorRow[]),
          skins: Array.isArray(sk.data) ? sk.data : null, status: (ms.data as MyStatus) ?? null,
          bonus_due: Boolean(pl?.character_id),
        };
      }
      retries.current = 0;

      const player = boot.player;
      if (!player) {
        router.replace("/login?error=not_allowed");
        return;
      }
      setIsAdmin(Boolean(boot.is_admin));
      if (boot.group_name) setGroupName(boot.group_name);
      if (boot.characters?.length) setCharacters(Object.fromEntries(boot.characters.map((c) => [c.id, c])));
      if (boot.config && Object.keys(boot.config).length) setConfig(boot.config as unknown as ProgressionConfig);
      if (boot.troops?.length) setTroops(boot.troops);
      if (boot.colors) setColors(Object.fromEntries(boot.colors.map((x) => [x.character_id, x])));
      if (boot.skins) applySkins(boot.skins);
      if (boot.status) setStatus(boot.status);
      meRef.current = player;
      setMe(player);
      setBoot({ state: "ok" });
      // Daily login bonus: once per IST day, granted server-side.
      if (player.character_id && boot.bonus_due && !bonusAsked.current) {
        bonusAsked.current = true;
        const { data: bonus } = await sb.rpc("claim_daily_bonus");
        const b = bonus as { granted: boolean; gold: number } | null;
        if (b?.granted) {
          await refreshPlayer();
          setToast(`☀️ Daily bonus: +${fmtGold(b.gold)} gold`);
          window.setTimeout(() => setToast(null), 3500);
        }
      }
      // Not linked to a character yet: only the admin may still open Settings.
      if (!player.character_id && !(boot.is_admin && window.location.pathname.startsWith("/settings"))) {
        router.replace("/unlinked");
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e), e);
    }
  }, [router, applySkins, refreshPlayer]);
  useEffect(() => {
    refreshMeRef.current = refreshMe;
  });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshMe();
    return () => window.clearTimeout(retryTimer.current);
  }, [refreshMe]);

  // live: my row changed (gold, trophies…) → reload it; buildings / heroes → builders + level
  useEffect(() => startLive(me?.id ?? null), [me?.id]);
  useLive(["me", "buildings", "heroes", "resume"], (t) => {
    if (t === "resume") void refreshMe();
    else if (t === "me") void refreshPlayer();
    else {
      void refreshStatus();
      if (t === "heroes") void refreshSkins();
    }
  });

  // the game engine (Phaser, ~310 KB) downloads in the background once the app is idle,
  // so the World map / Village open at once even when the app was opened on another tab
  useEffect(() => {
    const go = () => void import("@/game/PhaserGame").then((m) => m.loadPhaser()).catch(() => {});
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(go);
    else window.setTimeout(go, 1500);
  }, []);

  // the service worker keeps the app's code, hero pictures and voices on the phone (faster loads)
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e) => console.warn("[game] service worker:", e));
  }, []);

  // new versions: reload by itself (never mid-battle)
  useEffect(() => watchVersion(), []);
  useEffect(() => maybeReloadAfterNavigation(), [path]);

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
        status, refreshStatus, setStatusFromVillage, isAdmin, groupName, refreshMe, setMe, boot,
      }}
    >
      {children}
      <Toast message={toast} />
    </Ctx.Provider>
  );
}
