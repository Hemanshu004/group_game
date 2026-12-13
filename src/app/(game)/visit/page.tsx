"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import PhaserGame from "@/game/PhaserGame";
import { Bridge } from "@/game/bridge";
import type { VillageEvents } from "@/game/scenes/VillageScene";
import { useVillageCast } from "@/components/useVillageCast";
import { useGame } from "@/components/GameContext";
import { BuildingPanel } from "@/components/BuildingPanel";
import { Button } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errMsg } from "@/lib/game/format";
import type { Village } from "@/lib/game/types";

const loadScene = () => import("@/game/scenes/VillageScene").then((m) => m.default);

/** Read-only view of a friend's village (from the world map). */
export default function VisitPage() {
  return (
    <Suspense fallback={null}>
      <VisitView />
    </Suspense>
  );
}

function VisitView() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const { me, characters, troops } = useGame();
  const [bridge] = useState(() => new Bridge<VillageEvents>());
  const [village, setVillage] = useState<Village | null>(null);
  const [offset, setOffset] = useState(0);
  const [ownedIds, setOwnedIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    if (!id) return;
    const sb = supabaseBrowser();
    const [{ data, error: e }, { data: owned }] = await Promise.all([
      sb.rpc("get_village", { p_player: id }),
      sb.from("player_heroes").select("character_id").eq("player_id", id).order("unlocked_at"),
    ]);
    if (e) return setError(errMsg(e));
    const v = data as Village;
    setVillage(v);
    setOffset(Date.parse(v.server_now) - Date.now());
    setOwnedIds((owned ?? []).map((h) => h.character_id as string));
  }, [id]);

  // your own village opens the editable screen
  useEffect(() => {
    if (me && id === me.id) router.replace("/village");
  }, [me, id, router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [load]);

  const ownerChar = village?.player.character_id;
  const { heroes, chief, theme } = useVillageCast(village, ownedIds);

  useEffect(() => {
    if (village) bridge.emit("village", { village, clockOffset: offset, heroes, chief, theme });
  }, [bridge, village, offset, heroes, chief, theme]);
  useEffect(() => bridge.emit("select", selected), [bridge, selected]);
  useEffect(() => {
    const offs = [
      bridge.on("tap", (bid) => setSelected(bid)),
      bridge.on("due", () => window.setTimeout(load, 400)),
    ];
    return () => offs.forEach((o) => o());
  }, [bridge, load]);

  const owner = ownerChar ? characters[ownerChar] : null;
  const name = owner?.name ?? village?.player.display_name ?? "";
  const b = village?.buildings.find((x) => x.id === selected) ?? null;

  if (!id || error) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="rounded-3xl bg-white p-6 text-center shadow">
          <p className="font-bold text-slate-600">{error ?? "No village picked."}</p>
          <Button className="mt-4" onClick={() => router.push("/map")}>Back to the map</Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <PhaserGame loadScene={loadScene} bridge={bridge} background="#6fb83a" />

      {village && (
        <div className="fixed left-2 top-[4.5rem] z-20 flex flex-col gap-2 sm:left-3 sm:top-24">
          <div className="rounded-2xl bg-white/90 px-3 py-2 shadow">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-400">Visiting</div>
            <div className="font-display text-xl" style={{ color: owner?.color }}>
              {name}&apos;s village
            </div>
            <div className="text-sm font-bold text-slate-600">
              🏛️ Town Hall {village.player.town_hall_level} · 🏆 {village.player.trophies}
            </div>
          </div>
          <Button variant="ghost" className="w-fit px-3 py-1.5 text-sm" onClick={() => router.push("/map")}>
            ← World map
          </Button>
        </div>
      )}

      {b && village && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center p-3 sm:bottom-auto sm:left-auto sm:right-3 sm:top-28 sm:p-0">
          <BuildingPanel
            b={b}
            village={village}
            serverNow={now + offset}
            busy={false}
            troops={troops}
            readOnly
            onClose={() => setSelected(null)}
          />
        </div>
      )}
    </>
  );
}
