"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import PhaserGame from "@/game/PhaserGame";
import { Bridge } from "@/game/bridge";
import type { BattleEvents, BattleHero, BattleHud } from "@/game/scenes/BattleScene";
import { useGame } from "@/components/GameContext";
import { CharacterPortrait } from "@/components/CharacterArt";
import { onSpeaking, playVoiceSequence, stopVoice } from "@/lib/audio/voice";
import { Button, GoldCoin } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errMsg, fmtGold } from "@/lib/game/format";
import { heroLook, skinArt } from "@/lib/game/progression";
import type { Replay } from "@/lib/game/battle";
import { BATTLE_TICKS, TPS, snapshotSetup } from "@shared/battle/index.ts";
import type { Village } from "@/lib/game/types";

const loadScene = () => import("@/game/scenes/BattleScene").then((m) => m.default);

/** Watch a finished battle again: re-simulated from its seed + inputs, with the heroes' voices. */
export default function ReplayPage() {
  // a fresh replay every time the page is shown (see the attack page)
  const [run, setRun] = useState(0);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useLayoutEffect(() => setRun((r) => r + 1), []);
  return <Suspense fallback={null}>{run > 0 && <ReplayView key={run} />}</Suspense>;
}

function ReplayView() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const { me, characters, skinOf, themeOf } = useGame();
  const [bridge] = useState(() => new Bridge<BattleEvents>());
  const [rep, setRep] = useState<Replay | null>(null);
  const [layout, setLayout] = useState<Village["layout"] | null>(null);
  const [hud, setHud] = useState<BattleHud | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [take, setTake] = useState(0);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const stopLines = useRef<(() => void) | null>(null);

  useEffect(() => onSpeaking(setSpeaking), []);

  const load = useCallback(async () => {
    if (!id) return;
    const sb = supabaseBrowser();
    const { data, error: e } = await sb.rpc("get_battle_replay", { p_battle: id });
    if (e) return setError(errMsg(e));
    const r = data as Replay;
    const v = await sb.rpc("get_village", { p_player: r.defender.id });
    setLayout(v.error ? null : ((v.data as Village).layout ?? null));
    setRep(r);
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const heroOf = useCallback(
    (playerId: string, cid: string): BattleHero => {
      const c = characters[cid];
      const l = c ? heroLook(c, skinOf(playerId, cid)) : null;
      return { id: cid, artPath: l?.art ?? c?.art_path ?? "", look: l };
    },
    [characters, skinOf],
  );

  // play (again): the same snapshot + inputs always give the same battle
  useEffect(() => {
    if (!rep || !Object.keys(characters).length) return;
    bridge.emit("load", {
      key: `replay-${rep.id}-${take}`,
      mode: "replay",
      inputs: rep.inputs,
      setup: snapshotSetup(rep.snapshot),
      layout: layout ?? null,
      defTheme: themeOf(rep.defender.character_id),
      attTheme: themeOf(rep.attacker.character_id),
      heroes: (rep.snapshot.heroes ?? []).map((h) => heroOf(rep.attacker.id, h.id)),
      defHeroes: (rep.snapshot.def_heroes ?? []).map((h) => heroOf(rep.defender.id, h.id)),
    });
    bridge.emit("speed", 1);
  }, [bridge, rep, layout, take, characters, themeOf, heroOf]);

  useEffect(() => {
    const offs = [
      bridge.on("hud", setHud),
      bridge.on("done", ({ result }) => {
        setDone(true);
        // the raiding heroes speak, as on the attacker's end screen
        const cat = (rep?.stars ?? result.stars) > 0 ? "win" : "defeat";
        stopLines.current = playVoiceSequence(result.heroesUsed.map((h) => ({ id: h, cat })), 500);
      }),
    ];
    return () => offs.forEach((o) => o());
  }, [bridge, rep]);

  useEffect(() => () => stopLines.current?.(), []);

  const again = () => {
    stopLines.current?.();
    stopVoice();
    setDone(false);
    setSpeed(1);
    setTake((t) => t + 1);
  };
  const close = () => {
    stopLines.current?.();
    stopVoice();
    router.push("/village?log=1");
  };
  const faster = () => {
    const n = speed >= 4 ? 1 : speed * 2;
    setSpeed(n);
    bridge.emit("speed", n);
  };

  if (!id || error) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="max-w-sm rounded-3xl bg-white p-6 text-center shadow">
          <p className="font-bold text-slate-600">{error ?? "No battle picked."}</p>
          <Button className="mt-4" onClick={() => router.push("/village?log=1")}>Back to the battle log</Button>
        </div>
      </div>
    );
  }

  const iDefended = rep?.defender.id === me?.id;
  const att = rep?.attacker.character_id ? characters[rep.attacker.character_id] : null;
  const secsLeft = hud ? Math.max(0, Math.ceil((BATTLE_TICKS - hud.tick) / TPS)) : BATTLE_TICKS / TPS;
  const used = rep?.result?.heroesUsed ?? [];

  return (
    <>
      <PhaserGame loadScene={loadScene} bridge={bridge} background="#5aa832" />

      {rep && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-2 sm:p-3">
          <div className="rounded-2xl bg-slate-900/75 px-3 py-1.5 text-white shadow">
            <div className="text-xs font-bold uppercase tracking-wide text-white/60">▶ Replay</div>
            <div className="flex items-center gap-1.5 font-display text-lg">
              {att && <CharacterPortrait src={skinArt(att, skinOf(rep.attacker.id, att.id))} name={att.name} size={24} ring={att.color} />}
              {rep.attacker.name} <span className="text-white/60">vs</span> {rep.defender.name}
            </div>
            <div className="text-xs font-bold text-white/60">{new Date(rep.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</div>
          </div>
          <div className="flex flex-col items-center rounded-2xl bg-slate-900/75 px-4 py-1.5 text-white shadow">
            <div className="font-display text-2xl tabular-nums">
              {Math.floor(secsLeft / 60)}:{String(secsLeft % 60).padStart(2, "0")}
            </div>
            <div className="text-xs font-bold text-white/60">time left</div>
          </div>
          <div className="flex flex-col items-end rounded-2xl bg-slate-900/75 px-3 py-1.5 text-white shadow">
            <div className="flex gap-0.5 text-2xl leading-none">
              {[1, 2, 3].map((s) => (
                <span key={s} className={(hud?.stars ?? 0) >= s ? "text-yellow-300" : "text-white/25"}>★</span>
              ))}
            </div>
            <div className="font-display text-xl tabular-nums">{hud?.pct ?? 0}%</div>
          </div>
        </div>
      )}

      {rep && !done && (
        <div className="fixed bottom-2 right-2 z-20 flex gap-2 sm:bottom-3 sm:right-3">
          <Button variant="ghost" className="px-3 py-2" onClick={faster}>⏩ ×{speed}</Button>
          <Button variant="ghost" className="px-3 py-2" onClick={close}>✕ Close</Button>
        </div>
      )}

      {rep && done && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-5 text-center shadow-2xl short:p-3">
            <p className="font-display text-2xl">
              {rep.stars > 0 ? (iDefended ? `${rep.attacker.name} raided you` : "Victory!") : iDefended ? "Your village held! 🛡️" : "Defeat"}
            </p>
            <div className="my-1 flex justify-center gap-1 text-5xl leading-none">
              {[1, 2, 3].map((s) => (
                <span key={s} className={rep.stars >= s ? "text-yellow-400 drop-shadow-[0_3px_0_#a16207]" : "text-slate-200"}>★</span>
              ))}
            </div>
            <p className="font-display text-xl text-slate-700">{rep.pct}% destroyed</p>
            {used.length > 0 && (
              <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                {used.map((h) => {
                  const c = characters[h];
                  if (!c) return null;
                  const skin = skinOf(rep.attacker.id, h);
                  return (
                    <div key={h} className={`relative rounded-2xl p-1 transition ${speaking === h ? "scale-110 bg-yellow-300" : "bg-slate-100"}`}>
                      <CharacterPortrait src={skinArt(c, skin)} name={c.name} size={36} ring={c.color} skin={skin} />
                      {speaking === h && <span className="absolute -right-1 -top-2 text-base">🔊</span>}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="mt-2 flex items-center justify-center gap-3 text-sm font-bold text-slate-600">
              <span className="flex items-center gap-1">
                <GoldCoin className="h-4 w-4" /> {iDefended ? `−${fmtGold(rep.loot)}` : `+${fmtGold(rep.loot + rep.bonus)}`}
              </span>
              <span>🏆 {(iDefended ? rep.def_trophies : rep.trophies) >= 0 ? "+" : ""}{iDefended ? rep.def_trophies : rep.trophies}</span>
            </div>
            {rep.closed && <p className="mt-1 text-xs font-bold text-slate-400">This battle was left unfinished, so it counted as a loss.</p>}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button variant="ghost" onClick={again}>↻ Watch again</Button>
              <Button onClick={close}>Back</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
