"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import PhaserGame from "@/game/PhaserGame";
import { Bridge } from "@/game/bridge";
import type { BattleEvents, BattleHero, BattleHud, Selection } from "@/game/scenes/BattleScene";
import { useGame } from "@/components/GameContext";
import { CharacterPortrait } from "@/components/CharacterArt";
import { onSpeaking, playVoiceSequence, stopVoice } from "@/lib/audio/voice";
import { Button, GoldCoin } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errMsg, fmtGold } from "@/lib/game/format";
import { heroLook, skinArt } from "@/lib/game/progression";
import { troopImg } from "@/game/art/troops";
import { heroSetup, villageSnapshot, type AttackStatus, type FinishBattle, type StartBattle } from "@/lib/game/battle";
import { BATTLE_TICKS, TPS, buildSetup, type BattleResult, type BattleInput } from "@shared/battle/index.ts";
import type { CharactersState, Village } from "@/lib/game/types";

const loadScene = () => import("@/game/scenes/BattleScene").then((m) => m.default);

/** World map → Scout their village → Attack → battle → result. */
export default function AttackPage() {
  // Next.js (cacheComponents) keeps recently visited pages alive in a hidden <Activity> and
  // shows them again with their old state. Coming back to Attack then showed the last
  // battle's result screen instead of a new scout, so no new attack could start.
  // Effects re-run every time the page is shown: a new key = a fresh attack screen.
  const [run, setRun] = useState(0);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useLayoutEffect(() => setRun((r) => r + 1), []);
  return <Suspense fallback={null}>{run > 0 && <AttackView key={run} />}</Suspense>;
}

type Phase = "scout" | "starting" | "battle" | "finishing" | "result";

/** Short label for the Attack button when an attack is blocked. */
const BLOCK_LABEL: Record<string, string> = {
  battle_in_progress: "Battle in progress",
  friends_later: "Not yet",
  own_village: "Your village",
  not_found: "Not found",
  army_empty: "Army empty",
};

const CLOSED_TEXT: Record<string, string> = {
  late: "Time ran out before the result reached the server, so this battle counts as a loss.",
  timeout: "This battle was not finished in time, so it counts as a loss.",
  left: "You left the battle, so it counts as a loss.",
};

