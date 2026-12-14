"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useGame } from "@/components/GameContext";
import { CharacterCard, Celebration } from "@/components/CharacterCards";
import { DetailModal } from "@/components/CharacterDetail";
import { GearBadge, Reveal } from "@/components/GearUI";
import { CharacterArt } from "@/components/CharacterArt";
import { Button, GoldCoin, Pill, Toast } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { HeroSkeletons } from "@/components/Loading";
import Link from "next/link";
import { errMsg, fmtGold } from "@/lib/game/format";
import { gearPct } from "@/lib/game/progression";
import type { CharacterEntry, CharactersState, Gear } from "@/lib/game/types";

type RevealState =
  | { kind: "gear"; gear: Gear }
  | { kind: "shards"; character: string; shards: number; text: string };

export default function CharactersPage() {
  const { me, setMe, characters, refreshSkins } = useGame();
  const [state, setState] = useState<CharactersState | null>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState<{ c: CharacterEntry; text: string } | null>(null);
  const [reveal, setReveal] = useState<RevealState | null>(null);
  const dueSent = useRef(false);
  const freshAt = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2800);
  }, []);

  const accept = useCallback(
    (s: CharactersState) => {
      freshAt.current = Date.now();
      setLoadError(null);
      setState(s);
      setOffset(Date.parse(s.server_now) - Date.now());
      dueSent.current = false;
      if (me && me.gold !== s.gold) setMe({ ...me, gold: s.gold, town_hall_level: s.town_hall_level });
    },
    [me, setMe],
  );

  const load = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("get_characters");
    // a failed reload keeps the heroes on screen; with nothing to show yet, offer "Try again"
    if (error) setLoadError(errMsg(error));
    else accept(data as CharactersState);
  }, [accept]);

  // live: unlocks, upgrades, shards, chests and gold changes from anywhere
  useLive(["heroes", "chests", "buildings", "me"], (t) => {
    if (t === "resume" || Date.now() - freshAt.current > 1500) void load();
  });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
    // load once on open; actions call load/accept themselves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const serverNow = now + offset;

  // reload when a hero finishes training
  useEffect(() => {
    if (!state || dueSent.current) return;
    const due = state.characters.some((c) => c.upgrade_ends_at && Date.parse(c.upgrade_ends_at) <= serverNow);
    if (due) {
      dueSent.current = true;
      window.setTimeout(load, 400);
    }
  }, [state, serverNow, load]);

  async function unlock(c: CharacterEntry) {
    setBusy(true);
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("unlock_character", { p_character: c.id });
    setBusy(false);
    if (error) return say(errMsg(error));
    const r = data as { text: string };
    await load();
    setCelebrate({ c, text: r.text });
  }

  /** Call an RPC that returns the fresh Characters state. */
  async function act(fn: string, args: Record<string, unknown>, ok?: string) {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc(fn, args);
    setBusy(false);
    if (error) {
      say(errMsg(error));
      return false;
    }
    accept(data as CharactersState);
    if (ok) say(ok);
    return true;
  }

  async function claimDaily() {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("claim_daily_chest");
    setBusy(false);
    if (error) return say(errMsg(error));
    const r = data as { character: string; shards: number; text: string };
    setReveal({ kind: "shards", ...r });
    load();
  }

  async function openChest(id: string) {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("open_chest", { p_chest: id });
    setBusy(false);
    if (error) return say(errMsg(error));
    setReveal({ kind: "gear", gear: data as Gear });
    load();
  }

  async function upgrade(c: CharacterEntry) {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("upgrade_hero", { p_character: c.id });
    setBusy(false);
    if (error) return say(errMsg(error));
    accept(data as CharactersState);
    say(`${c.name} started training 💪`);
  }

  if (!state) {
    return (
      <div className="h-full overflow-y-auto bg-gradient-to-b from-sky-200 to-sky-100 px-3 pb-10 pt-28">
        <div className="mx-auto max-w-5xl">
          <h1 className="font-display mb-3 text-3xl text-slate-800">Heroes</h1>
          {loadError ? (
            <div className="rounded-2xl bg-white p-4 text-center font-bold text-slate-600">
              Couldn&apos;t load your heroes ({loadError}).{" "}
              <Button className="ml-2 px-3 py-1.5 text-sm" onClick={() => void load()}>Try again</Button>
            </div>
          ) : (
            <HeroSkeletons className="!grid-cols-2 sm:!grid-cols-3" />
          )}
        </div>
      </div>
    );
  }

  const freeBuilders = state.builders - state.busy_builders;
  const next = state.next_unlock;
  const open = state.characters.find((c) => c.id === openId) ?? null;

  return (
    <div className="h-full overflow-y-auto bg-gradient-to-b from-sky-200 to-sky-100 px-3 pb-10 pt-28">
      <div className="mx-auto max-w-5xl">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h1 className="font-display mr-2 text-3xl text-slate-800">Heroes</h1>
          <Button
            variant={state.daily_chest_ready ? "gold" : "ghost"}
            className="px-3 py-1.5 text-sm"
            disabled={busy || !state.daily_chest_ready}
            onClick={claimDaily}
          >
            🎁 {state.daily_chest_ready ? "Free chest!" : "Free chest tomorrow"}
          </Button>
          {state.chests.length > 0 && (
            <Button className="px-3 py-1.5 text-sm" disabled={busy} onClick={() => openChest(state.chests[0].id)}>
              📦 Open chest ({state.chests.length})
            </Button>
          )}
          <Link href="/voices" className="rounded-full bg-white px-3 py-1.5 text-sm font-extrabold text-slate-700 shadow-sm active:scale-95">
            🎙️ Voice Studio
          </Link>
          <Pill className="bg-white">🎒 {state.gear.length} gear</Pill>
          <Pill className="bg-white">🏛️ Hero Hall Lv {state.hero_hall_level}</Pill>
          <Pill className="bg-white">🔨 {freeBuilders}/{state.builders} builders free</Pill>
          {next ? (
            <Pill className="bg-yellow-100 text-yellow-900">
              Next unlock: <GoldCoin className="h-4 w-4" /> {fmtGold(next.gold)}
            </Pill>
          ) : (
            <Pill className="bg-green-100 text-green-800">All 6 unlocked!</Pill>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {state.characters.map((c) => (
            <CharacterCard
              key={c.id}
              c={c}
              cfg={state.config}
              next={next}
              gold={state.gold}
              serverNow={serverNow}
              busy={busy}
              onOpen={() => setOpenId(c.id)}
              onUnlock={() => unlock(c)}
            />
          ))}
        </div>
        {next && (
          <p className="mt-3 text-center text-xs text-slate-500">
            Unlock the others in any order. The friend who plays that character gets {next.royalty_pct}% of the gold.
          </p>
        )}
      </div>

      {open && (
        <DetailModal
          c={open}
          state={state}
          characters={characters}
          serverNow={serverNow}
          busy={busy}
          onClose={() => setOpenId(null)}
          onUpgrade={() => upgrade(open)}
          onUnlock={() => unlock(open)}
          onStarUp={() => act("star_up_hero", { p_character: open.id }, `${open.name} gained a star ⭐`)}
          onSkin={async (skin) => {
            if (await act("set_hero_skin", { p_character: open.id, p_skin: skin })) refreshSkins();
          }}
          onEquip={(g, on) => act("equip_gear", { p_gear: g.id, p_character: on }, on ? `Equipped ${g.name}` : `Took off ${g.name}`)}
          onUpgradeGear={(g) => act("upgrade_gear", { p_gear: g.id }, `${g.name} → level ${g.level + 1}`)}
        />
      )}

      {celebrate && <Celebration c={celebrate.c} text={celebrate.text} onClose={() => setCelebrate(null)} />}
      {reveal?.kind === "gear" && (
        <Reveal
          color={state.config.gear.rarities[reveal.gear.rarity].color}
          title={`${state.config.gear.rarities[reveal.gear.rarity].label}!`}
          subtitle={`${reveal.gear.name}: +${gearPct(state.config, reveal.gear)}% ${
            state.config.gear.slots[reveal.gear.slot].boosts
          }. Equip it from a hero's Gear slot.`}
          onClose={() => setReveal(null)}
        >
          <GearBadge cfg={state.config} gear={reveal.gear} />
        </Reveal>
      )}
      {reveal?.kind === "shards" && characters[reveal.character] && (
        <Reveal
          color="#facc15"
          title={`+${reveal.shards} shards`}
          subtitle={`for ${characters[reveal.character].name}. Collect shards to raise stars ⭐`}
          onClose={() => setReveal(null)}
        >
          <CharacterArt src={characters[reveal.character].art_path} name={characters[reveal.character].name} voiceId={reveal.character} width={190} />
        </Reveal>
      )}
      <Toast message={toast} />
    </div>
  );
}
