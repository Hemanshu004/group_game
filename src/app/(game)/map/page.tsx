"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PhaserGame from "@/game/PhaserGame";
import { Bridge } from "@/game/bridge";
import type { MapEvents, MapPlayer } from "@/game/scenes/WorldMapScene";
import { useGame } from "@/components/GameContext";
import { CharacterArt } from "@/components/CharacterArt";
import { Button, Panel, Pill } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ROLE_LABEL } from "@/lib/game/characters";
import { Stars } from "@/components/GearUI";
import { heroLook, heroStats, skinArt, statRows } from "@/lib/game/progression";
import type { FeedItem, Gear, Player } from "@/lib/game/types";

const loadScene = () => import("@/game/scenes/WorldMapScene").then((m) => m.default);

type Row = Pick<Player, "id" | "display_name" | "is_bot" | "character_id" | "town_hall_level" | "trophies" | "map_spot">;
type HeroRow = { player_id: string; character_id: string; level: number; stars: number };
type GearRow = Pick<Gear, "slot" | "rarity" | "level" | "equipped_on"> & { player_id: string };

export default function WorldMapPage() {
  const { me, characters, config, skinOf, themeOf } = useGame();
  const router = useRouter();
  const [bridge] = useState(() => new Bridge<MapEvents>());
  const [rows, setRows] = useState<Row[]>([]);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [heroRows, setHeroRows] = useState<HeroRow[]>([]);
  const [gearRows, setGearRows] = useState<GearRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  const load = useCallback(async () => {
    if (!me || !Object.keys(characters).length) return;
    const sb = supabaseBrowser();
    const [{ data }, { data: f }, { data: h }, { data: g }] = await Promise.all([
      sb.from("players")
        .select("id, display_name, is_bot, character_id, town_hall_level, trophies, map_spot")
        .order("map_spot"),
      sb.from("feed").select("id, kind, text, created_at").order("created_at", { ascending: false }).limit(6),
      sb.from("player_heroes").select("player_id, character_id, level, stars"),
      sb.from("player_gear").select("player_id, slot, rarity, level, equipped_on").not("equipped_on", "is", null),
    ]);
    setHeroRows((h ?? []) as HeroRow[]);
    setGearRows((g ?? []) as GearRow[]);
    const list = (data ?? []) as Row[];
    setRows(list);
    setFeed((f ?? []) as FeedItem[]);
    bridge.emit(
      "players",
      list.map<MapPlayer>((r) => {
        const c = r.character_id ? characters[r.character_id] : null;
        const look = c ? heroLook(c, skinOf(r.id, c.id)) : null;
        return {
          id: r.id,
          name: c?.name ?? r.display_name,
          isBot: r.is_bot,
          isMe: r.id === me.id,
          th: r.town_hall_level,
          trophies: r.trophies,
          spot: r.map_spot,
          characterArt: look?.art ?? null,
          characterColor: c?.color ?? null,
          look,
          theme: themeOf(r.character_id),
        };
      }),
    );
  }, [me, characters, bridge, skinOf, themeOf]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useEffect(
    () =>
      bridge.on("tap", (id) => {
        setSelected(id);
        setShowProfile(false);
      }),
    [bridge],
  );

  const r = rows.find((x) => x.id === selected);
  const c = r?.character_id ? characters[r.character_id] : null;
  const isMe = r?.id === me?.id;
  const skin = r && c ? skinOf(r.id, c.id) : null;
  const hero = r && c ? heroRows.find((h) => h.player_id === r.id && h.character_id === c.id) : undefined;
  const heroGear = r && c ? gearRows.filter((g) => g.player_id === r.id && g.equipped_on === c.id) : [];

  return (
    <>
      <PhaserGame loadScene={loadScene} bridge={bridge} background="#3b9ad9" />

      {feed.length > 0 && !r && (
        <div className="pointer-events-none fixed bottom-3 left-3 z-10 hidden max-w-xs flex-col gap-1 sm:flex">
          {feed.map((f) => (
            <div key={f.id} className="rounded-xl bg-white/85 px-3 py-1.5 text-xs font-bold text-slate-700 shadow">
              {f.text}
            </div>
          ))}
        </div>
      )}

      {r && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center p-3 sm:bottom-auto sm:left-auto sm:right-3 sm:top-28 sm:p-0">
          <Panel className="w-full max-w-sm">
            <div className="flex gap-3">
              {c && <CharacterArt src={skinArt(c, skin)} name={c.name} width={80} skin={skin} className="-my-2" />}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display truncate text-2xl">{c?.name ?? r.display_name}</h3>
                  <button onClick={() => setSelected(null)} className="text-2xl leading-none text-slate-400" aria-label="Close">×</button>
                </div>
                {r.is_bot && <p className="text-xs font-bold text-slate-400">{r.display_name}</p>}
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {c && (
                    <span className="rounded-full px-2.5 py-0.5 text-sm font-bold text-white" style={{ background: c.color }}>
                      {ROLE_LABEL[c.role]}
                    </span>
                  )}
                  {hero && <Pill>Lv {hero.level} · <Stars n={hero.stars} max={config?.stars.max ?? 5} /></Pill>}
                  <Pill>🏛️ TH {r.town_hall_level}</Pill>
                  <Pill>🏆 {r.trophies}</Pill>
                  {r.is_bot && <Pill className="bg-red-100 text-red-700">Test bot</Pill>}
                </div>
              </div>
            </div>

            {showProfile && c && (
              <div className="mt-3 rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">
                <p className="font-bold" style={{ color: c.color }}>{c.ability_name}</p>
                <p>{c.ability_desc}</p>
                <table className="mt-2 w-full">
                  <tbody>
                    {statRows(
                      c,
                      heroStats(c, { level: hero?.level ?? 1, stars: hero?.stars ?? 1, bondLevel: null, gear: heroGear }, config),
                    ).slice(0, -1).map(([k, v]) => (
                      <tr key={k}>
                        <td className="py-0.5 text-slate-500">{k}</td>
                        <td className="py-0.5 text-right font-bold">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-slate-400">Their hero right now (level, passive, stars, gear).</p>
              </div>
            )}

            <div className="mt-4 grid grid-cols-3 gap-2">
              {isMe ? (
                <Button className="col-span-2" onClick={() => router.push("/village")}>My village</Button>
              ) : (
                <>
                  <Button variant="ghost" onClick={() => router.push(`/visit?id=${r.id}`)}>Visit</Button>
                  <Button variant="danger" disabled title="Coming in Phase 3">Attack</Button>
                </>
              )}
              <Button variant="ghost" onClick={() => setShowProfile((v) => !v)}>Profile</Button>
            </div>
            {!isMe && <p className="mt-2 text-center text-xs text-slate-400">Attacking unlocks in the next update.</p>}
          </Panel>
        </div>
      )}
    </>
  );
}
