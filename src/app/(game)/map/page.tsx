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
import { useLive } from "@/lib/live";
import { Loading } from "@/components/Loading";
import { ROLE_LABEL } from "@/lib/game/characters";
import { Stars } from "@/components/GearUI";
import { heroLook, heroStats, skinArt, statRows } from "@/lib/game/progression";
import type { Gear, Player } from "@/lib/game/types";
import { FeedToasts } from "@/components/FeedToasts";
import type { AttackStatus } from "@/lib/game/battle";

const loadScene = () => import("@/game/scenes/WorldMapScene").then((m) => m.default);

type Row = Pick<Player, "id" | "display_name" | "is_bot" | "character_id" | "town_hall_level" | "trophies" | "map_spot"> & {
  shield_until: string | null;
};
type HeroRow = { player_id: string; character_id: string; level: number; stars: number };
type GearRow = Pick<Gear, "slot" | "rarity" | "level" | "equipped_on"> & { player_id: string };

export default function WorldMapPage() {
  const { me, characters, config, skinOf, themeOf } = useGame();
  const router = useRouter();
  const [bridge] = useState(() => new Bridge<MapEvents>());
  const [rows, setRows] = useState<Row[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [heroRows, setHeroRows] = useState<HeroRow[]>([]);
  const [gearRows, setGearRows] = useState<GearRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [attack, setAttack] = useState<{ id: string; s: AttackStatus } | null>(null);

  // the villages load at once, in parallel with the app's start-up call (one round trip less)
  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const [{ data, error }, { data: h, error: he }, { data: g, error: ge }] = await Promise.all([
      sb.from("players")
        .select("id, display_name, is_bot, character_id, town_hall_level, trophies, map_spot, shield_until")
        .order("map_spot"),
      sb.from("player_heroes").select("player_id, character_id, level, stars"),
      sb.from("player_gear").select("player_id, slot, rarity, level, equipped_on").not("equipped_on", "is", null),
    ]);
    // a failed reload keeps the map as it is (no empty island while the phone wakes up)
    if (error || he || ge || !data) {
      const e = error ?? he ?? ge;
      setLoadError(e ? `${e.message}` : "no data");
      return;
    }
    setLoadError(null);
    setHeroRows((h ?? []) as HeroRow[]);
    setGearRows((g ?? []) as GearRow[]);
    setRows(data as Row[]);
  }, []);

  // draw them once the characters (start-up call) are known too
  const myId = me?.id;
  const ready = Boolean(myId && rows.length && Object.keys(characters).length);
  useEffect(() => {
    if (!ready) return;
    bridge.emit(
      "players",
      rows.map<MapPlayer>((r) => {
        const c = r.character_id ? characters[r.character_id] : null;
        const look = c ? heroLook(c, skinOf(r.id, c.id)) : null;
        return {
          id: r.id,
          name: c?.name ?? r.display_name,
          isBot: r.is_bot,
          isMe: r.id === myId,
          th: r.town_hall_level,
          trophies: r.trophies,
          spot: r.map_spot,
          characterArt: look?.art ?? null,
          characterColor: c?.color ?? null,
          characterId: c?.id ?? null,
          look,
          theme: themeOf(r.character_id),
          shielded: Boolean(r.shield_until && Date.parse(r.shield_until) > Date.now()),
        };
      }),
    );
  }, [ready, rows, myId, characters, bridge, skinOf, themeOf]);

  // live: Town Halls, trophies, heroes of everyone
  useLive(["players", "heroes", "battles"], () => void load());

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

  // may I attack the village I tapped (and if not, why)?
  useEffect(() => {
    if (!selected || selected === me?.id) return;
    let live = true;
    void supabaseBrowser()
      .rpc("attack_status", { p_target: selected })
      .then(({ data, error }) => live && !error && setAttack({ id: selected, s: data as AttackStatus }));
    return () => {
      live = false;
    };
  }, [selected, me?.id]);

  const r = rows.find((x) => x.id === selected);
  const st = attack && attack.id === selected ? attack.s : null;
  const c = r?.character_id ? characters[r.character_id] : null;
  const isMe = r?.id === me?.id;
  const skin = r && c ? skinOf(r.id, c.id) : null;
  const hero = r && c ? heroRows.find((h) => h.player_id === r.id && h.character_id === c.id) : undefined;
  const heroGear = r && c ? gearRows.filter((g) => g.player_id === r.id && g.equipped_on === c.id) : [];

  return (
    <>
      <PhaserGame loadScene={loadScene} bridge={bridge} background="#3b9ad9" />
      {!ready && <Loading label="Loading the island…" error={loadError} onRetry={() => void load()} />}

      {/* group feed: new events as toasts + 📜 Activity (hidden on phones while a village popup is open) */}
      <FeedToasts className="bottom-3" hidden={Boolean(r)} />

      {r && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center p-3 sm:bottom-auto sm:left-auto sm:right-3 sm:top-28 sm:p-0">
          <Panel className="w-full max-w-sm">
            <div className="flex gap-3">
              {c && <CharacterArt src={skinArt(c, skin)} name={c.name} voiceId={c.id} width={80} skin={skin} className="-my-2" />}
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
                  {st?.code === "shielded" && <Pill className="bg-sky-100 text-sky-700">🛡️ Shield</Pill>}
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
                  <Button
                    variant="danger"
                    disabled={!st?.ok}
                    title={st?.reason ?? "Scout and attack"}
                    onClick={() => router.push(`/attack?id=${r.id}`)}
                  >
                    {st && !st.ok ? "🚫 Attack" : "Attack"}
                  </Button>
                </>
              )}
              <Button variant="ghost" onClick={() => setShowProfile((v) => !v)}>Profile</Button>
            </div>
            {!isMe && st && (
              <p className={`mt-2 text-center text-xs font-bold ${st.ok ? "text-slate-400" : "text-red-600"}`}>
                {st.ok ? "⚔️ Ready to attack" : `🚫 ${st.reason}`}
              </p>
            )}
          </Panel>
        </div>
      )}
    </>
  );
}
