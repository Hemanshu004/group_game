"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { CharacterArt } from "@/components/CharacterArt";
import { Celebration, unlockBlocker } from "@/components/CharacterCards";
import { useGame } from "@/components/GameContext";
import { Button, GoldCoin, Panel, Pill, Title } from "@/components/ui";
import { ROLE_LABEL } from "@/lib/game/characters";
import { errMsg, fmtGold } from "@/lib/game/format";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { CharacterEntry, CharactersState } from "@/lib/game/types";

/** True when the shop has something you can buy right now (red badge on the Shop button). */
export function shopHasDeal(s: CharactersState | null, gold: number): boolean {
  if (!s) return false;
  return (
    s.characters.some((c) => !c.owned) &&
    unlockBlocker(s.next_unlock, s.town_hall_level, gold) === null
  );
}

const BOOSTS = [
  { icon: "⏩", name: "Speed-up", text: "Halve one building or hero timer." },
  { icon: "🛡️", name: "Shield 8h", text: "Nobody can raid you for 8 hours." },
  { icon: "⚔️", name: "Extra attack", text: "One more raid today." },
];

/**
 * The Shop (gold only): Heroes (unlocks, live), Boosts (placeholders until
 * battles exist), Decorations (later).
 */
export function Shop({
  state,
  onClose,
  onChanged,
}: {
  state: CharactersState | null;
  onClose: () => void;
  /** Called after a purchase so the caller can reload. */
  onChanged: () => Promise<void> | void;
}) {
  const { me, refreshMe, refreshStatus } = useGame();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState<{
    c: CharacterEntry;
    text: string;
  } | null>(null);

  const gold = me?.gold ?? state?.gold ?? 0;
  const locked = state?.characters.filter((c) => !c.owned) ?? [];
  const next = state?.next_unlock ?? null;
  const blocker = state
    ? unlockBlocker(next, state.town_hall_level, gold)
    : "Loading…";

  async function unlock(c: CharacterEntry) {
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabaseBrowser().rpc("unlock_character", {
      p_character: c.id,
    });
    setBusy(false);
    if (e) return setError(errMsg(e));
    await Promise.all([onChanged(), refreshMe(), refreshStatus()]);
    setCelebrate({ c, text: (data as { text: string }).text });
  }

  // portal: above the top bar (which sits outside the page's stacking context)
  return createPortal(
    <>
      <div
        className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
        onClick={onClose}
      >
        <Panel className="relative flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden !p-0">
          <div
            className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5"
            onClick={(e) => e.stopPropagation()}
          >
            <Title className="!text-3xl">🛒 Shop</Title>
            <div className="flex items-center gap-2">
              <Pill className="bg-yellow-100 text-yellow-900">
                <GoldCoin className="h-4 w-4" /> {fmtGold(gold)}
              </Pill>
              <button
                className="font-display h-10 w-10 rounded-xl bg-slate-100 text-xl text-slate-600 shadow-[0_3px_0_#cbd5e1] active:translate-y-[2px] active:shadow-none"
                onClick={onClose}
                aria-label="Close shop"
              >
                ✕
              </button>
            </div>
          </div>

          <div
            className="overflow-y-auto px-4 pb-5 pt-3 sm:px-5"
            onClick={(e) => e.stopPropagation()}
          >
            {error && (
              <p className="mb-2 rounded-xl bg-red-50 p-2 text-sm font-bold text-red-700">
                {error}
              </p>
            )}

            {/* Heroes */}
            <h3 className="font-display text-xl text-slate-800">🦸 Heroes</h3>
            {next && (
              <p className="text-sm text-slate-500">
                Your next hero costs <b>{fmtGold(next.gold)} gold</b> (needs
                Town Hall {next.required_th}). Its friend earns{" "}
                {next.royalty_pct}% unless it&apos;s your own character.
              </p>
            )}
            {locked.length === 0 ? (
              <p className="mt-2 rounded-2xl bg-green-50 p-3 text-sm font-bold text-green-700">
                You own every hero! 🎉
              </p>
            ) : (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {locked.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col items-center rounded-2xl bg-slate-50 p-2 text-center"
                  >
                    <CharacterArt src={c.art_path} name={c.name} width={84} />
                    <div
                      className="font-display text-lg leading-tight"
                      style={{ color: c.color }}
                    >
                      {c.name}
                    </div>
                    <div className="text-xs font-bold text-slate-500">
                      {ROLE_LABEL[c.role]}
                      {c.is_mine ? " · you!" : ""}
                    </div>
                    <Button
                      variant="gold"
                      className="mt-1.5 flex w-full items-center justify-center gap-1 !px-2 !py-1.5 !text-base"
                      disabled={busy || blocker !== null}
                      title={blocker ?? undefined}
                      onClick={() => unlock(c)}
                    >
                      <GoldCoin className="h-4 w-4" />{" "}
                      {next ? fmtGold(next.gold) : "—"}
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {locked.length > 0 && blocker && (
              <p className="mt-1 text-sm font-bold text-amber-700">{blocker}</p>
            )}

            {/* Boosts */}
            <h3 className="font-display mt-5 text-xl text-slate-800">
              ⚡ Boosts
            </h3>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {BOOSTS.map((b) => (
                <div
                  key={b.name}
                  className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3 opacity-70"
                >
                  <span className="text-3xl">{b.icon}</span>
                  <div className="min-w-0">
                    <div className="font-display text-lg leading-tight">
                      {b.name}
                    </div>
                    <div className="text-xs text-slate-500">{b.text}</div>
                    <Pill className="mt-1 bg-slate-200 text-slate-500">
                      Coming soon
                    </Pill>
                  </div>
                </div>
              ))}
            </div>

            {/* Decorations */}
            <h3 className="font-display mt-5 text-xl text-slate-800">
              🚩 Decorations
            </h3>
            <p className="mt-1 rounded-2xl bg-slate-50 p-3 text-sm text-slate-500">
              Flags, statues with your face and more: coming later.
            </p>
          </div>
        </Panel>
      </div>
      {celebrate && (
        <Celebration
          c={celebrate.c}
          text={celebrate.text}
          onClose={() => setCelebrate(null)}
        />
      )}
    </>,
    document.body,
  );
}
