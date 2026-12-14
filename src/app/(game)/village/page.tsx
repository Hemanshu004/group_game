"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import PhaserGame from "@/game/PhaserGame";
import { Bridge } from "@/game/bridge";
import type { VillageEvents } from "@/game/scenes/VillageScene";
import { useVillageCast } from "@/components/useVillageCast";
import { useGame } from "@/components/GameContext";
import { BuildingPanel } from "@/components/BuildingPanel";
import { BigButton, Toast } from "@/components/ui";
import { unlockBlocker } from "@/components/CharacterCards";
import { FeedToasts } from "@/components/FeedToasts";
import { BattleLog } from "@/components/BattleLog";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { Loading } from "@/components/Loading";
import { BUILDING_INFO } from "@/lib/game/buildings";
import { errMsg, fmtGold } from "@/lib/game/format";
import type { CharactersState, Village } from "@/lib/game/types";

const loadScene = () => import("@/game/scenes/VillageScene").then((m) => m.default);

export default function VillagePage() {
  const { me, setMe, troops, setStatusFromVillage, characters } = useGame();
  const router = useRouter();
  const [heroState, setHeroState] = useState<CharactersState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bridge] = useState(() => new Bridge<VillageEvents>());
  const [village, setVillage] = useState<Village | null>(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(0); // set in an effect (no clock reads while prerendering)
  const prev = useRef<Village | null>(null);
  /** When fresh data last arrived (an action's own answer makes the live echo unnecessary). */
  const freshAt = useRef(0);
  const reloadTimer = useRef<number | undefined>(undefined);

  const say = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600);
  }, []);

  const accept = useCallback(
    (v: Village) => {
      // celebrate finished upgrades
      const before = prev.current;
      if (before) {
        for (const b of v.buildings) {
          const old = before.buildings.find((x) => x.id === b.id);
          if (old && b.level > old.level) say(`${BUILDING_INFO[b.type].name} reached level ${b.level}!`);
        }
      }
      prev.current = v;
      freshAt.current = Date.now();
      setVillage(v);
      setOffset(Date.parse(v.server_now) - Date.now());
      setMe(v.player);
      setStatusFromVillage(v);
    },
    [say, setMe, setStatusFromVillage],
  );

  // heroes: who stands at the Hero Hall + the red badge on the Heroes button
  const loadHeroes = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("get_characters");
    if (!error && data) setHeroState(data as CharactersState); // a failed load keeps the heroes on screen
    else if (error) setLoadError(errMsg(error));
  }, []);

  const loadVillage = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("get_my_village");
    if (error) {
      // keep what is on screen; only say something if there is nothing to show yet
      if (!prev.current) setLoadError(errMsg(error));
      return;
    }
    setLoadError(null);
    accept(data as Village);
  }, [accept]);

  const load = useCallback(() => Promise.all([loadVillage(), loadHeroes()]), [loadVillage, loadHeroes]);

  // live: changes from elsewhere (a raid, another device, a finished timer) arrive without a refresh
  useLive(["me", "buildings", "army", "heroes", "chests"], (t) => {
    if (t === "resume") return void load();
    if (t === "heroes" || t === "chests") return void loadHeroes();
    if (Date.now() - freshAt.current > 1500) void loadVillage();
  });

  const ownedIds = useMemo(
    () => (heroState ? heroState.characters.filter((c) => c.owned).map((c) => c.id) : []),
    [heroState],
  );
  const { heroes, chief, theme } = useVillageCast(village, ownedIds);
  const ready = Boolean(village && heroState && Object.keys(characters).length);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [load]);

  // keep the scene in sync (only once the heroes are known too, so they never pop in and out)
  useEffect(() => {
    if (village && ready) bridge.emit("village", { village, clockOffset: offset, heroes, chief, theme });
  }, [bridge, village, ready, offset, heroes, chief, theme]);
  useEffect(() => bridge.emit("select", selected), [bridge, selected]);

  const collect = useCallback(
    async (id: string) => {
      setBusy(true);
      const { data, error } = await supabaseBrowser().rpc("collect_gold", { p_building: id });
      setBusy(false);
      if (error) return say(errMsg(error));
      const r = data as { gained: number; storage_full: boolean; village: Village };
      accept(r.village);
      if (r.gained > 0) say(`+${fmtGold(r.gained)} gold${r.storage_full ? " (storage full!)" : ""}`);
      else if (r.storage_full) say("Gold storage is full. Upgrade your Vault or Town Hall.");
    },
    [accept, say],
  );

  const upgrade = useCallback(
    async (id: string) => {
      setBusy(true);
      const { data, error } = await supabaseBrowser().rpc("start_upgrade", { p_building: id });
      setBusy(false);
      if (error) return say(errMsg(error));
      accept(data as Village);
      say("Upgrade started 🔨");
    },
    [accept, say],
  );

  const troopAct = useCallback(
    async (fn: "train_troops" | "dismiss_troops", args: Record<string, unknown>, ok: string) => {
      setBusy(true);
      const { data, error } = await supabaseBrowser().rpc(fn, args);
      setBusy(false);
      if (error) return say(errMsg(error));
      accept(data as Village);
      say(ok);
    },
    [accept, say],
  );

  const clearObstacle = useCallback(
    async (id: number) => {
      const { data, error } = await supabaseBrowser().rpc("clear_obstacle", { p_obstacle: id });
      if (error) return say(errMsg(error));
      const r = data as { reward: number; gold: number; cleared: Record<string, string> };
      if (village) accept({ ...village, player: { ...village.player, gold: r.gold }, cleared_obstacles: r.cleared });
      if (r.reward <= 0) say("Cleared! Your gold storage is full, so no gold this time.");
    },
    [accept, say, village],
  );

  useEffect(() => {
    const offs = [
      bridge.on("tap", (id) => {
        // the Voice Tower opens its own screen (every hero's voice pack); upgrades: /village?select=voice_studio
        const t = id ? prev.current?.buildings.find((x) => x.id === id) : null;
        if (t?.type === "voice_studio" && t.level > 0) router.push("/voices");
        else setSelected(id);
      }),
      bridge.on("clear", (id) => clearObstacle(id)),
      bridge.on("collect", (id) => collect(id)),
      bridge.on("due", () => {
        window.clearTimeout(reloadTimer.current);
        reloadTimer.current = window.setTimeout(load, 400);
      }),
    ];
    return () => offs.forEach((o) => o());
  }, [bridge, collect, load, clearObstacle, router]);

  // /village?select=<building type or id>: open that building's panel (e.g. "Upgrade the Voice Tower")
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("select");
    if (!want || !village) return;
    const hit = village.buildings.find((x) => x.id === want || x.type === want);
    window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (hit) setSelected(hit.id);
  }, [village]);

  const serverNow = now + offset;
  const b = village?.buildings.find((x) => x.id === selected) ?? null;
  // red badge: a hero you can afford to unlock now, or a free chest waiting
  const heroAffordable = Boolean(
    heroState && heroState.characters.some((c) => !c.owned) && unlockBlocker(heroState.next_unlock, me?.gold ?? 0) === null,
  );
  const heroBadge = Boolean(heroState && (heroAffordable || heroState.daily_chest_ready || heroState.chests.length > 0));

  return (
    <>
      <PhaserGame loadScene={loadScene} bridge={bridge} background="#6fb83a" />
      {!ready && <Loading label="Loading your village…" error={loadError} onRetry={() => void load()} />}

      {village?.army && village.army.capacity > 0 && (
        <div className="pointer-events-none fixed left-2 top-[4.5rem] z-20 rounded-xl border-2 border-white/80 bg-slate-900/75 px-2.5 py-1 text-sm font-extrabold text-white sm:left-3 sm:top-24">
          ⚔️ Army {village.army.used}/{village.army.capacity}
        </div>
      )}

      {/* who raided me: replays + Revenge (under the army chip) */}
      <BattleLog className="top-[6.6rem] sm:top-[8.3rem]" hidden={Boolean(b)} />

      {/* group feed: new events as toasts + 📜 Activity, above the Attack button */}
      <FeedToasts className="bottom-[6.5rem] sm:bottom-32 short:bottom-[5.5rem]" hidden={Boolean(b)} />

      {/* bottom controls (hidden on small screens while a building panel is open) */}
      <div className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 items-end justify-between p-3 sm:p-4 ${b ? "hidden sm:flex" : "flex"}`}>
        <BigButton
          wide
          onClick={() => router.push("/map")}
          label="Attack"
          icon="⚔️"
          color="linear-gradient(#f97316, #dc2626)"
          edge="#991b1b"
        />
        <div className={b ? "sm:mr-[25rem]" : ""}>
          <BigButton wide onClick={() => router.push("/characters")} label="Heroes" icon="🦸" color="linear-gradient(#38bdf8, #2563eb)" edge="#1e40af" badge={heroBadge} />
        </div>
      </div>

      {b && village && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center p-3 sm:bottom-auto sm:left-auto sm:right-3 sm:top-28 sm:p-0">
          <BuildingPanel
            b={b}
            village={village}
            serverNow={serverNow}
            busy={busy}
            troops={troops}
            onUpgrade={() => upgrade(b.id)}
            onCollect={() => collect(b.id)}
            onClose={() => setSelected(null)}
            onTrain={(troop) =>
              troopAct("train_troops", { p_troop: troop, p_count: 1 }, `+1 ${troops.find((t) => t.id === troop)?.name ?? troop} ⚔️`)
            }
            onDismiss={(troop) => troopAct("dismiss_troops", { p_troop: troop, p_count: 1 }, "Troop dismissed")}
          />
        </div>
      )}

      <Toast message={toast} />
    </>
  );
}
