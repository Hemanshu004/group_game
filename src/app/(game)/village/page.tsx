"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { BUILDING_INFO } from "@/lib/game/buildings";
import { errMsg, fmtGold } from "@/lib/game/format";
import type { CharactersState, Village } from "@/lib/game/types";

const loadScene = () => import("@/game/scenes/VillageScene").then((m) => m.default);

export default function VillagePage() {
  const { me, setMe, troops, setStatusFromVillage } = useGame();
  const router = useRouter();
  const [heroState, setHeroState] = useState<CharactersState | null>(null);
  const [bridge] = useState(() => new Bridge<VillageEvents>());
  const [village, setVillage] = useState<Village | null>(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [ownedIds, setOwnedIds] = useState<string[]>([]);
  const [now, setNow] = useState(0); // set in an effect (no clock reads while prerendering)
  const prev = useRef<Village | null>(null);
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
      setVillage(v);
      setOffset(Date.parse(v.server_now) - Date.now());
      setMe(v.player);
      setStatusFromVillage(v);
    },
    [say, setMe, setStatusFromVillage],
  );

  // heroes state: the red badge on the Heroes button
  const loadHeroes = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("get_characters");
    if (data) setHeroState(data as CharactersState);
  }, []);

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("get_my_village");
    if (error) return say(error.message);
    const v = data as Village;
    accept(v);
    const { data: owned } = await sb
      .from("player_heroes")
      .select("character_id")
      .eq("player_id", v.player.id)
      .order("unlocked_at");
    setOwnedIds((owned ?? []).map((h) => h.character_id as string));
  }, [accept, say]);

  const { heroes, chief, theme } = useVillageCast(village, ownedIds);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    loadHeroes();
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [load, loadHeroes]);

  // keep the scene in sync
  useEffect(() => {
    if (village) bridge.emit("village", { village, clockOffset: offset, heroes, chief, theme });
  }, [bridge, village, offset, heroes, chief, theme]);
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
      bridge.on("tap", (id) => setSelected(id)),
      bridge.on("clear", (id) => clearObstacle(id)),
      bridge.on("collect", (id) => collect(id)),
      bridge.on("due", () => {
        window.clearTimeout(reloadTimer.current);
        reloadTimer.current = window.setTimeout(load, 400);
      }),
    ];
    return () => offs.forEach((o) => o());
  }, [bridge, collect, load, clearObstacle]);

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