function AttackView() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const { me, characters, troops, config, skinOf, themeOf, refreshMe, refreshStatus } = useGame();
  const [bridge] = useState(() => new Bridge<BattleEvents>());
  const [target, setTarget] = useState<Village | null>(null);
  const [mine, setMine] = useState<Village | null>(null);
  const [chars, setChars] = useState<CharactersState | null>(null);
  const [status, setStatus] = useState<AttackStatus | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>("scout");
  const [battle, setBattle] = useState<StartBattle | null>(null);
  const [hud, setHud] = useState<BattleHud | null>(null);
  const [sel, setSel] = useState<Selection>(null);
  const [result, setResult] = useState<(FinishBattle & { local: BattleResult }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const finishing = useRef(false);
  /** The open battle (for closing it as a loss if the player leaves). */
  const open = useRef<{ id: string; troops: Record<string, number>; token: string | null } | null>(null);
  const hudRef = useRef<BattleHud | null>(null);
  const stopLines = useRef<(() => void) | null>(null);

  // ---------------------------------------------------------------- load
  const load = useCallback(async () => {
    if (!id) return;
    const sb = supabaseBrowser();
    const [t, m, c, s] = await Promise.all([
      sb.rpc("get_village", { p_player: id }),
      sb.rpc("get_my_village"),
      sb.rpc("get_characters"),
      sb.rpc("attack_status", { p_target: id }),
    ]);
    const e = t.error ?? m.error ?? c.error;
    if (e) return setError(errMsg(e));
    setTarget(t.data as Village);
    setMine(m.data as Village);
    if (!s.error) setStatus(s.data as AttackStatus);
    const cs = c.data as CharactersState;
    setChars(cs);
    // default: every hero you have unlocked, strongest first
    setPicked(
      cs.characters
        .filter((x) => x.owned)
        .sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.sort - b.sort)
        .map((x) => x.id),
    );
  }, [id]);

  useEffect(() => {
    if (me && id === me.id) router.replace("/village");
  }, [me, id, router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // who is talking (end-screen highlight)
  useEffect(() => onSpeaking(setSpeaking), []);

  // ---------------------------------------------------------------- leaving
  // Leaving mid-battle (back button, another tab of the app, closing the tab) closes
  // the battle as a loss, so it never stays open and blocks the next attack.
  useEffect(() => {
    const usedNow = () => {
      const o = open.current;
      if (!o) return {};
      const left = hudRef.current?.left ?? {};
      return Object.fromEntries(Object.entries(o.troops).map(([t, n]) => [t, Math.max(0, n - (left[t] ?? n))]));
    };
    const onPageHide = () => {
      const o = open.current;
      if (!o?.token) return;
      // the page is going away: a keepalive request still gets through
      void fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/abandon_battle`, {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
          Authorization: `Bearer ${o.token}`,
        },
        body: JSON.stringify({ p_battle: o.id, p_used: usedNow() }),
      }).catch(() => {});
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      stopLines.current?.();
      const o = open.current;
      if (o) {
        open.current = null;
        void supabaseBrowser().rpc("abandon_battle", { p_battle: o.id, p_used: usedNow() }).then(() => {
          refreshMe();
          refreshStatus();
        });
      }
    };
  }, [refreshMe, refreshStatus]);

  const defChar = target?.player.character_id ?? null;
  const defTheme = themeOf(defChar);
  const attTheme = themeOf(me?.character_id);
  const lookOf = useCallback(
    (cid: string) => {
      const c = characters[cid];
      return c ? heroLook(c, skinOf(me?.id, cid)) : null;
    },
    [characters, skinOf, me],
  );

  // scout: their base, no units
  useEffect(() => {
    if (!target || phase !== "scout") return;
    bridge.emit("load", {
      key: `scout-${target.player.id}`,
      mode: "scout",
      setup: buildSetup(villageSnapshot(target), []),
      layout: target.layout ?? null,
      defTheme,
      attTheme,
      heroes: [],
    });
  }, [bridge, target, phase, defTheme, attTheme]);

  // ---------------------------------------------------------------- battle
  const army = mine?.army?.troops ?? {};
  const armyCount = Object.values(army).reduce((a, n) => a + n, 0);
  const maxHeroes = status?.max_heroes ?? 6;
  // why the Attack button is off (null = good to go)
  const block: { code: string; reason: string } | null =
    status && !status.ok
      ? { code: status.code ?? "", reason: status.reason ?? "You cannot attack right now." }
      : armyCount === 0 && picked.length === 0
        ? { code: "army_empty", reason: "Your army is empty: train troops at the Barracks or pick a hero." }
        : null;

  const start = async () => {
    if (!target || !chars || block) return;
    setPhase("starting");
    setError(null);
    const sb = supabaseBrowser();
    const { data, error: e } = await sb.rpc("start_battle", { p_target: target.player.id, p_heroes: picked });
    if (e) {
      setPhase("scout");
      setError(errMsg(e));
      const s = await sb.rpc("attack_status", { p_target: target.player.id });
      if (!s.error) setStatus(s.data as AttackStatus);
      return;
    }
    const b = data as StartBattle;
    const token = (await sb.auth.getSession()).data.session?.access_token ?? null;
    open.current = { id: b.battle_id, troops: Object.fromEntries(b.snapshot.troops.map((t) => [t.id, t.count])), token };
    const heroes = b.snapshot.heroes.map((h) => heroSetup(characters[h.id], h, chars.config ?? config));
    const look: BattleHero[] = b.snapshot.heroes.map((h) => {
      const l = lookOf(h.id);
      return { id: h.id, artPath: l?.art ?? characters[h.id].art_path, look: l };
    });
    setBattle(b);
    setHud(null);
    finishing.current = false;
    bridge.emit("load", {
      key: b.battle_id,
      mode: "battle",
      setup: buildSetup(b.snapshot, heroes),
      layout: target.layout ?? null,
      defTheme,
      attTheme,
      heroes: look,
    });
    const first = b.snapshot.troops[0]?.id;
    setSel(first ? { kind: "troop", id: first } : heroes[0] ? { kind: "hero", id: heroes[0].id } : null);
    setPhase("battle");
  };

  useEffect(() => bridge.emit("select", phase === "battle" ? sel : null), [bridge, sel, phase]);

  const finish = useCallback(
    async (local: BattleResult, inputs: BattleInput[]) => {
      if (!battle || finishing.current) return;
      finishing.current = true;
      setPhase("finishing");
      const { data, error: e } = await supabaseBrowser().rpc("finish_battle", {
        p_battle: battle.battle_id,
        p_inputs: inputs,
        p_result: local,
      });
      open.current = null; // finished, or the server closed it: either way it is not open any more
      if (e) {
        setError(errMsg(e));
        setResult(null);
      } else {
        const r = data as FinishBattle;
        setResult({ ...r, local });
        // every hero used speaks, one by one, in the order they were dropped
        const cat = r.stars > 0 ? "win" : "defeat";
        stopLines.current = playVoiceSequence(local.heroesUsed.map((h) => ({ id: h, cat })), 500);
      }
      setPhase("result");
      refreshMe();
      refreshStatus();
    },
    [battle, refreshMe, refreshStatus],
  );

  useEffect(() => {
    const offs = [
      bridge.on("hud", (h) => {
        hudRef.current = h;
        setHud(h);
      }),
      bridge.on("done", ({ result: r, inputs }) => finish(r, inputs)),
      bridge.on("deployFail", () => {
        setHint("Drop troops on the green area");
        window.setTimeout(() => setHint(null), 1400);
      }),
    ];
    return () => offs.forEach((o) => o());
  }, [bridge, finish]);

  // after a troop type runs out, pick the next one that is left
  useEffect(() => {
    if (!hud || !sel || phase !== "battle") return;
    const out = sel.kind === "troop" ? (hud.left[sel.id] ?? 0) <= 0 : hud.heroes[sel.id]?.deployed;
    if (!out) return;
    const nextTroop = Object.entries(hud.left).find(([, n]) => n > 0)?.[0];
    const nextHero = Object.entries(hud.heroes).find(([, h]) => !h.deployed)?.[0];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSel(nextTroop ? { kind: "troop", id: nextTroop } : nextHero ? { kind: "hero", id: nextHero } : null);
  }, [hud, sel, phase]);

  const goHome = () => {
    stopLines.current?.();
    stopVoice();
    router.push("/village");
  };

  // ---------------------------------------------------------------- loot counter
  const rewards = battle?.rewards;
  const lootNow = useMemo(() => {
    if (!rewards || !hud || hud.stars < 1) return 0;
    const r = rewards.by_stars[String(hud.stars) as "1" | "2" | "3"];
    return r ? r.loot + r.bonus : 0;
  }, [rewards, hud]);

  if (!id || (error && phase === "scout" && !target)) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="rounded-3xl bg-white p-6 text-center shadow">
          <p className="font-bold text-slate-600">{error ?? "No village picked."}</p>
          <Button className="mt-4" onClick={() => router.push("/map")}>Back to the map</Button>
        </div>
      </div>
    );
  }

  const defName = (defChar && characters[defChar]?.name) || target?.player.display_name || "";
  const ownedHeroes = chars?.characters.filter((c) => c.owned) ?? [];
  const secsLeft = hud ? Math.max(0, Math.ceil((BATTLE_TICKS - hud.tick) / TPS)) : BATTLE_TICKS / TPS;
  const slotCount = (battle?.snapshot.troops.length ?? 0) + (battle?.snapshot.heroes.length ?? 0);
  const compact = slotCount > 6; // many troop types + heroes: smaller buttons so all fit
  const usedHeroes = result?.local.heroesUsed ?? [];

  return (
    <>
      <PhaserGame loadScene={loadScene} bridge={bridge} background="#5aa832" />

      {/* ------------------------------------------------ scout */}
      {(phase === "scout" || phase === "starting") && target && (
        <>
          <div className="fixed left-2 top-2 z-20 rounded-2xl bg-white/90 px-3 py-2 shadow sm:left-3 sm:top-3">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-400">Scouting</div>
            <div className="font-display text-xl" style={{ color: characters[defChar ?? ""]?.color }}>
              {defName}&apos;s village
            </div>
            <div className="text-sm font-bold text-slate-600">
              🏛️ Town Hall {target.player.town_hall_level} · 🏆 {target.player.trophies}
            </div>
            {target.player.is_bot && <div className="text-xs font-bold text-red-500">{target.player.display_name} · test bot</div>}
          </div>
          <Button variant="ghost" className="fixed right-2 top-2 z-20 px-3 py-1.5 text-sm sm:right-3 sm:top-3" onClick={() => router.push("/map")}>
            ✕ Back
          </Button>

          <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center p-2 sm:p-3">
            <div className="w-full max-w-2xl rounded-3xl bg-white/95 p-3 shadow-xl short:p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-400">Your army</span>
                {armyCount === 0 && <span className="text-sm font-bold text-slate-500">No troops trained — train some at the Barracks.</span>}
                {troops.filter((t) => (army[t.id] ?? 0) > 0).map((t) => (
                  <span key={t.id} className="flex items-center gap-1 rounded-xl bg-slate-100 py-0.5 pl-0.5 pr-2 text-sm font-extrabold text-slate-700">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={troopImg(t.id, attTheme)} alt={t.name} className="h-8 w-7 object-contain short:h-7" />×{army[t.id]}
                  </span>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 short:mt-1">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Heroes {picked.length}/{Math.min(maxHeroes, ownedHeroes.length)}
                </span>
                {ownedHeroes.length > 1 && (
                  <button
                    onClick={() => setPicked(picked.length ? [] : ownedHeroes.slice(0, maxHeroes).map((c) => c.id))}
                    className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-extrabold text-slate-500"
                  >
                    {picked.length ? "None" : "All"}
                  </button>
                )}
                {ownedHeroes.map((c) => {
                  const on = picked.includes(c.id);
                  const skin = skinOf(me?.id, c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : p.length >= maxHeroes ? p : [...p, c.id]))}
                      title={`${c.name} Lv${c.level}`}
                      className={`flex items-center gap-1 rounded-2xl border-2 py-0.5 pl-0.5 pr-1.5 text-xs font-extrabold transition sm:pr-2 sm:text-sm ${
                        on ? "border-green-500 bg-green-50 text-green-800" : "border-slate-200 bg-white text-slate-400 opacity-70"
                      }`}
                    >
                      <CharacterPortrait src={skinArt(c, skin)} name={c.name} size={28} ring={on ? c.color : "#e2e8f0"} skin={skin} />
                      <span className="hidden sm:inline">{c.name}</span>
                      <span>Lv{c.level}</span>
                    </button>
                  );
                })}
              </div>
              {(block || error) && (
                <p className="mt-2 rounded-xl bg-red-50 px-3 py-1.5 text-sm font-bold text-red-700 short:mt-1">
                  🚫 {block?.reason ?? error}
                </p>
              )}
              <div className="mt-2 flex items-center justify-between gap-3 short:mt-1">
                <p className="text-xs font-bold text-slate-500">
                  Drop troops on the green edge. 3 minutes. 50% = ★, Town Hall = ★, 100% = ★.
                </p>
                <Button variant="danger" className="shrink-0 px-6" disabled={phase === "starting" || !status || Boolean(block)} onClick={start}>
                  {phase === "starting" || !status ? "…" : block ? `🚫 ${BLOCK_LABEL[block.code] ?? "Blocked"}` : "⚔️ Attack!"}
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ------------------------------------------------ battle HUD */}
      {(phase === "battle" || phase === "finishing") && battle && (
        <>
          <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-2 sm:p-3">
            <div className="rounded-2xl bg-slate-900/75 px-3 py-1.5 text-white shadow">
              <div className="text-xs font-bold uppercase tracking-wide text-white/60">Attacking {defName}</div>
              <div className="flex items-center gap-2 text-lg font-extrabold">
                <GoldCoin className="h-5 w-5" />
                <span className="tabular-nums">{fmtGold(lootNow)}</span>
                <span className="text-xs font-bold text-white/60">loot so far</span>
              </div>
            </div>
            <div className="flex flex-col items-center rounded-2xl bg-slate-900/75 px-4 py-1.5 text-white shadow">
              <div className={`font-display text-2xl tabular-nums ${secsLeft <= 30 ? "text-red-300" : ""}`}>
                {Math.floor(secsLeft / 60)}:{String(secsLeft % 60).padStart(2, "0")}
              </div>
              <div className="text-xs font-bold text-white/60">time left</div>
            </div>
            <div className="flex flex-col items-end rounded-2xl bg-slate-900/75 px-3 py-1.5 text-white shadow">
              <div className="flex gap-0.5 text-2xl leading-none">
                {[1, 2, 3].map((s) => (
                  <span key={s} className={`transition ${(hud?.stars ?? 0) >= s ? "scale-110 text-yellow-300 drop-shadow-[0_0_6px_rgba(250,204,21,0.9)]" : "text-white/25"}`}>★</span>
                ))}
              </div>
              <div className="font-display text-xl tabular-nums">{hud?.pct ?? 0}%</div>
            </div>
          </div>

          {hint && (
            <div className="pointer-events-none fixed left-1/2 top-24 z-30 -translate-x-1/2 rounded-2xl bg-red-600/90 px-4 py-2 font-display text-lg text-white shadow-lg">
              {hint}
            </div>
          )}

          <div className="fixed inset-x-0 bottom-0 z-20 flex items-end justify-between gap-2 p-2 sm:p-3">
            <div className="flex max-w-[calc(100%-6rem)] gap-1 overflow-x-auto rounded-2xl bg-slate-900/70 p-1.5 pt-2.5 shadow sm:gap-1.5">
              {battle.snapshot.troops.map((t) => {
                const n = hud?.left[t.id] ?? t.count;
                const on = sel?.kind === "troop" && sel.id === t.id;
                return (
                  <button
                    key={t.id}
                    disabled={n <= 0}
                    onClick={() => setSel({ kind: "troop", id: t.id })}
                    className={`relative flex shrink-0 flex-col items-center justify-end rounded-xl border-[3px] bg-gradient-to-b from-sky-200 to-sky-400 transition ${
                      compact ? "h-14 w-12 short:h-12 short:w-10" : "h-16 w-14 short:h-14 short:w-12"
                    } ${on ? "-translate-y-1 border-yellow-300 shadow-[0_0_0_2px_#facc15]" : "border-white/70"} ${n <= 0 ? "opacity-40 grayscale" : ""}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={troopImg(t.id, attTheme)} alt={t.id} className={`object-contain ${compact ? "h-10 w-9 short:h-8" : "h-12 w-11 short:h-10"}`} draggable={false} />
                    <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-slate-900 px-1.5 text-xs font-extrabold text-white">×{n}</span>
                  </button>
                );
              })}
              {battle.snapshot.heroes.map((h) => {
                const c = characters[h.id];
                const st = hud?.heroes[h.id];
                const on = sel?.kind === "hero" && sel.id === h.id;
                const deployed = st?.deployed ?? false;
                const dead = deployed && !st?.alive;
                const ready = deployed && !dead && (st?.abilityWait ?? 1) === 0;
                const cooling = deployed && !dead && !ready;
                const waitFrac = cooling ? Math.min(1, (st?.abilityWait ?? 0) / Math.max(1, st?.abilitySpan ?? 1)) : 0;
                const skin = skinOf(me?.id, h.id);
                return (
                  <button
                    key={h.id}
                    disabled={dead || cooling}
                    onClick={() => (deployed ? bridge.emit("ability", h.id) : setSel({ kind: "hero", id: h.id }))}
                    title={deployed ? `${c.ability_name}: ${ready ? "tap to use" : "recharging"}` : `Drop ${c.name}`}
                    className={`relative flex shrink-0 flex-col items-center justify-center overflow-visible rounded-xl border-[3px] transition ${
                      compact ? "h-14 w-12 short:h-12 short:w-10" : "h-16 w-14 short:h-14 short:w-12"
                    } ${on ? "-translate-y-1 border-yellow-300 shadow-[0_0_0_2px_#facc15]" : "border-white/70"} ${
                      ready ? "ability-ready border-yellow-300 bg-yellow-400" : "bg-gradient-to-b from-amber-100 to-amber-300"
                    } ${dead ? "opacity-40 grayscale" : ""}`}
                  >
                    <CharacterPortrait src={skinArt(c, skin)} name={c.name} size={compact ? 28 : 36} ring={c.color} skin={skin} voiceId={c.id} />
                    <span className={`mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-900/60 ${compact ? "w-8" : "w-10"}`}>
                      <span className="block h-full bg-yellow-300" style={{ width: `${st ? (100 * st.hp) / Math.max(1, st.maxHp) : 100}%` }} />
                    </span>
                    {cooling && (
                      // circular cooldown sweep + seconds left
                      <span
                        className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[9px] font-display text-lg text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]"
                        style={{ background: `conic-gradient(rgba(15,23,42,0.68) ${Math.round(waitFrac * 360)}deg, rgba(15,23,42,0.08) 0deg)` }}
                      >
                        {Math.ceil((st?.abilityWait ?? 0) / TPS)}
                      </span>
                    )}
                    {ready && <span key="shine" className="ability-shine pointer-events-none absolute inset-0 rounded-[9px]" />}
                    {ready && <span className="absolute -top-2 rounded-full bg-red-500 px-1.5 text-[10px] font-extrabold text-white">TAP!</span>}
                  </button>
                );
              })}
            </div>
            <Button variant="danger" className="shrink-0 px-3 py-2 text-base" disabled={phase === "finishing"} onClick={() => setConfirmEnd(true)}>
              End battle
            </Button>
          </div>

          {confirmEnd && phase === "battle" && (
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4">
              <div className="rounded-3xl bg-white p-5 text-center shadow-xl">
                <p className="font-display text-xl">End the battle now?</p>
                <p className="text-sm font-bold text-slate-500">Troops you dropped are used up.</p>
                <div className="mt-3 flex justify-center gap-2">
                  <Button variant="ghost" onClick={() => setConfirmEnd(false)}>Keep fighting</Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirmEnd(false);
                      bridge.emit("end", Date.now());
                    }}
                  >
                    End battle
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ------------------------------------------------ result */}
      {phase === "result" && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/55 p-4">
          {result?.stars === 3 && <Confetti />}
          <div className="max-h-full w-full max-w-md overflow-y-auto rounded-3xl bg-white p-5 text-center shadow-2xl short:p-3">
            {result ? (
              <>
                <p className="font-display text-3xl short:text-2xl">{result.stars > 0 ? "Victory!" : "Defeat"}</p>
                <div className="my-2 flex justify-center gap-2 short:my-1">
                  {[1, 2, 3].map((s) => (
                    <span
                      key={s}
                      className={`star-reveal text-6xl leading-none short:text-4xl ${result.stars >= s ? "text-yellow-400 drop-shadow-[0_3px_0_#a16207]" : "text-slate-200"}`}
                      style={{ animationDelay: `${300 + s * 450}ms` }}
                    >
                      ★
                    </span>
                  ))}
                </div>
                <p className="font-display text-2xl text-slate-700 short:text-xl">{result.local.pct}% destroyed</p>
                {result.closed && <p className="mt-1 text-sm font-bold text-red-600">{CLOSED_TEXT[result.closed]}</p>}

                {usedHeroes.length > 0 && (
                  <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                    {usedHeroes.map((h) => {
                      const c = characters[h];
                      if (!c) return null;
                      const skin = skinOf(me?.id, h);
                      const talking = speaking === h;
                      return (
                        <div
                          key={h}
                          className={`relative rounded-2xl p-1 transition duration-200 ${talking ? "scale-110 bg-yellow-300 shadow-[0_0_14px_4px_rgba(250,204,21,0.8)]" : "bg-slate-100"}`}
                        >
                          <CharacterPortrait src={skinArt(c, skin)} name={c.name} size={40} ring={c.color} skin={skin} />
                          {talking && <span className="absolute -right-1 -top-2 text-base">🔊</span>}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-2 text-left short:mt-2">
                  <div className="rounded-2xl bg-yellow-50 p-2">
                    <div className="text-xs font-bold uppercase text-yellow-700">Gold</div>
                    <div className="flex items-center gap-1 font-display text-xl text-yellow-800">
                      <GoldCoin /> +{fmtGold(result.loot + result.bonus)}
                    </div>
                    <div className="text-xs font-bold text-slate-500">
                      {fmtGold(result.loot)} loot{result.bonus ? ` + ${fmtGold(result.bonus)} win bonus` : ""}
                      {result.heist_pct ? ` · heist +${result.heist_pct}%` : ""}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-sky-50 p-2">
                    <div className="text-xs font-bold uppercase text-sky-700">Trophies</div>
                    <div className={`font-display text-xl ${result.trophies >= 0 ? "text-sky-800" : "text-red-600"}`}>
                      🏆 {result.trophies >= 0 ? "+" : ""}{result.trophies}
                    </div>
                    <div className="text-xs font-bold text-slate-500">
                      Used: {Object.entries(result.used).map(([t, n]) => `${n} ${t}`).join(", ") || "no troops"}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <p className="font-bold text-red-600">{error ?? "Something went wrong."}</p>
            )}
            <Button className="mt-4 w-full short:mt-2" onClick={goHome}>
              🏡 Return home
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

/** Paper confetti falling over the 3-star result (CSS only). */
function Confetti() {
  const colors = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ec4899", "#fde047"];
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
      {Array.from({ length: 48 }, (_, i) => (
        <span
          key={i}
          className="confetti-bit"
          style={{
            left: `${(i * 37) % 100}%`,
            background: colors[i % colors.length],
            animationDelay: `${((i * 13) % 20) / 10}s`,
            animationDuration: `${2.6 + ((i * 7) % 10) / 6}s`,
          }}
        />
      ))}
    </div>
  );
}
