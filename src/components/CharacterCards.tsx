"use client";

import { useEffect } from "react";
import { CharacterArt } from "@/components/CharacterArt";
import { playVoice } from "@/lib/audio/voice";
import { Stars } from "@/components/GearUI";
import { Button, GoldCoin } from "@/components/ui";
import { ROLE_LABEL } from "@/lib/game/characters";
import { fmtDuration, fmtGold } from "@/lib/game/format";
import { nextStarCost, skinArt, skinDef, type ProgressionConfig } from "@/lib/game/progression";
import type { CharacterEntry, CharactersState } from "@/lib/game/types";

/** Pieces of the Characters screen: collection card and unlock celebration (detail: CharacterDetail.tsx). */

/** Heroes cost gold only (no Town Hall requirement). */
export function unlockBlocker(next: CharactersState["next_unlock"], gold: number): string | null {
  if (!next) return "Nothing left to unlock";
  if (gold < next.gold) return `Need ${fmtGold(next.gold - gold)} more gold`;
  return null;
}

export function CharacterCard({
  c, cfg, next, gold, serverNow, busy, onOpen, onUnlock,
}: {
  c: CharacterEntry;
  cfg: ProgressionConfig;
  next: CharactersState["next_unlock"];
  gold: number;
  serverNow: number;
  busy: boolean;
  onOpen: () => void;
  onUnlock: () => void;
}) {
  const training = c.upgrade_ends_at ? Date.parse(c.upgrade_ends_at) - serverNow : 0;
  const blocker = unlockBlocker(next, gold);
  const skin = skinDef(cfg, c.effective_skin);
  const starCost = c.owned ? nextStarCost(cfg, c.stars ?? 1) : null;
  const canStar = starCost !== null && (c.shards ?? 0) >= starCost;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="relative flex cursor-pointer flex-col items-center overflow-hidden rounded-3xl p-3 text-center shadow-[0_6px_0_rgba(0,0,0,0.12)] transition hover:-translate-y-0.5"
      style={{
        background: c.owned
          ? `linear-gradient(160deg, ${c.color}33, #ffffff 65%)`
          : "linear-gradient(160deg, #334155, #0f172a)",
      }}
    >
      {c.is_mine && <span className="font-display absolute left-2 top-2 rounded-full bg-yellow-400 px-2 py-0.5 text-xs text-yellow-950">YOU</span>}
      {c.owned && <span className="font-display absolute right-2 top-2 rounded-full bg-white px-2 py-0.5 text-sm shadow" style={{ color: c.color }}>Lv {c.level}</span>}
      {canStar && <span className="font-display absolute left-2 top-9 rounded-full bg-yellow-400 px-2 py-0.5 text-xs text-yellow-950 shadow">⭐ Star up!</span>}
      <CharacterArt src={skinArt(c, skin)} name={c.name} voiceId={c.id} width={130} locked={!c.owned} skin={skin} className="-mb-1 mt-1" />
      <h3 className={`font-display text-xl ${c.owned ? "text-slate-800" : "text-white"}`}>{c.name}</h3>
      <span className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: c.owned ? c.color : "#475569" }}>
        {ROLE_LABEL[c.role]}
      </span>
      {c.owned && <Stars n={c.stars ?? 1} max={cfg.stars.max} className="mt-1 text-lg" />}
      {c.owned ? (
        <p className="mt-0.5 text-xs font-bold text-slate-500">
          {training > 0
            ? `💪 Training · ${fmtDuration(training / 1000)}`
            : starCost !== null
              ? `${c.shards ?? 0}/${starCost} shards`
              : `${c.ability_name} · max stars`}
        </p>
      ) : (
        <div className="mt-2 w-full" onClick={(e) => e.stopPropagation()}>
          {next && (
            <p className="mb-1.5 flex items-center justify-center gap-1 text-sm font-bold text-yellow-300">
              <GoldCoin className="h-4 w-4" /> {fmtGold(next.gold)}
            </p>
          )}
          <Button variant="gold" className="w-full px-3 py-1.5 text-base" disabled={busy || Boolean(blocker)} onClick={onUnlock}>
            🔓 Unlock
          </Button>
          {blocker && <p className="mt-1 text-[11px] font-bold text-slate-300">{blocker}</p>}
        </div>
      )}
    </div>
  );
}

/** Big unlock celebration: light rays, confetti, the character pops in. */
export function Celebration({ c, text, onClose }: { c: CharacterEntry; text: string; onClose: () => void }) {
  const confetti = Array.from({ length: 36 }, (_, i) => i);
  useEffect(() => void playVoice(c.id), [c.id]); // their battle cry on unlock
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-slate-900/70" onClick={onClose}>
      <style>{`
        @keyframes gc-spin { to { transform: rotate(360deg); } }
        @keyframes gc-pop { 0% { transform: scale(0.2) rotate(-8deg); opacity: 0 } 60% { transform: scale(1.12) rotate(3deg); opacity: 1 } 100% { transform: scale(1) rotate(0) } }
        @keyframes gc-fall { 0% { transform: translateY(-20vh) rotate(0) } 100% { transform: translateY(110vh) rotate(720deg) } }
      `}</style>
      <div
        className="absolute h-[140vmax] w-[140vmax] opacity-60"
        style={{
          background: `repeating-conic-gradient(${c.color}66 0deg 10deg, transparent 10deg 20deg)`,
          animation: "gc-spin 18s linear infinite",
        }}
      />
      {confetti.map((i) => (
        <span
          key={i}
          className="absolute top-0 block h-3 w-2 rounded-sm"
          style={{
            left: `${(i * 37) % 100}%`,
            background: ["#facc15", c.color, "#ffffff", "#22c55e"][i % 4],
            animation: `gc-fall ${2.2 + (i % 5) * 0.35}s ${(i % 7) * 0.15}s linear infinite`,
          }}
        />
      ))}
      <div className="relative flex flex-col items-center text-center" style={{ animation: "gc-pop 0.7s ease-out both" }}>
        <CharacterArt src={c.art_path} name={c.name} voiceId={c.id} width={260} className="drop-shadow-[0_10px_30px_rgba(0,0,0,0.5)]" />
        <h2 className="font-display mt-1 text-5xl text-white drop-shadow-[0_4px_0_rgba(0,0,0,0.4)]">{c.name} unlocked!</h2>
        <p className="mt-2 max-w-md rounded-2xl bg-white/90 px-4 py-2 font-bold text-slate-700">{text}</p>
        <Button variant="gold" className="mt-4" onClick={onClose}>Awesome!</Button>
      </div>
    </div>
  );
}
