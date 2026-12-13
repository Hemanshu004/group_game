"use client";

import { useState } from "react";
import { CharacterArt } from "@/components/CharacterArt";
import { unlockBlocker } from "@/components/CharacterCards";
import { GearPicker, GearTile, Stars } from "@/components/GearUI";
import { Button, GoldCoin, Panel } from "@/components/ui";
import { ROLE_LABEL } from "@/lib/game/characters";
import { fmtDuration, fmtGold } from "@/lib/game/format";
import {
  GEAR_SLOTS, heroStats, nextBondRaids, nextStarCost, skinArt, skinDef, statRows,
  type HeroBuild, type SkinDef,
} from "@/lib/game/progression";
import type { CharacterDef, CharacterEntry, CharactersState, Gear, GearSlot } from "@/lib/game/types";

const VOICE_SLOTS = ["Battle cry", "Ability shout", "Victory", "Defeat", "Taunt"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (s?: string) => (s ? `${MONTHS[Number(s.slice(0, 2)) - 1] ?? "?"} ${Number(s.slice(3))}` : "?");

function skinHint(s: SkinDef, c: CharacterDef): string {
  if (s.kind === "seasonal") return `${md(s.from)} – ${md(s.to)}`;
  if (s.kind === "champion") return "Weekly champion only";
  return `On ${c.name}'s birthday`;
}

export interface DetailActions {
  onUpgrade: () => void;
  onUnlock: () => void;
  onStarUp: () => void;
  onSkin: (skin: string | null) => void;
  onEquip: (g: Gear, on: string | null) => void;
  onUpgradeGear: (g: Gear) => void;
}

export function DetailModal({
  c, state, characters, serverNow, busy, onClose, ...act
}: {
  c: CharacterEntry;
  state: CharactersState;
  characters: Record<string, CharacterDef>;
  serverNow: number;
  busy: boolean;
  onClose: () => void;
} & DetailActions) {
  const [picker, setPicker] = useState<GearSlot | null>(null);
  const cfg = state.config;
  const level = c.level ?? 1;
  const stars = c.stars ?? 1;
  const equipped = state.gear.filter((g) => g.equipped_on === c.id);
  const build: HeroBuild = { level, stars, bondLevel: c.bond_level, gear: equipped };
  const stats = heroStats(c, build, cfg);
  const now = statRows(c, stats);
  const after = c.owned && c.next_level ? statRows(c, heroStats(c, { ...build, level: c.next_level.level }, cfg)) : null;
  const training = c.upgrade_ends_at && c.upgrade_started_at;
  const skin = skinDef(cfg, c.effective_skin);
  const starCost = nextStarCost(cfg, stars);
  const shards = c.shards ?? 0;
  const ups = cfg.star_abilities[c.id] ?? {};
  const passiveLevel = cfg.levels.passive_level;

  let blocker: string | null = null;
  if (c.owned && c.next_level) {
    if (c.next_level.level > state.hero_hall_level) blocker = `Upgrade your Hero Hall to level ${c.next_level.level} first`;
    else if (state.busy_builders >= state.builders) blocker = "All builders are busy";
    else if (state.gold < c.next_level.cost) blocker = `Need ${fmtGold(c.next_level.cost - state.gold)} more gold`;
  }
  const unlockBlock = unlockBlocker(state.next_unlock, state.gold);

  const bonusBits = [
    stats.passiveActive && stats.passive ? `passive ${stats.passive.label}` : null,
    stats.gearPct.weapon ? `weapon +${stats.gearPct.weapon}% ${c.role === "healer" ? "healing" : "damage"}` : null,
    stats.gearPct.armour ? `armour +${stats.gearPct.armour}% HP` : null,
    stats.bondPct ? `bond +${stats.bondPct}%` : null,
  ].filter(Boolean);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center" onClick={onClose}>
      <Panel className="max-h-[94vh] w-full max-w-4xl overflow-y-auto">
        <div onClick={(e) => e.stopPropagation()}>
          {/* header */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-3xl" style={{ color: c.color }}>{c.name}</h2>
              <p className="text-sm font-bold text-slate-500">
                {ROLE_LABEL[c.role]} · {c.owned ? `Level ${level}` : "Locked"}
                {c.owner ? ` · played by ${c.owner.name}${c.owner.is_bot ? " (bot)" : ""}` : ""}
              </p>
              {c.owned && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Stars n={stars} max={cfg.stars.max} className="text-2xl" />
                  {c.bond_level !== null && (
                    <span className="rounded-full bg-pink-100 px-2.5 py-0.5 text-xs font-extrabold text-pink-700">
                      💞 Bond Lv {c.bond_level}
                      {stats.bondPct ? ` · +${stats.bondPct}% stats` : ""}
                      {(() => {
                        const nx = nextBondRaids(cfg, c.bond_level);
                        return nx !== null ? ` · ${c.bond_raids ?? 0}/${nx} raids` : " · max";
                      })()}
                    </span>
                  )}
                  {c.is_mine && (
                    <span className="rounded-full bg-yellow-100 px-2.5 py-0.5 text-xs font-extrabold text-yellow-800">Your own character</span>
                  )}
                </div>
              )}
            </div>
            <button onClick={onClose} className="text-3xl leading-none text-slate-400" aria-label="Close">×</button>
          </div>

          <div className="mt-2 flex flex-col gap-4 sm:flex-row">
            {/* left: art, gear, skins */}
            <div className="flex shrink-0 flex-col gap-3 sm:w-60">
              <div className="flex justify-center rounded-3xl p-2" style={{ background: `radial-gradient(circle, ${skin?.glow ?? c.color}40, transparent 70%)` }}>
                <CharacterArt src={skinArt(c, skin)} name={c.name} voiceId={c.id} width={200} locked={!c.owned} skin={skin} />
              </div>

              {c.owned && (
                <>
                  <div>
                    <h3 className="font-display text-base text-slate-700">Gear</h3>
                    <div className="mt-1 flex flex-col gap-1.5">
                      {GEAR_SLOTS.map((slot) => (
                        <GearTile
                          key={slot}
                          cfg={cfg}
                          slot={slot}
                          gear={equipped.find((g) => g.slot === slot) ?? null}
                          healer={c.role === "healer"}
                          disabled={busy}
                          onClick={() => setPicker(slot)}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="font-display text-base text-slate-700">Skin</h3>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <SkinChip label="Auto" active={c.skin === null} disabled={busy} onClick={() => act.onSkin(null)} />
                      <SkinChip label="Classic" active={c.skin === "default"} disabled={busy} onClick={() => act.onSkin("default")} />
                      {Object.entries(cfg.skins).map(([key, s]) => {
                        const ok = c.available_skins.includes(key);
                        return (
                          <SkinChip
                            key={key}
                            label={`${s.emoji ?? ""} ${s.label}`}
                            hint={ok ? undefined : skinHint(s, c)}
                            color={s.glow}
                            active={c.skin === key}
                            disabled={busy || !ok}
                            onClick={() => act.onSkin(key)}
                          />
                        );
                      })}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Showing: <b>{skin ? skin.label : "Classic"}</b>. Cosmetic only. Auto shows Birthday / Golden when they apply.
                    </p>
                  </div>
                </>
              )}
            </div>

            {/* right: stars, ability, passive, stats, upgrade */}
            <div className="min-w-0 flex-1">
              {c.owned && (
                <div className="mb-3 rounded-2xl bg-yellow-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-display text-base text-yellow-900">
                      ⭐ {starCost !== null ? `Shards to ${stars + 1}★` : "Max stars!"}
                    </p>
                    {starCost !== null && (
                      <Button variant="gold" className="px-3 py-1 text-sm" disabled={busy || shards < starCost} onClick={act.onStarUp}>
                        Star up
                      </Button>
                    )}
                  </div>
                  {starCost !== null && (
                    <>
                      <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-yellow-200">
                        <div className="h-full rounded-full bg-yellow-400" style={{ width: `${Math.min(100, (shards / starCost) * 100)}%` }} />
                      </div>
                      <p className="mt-1 text-xs font-bold text-yellow-800">
                        {shards}/{starCost} shards · from the free daily chest and raid wins
                      </p>
                    </>
                  )}
                </div>
              )}

              <div className="rounded-2xl p-3" style={{ background: `${c.color}14` }}>
                <p className="font-display text-lg" style={{ color: c.color }}>✨ {c.ability_name}</p>
                <p className="text-sm text-slate-600">{c.ability_desc}</p>
                <ul className="mt-1.5 space-y-0.5 text-sm">
                  {Object.entries(ups)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([s, u]) => {
                      const on = c.owned && stars >= Number(s);
                      return (
                        <li key={s} className={on ? "font-bold text-green-700" : "text-slate-400"}>
                          {on ? "✓" : "🔒"} {s}★ · {u.label}
                        </li>
                      );
                    })}
                </ul>
                {stats.passive && (
                  <p className={`mt-1.5 text-sm ${stats.passiveActive ? "font-bold text-green-700" : "text-slate-400"}`}>
                    {stats.passiveActive ? "✓" : "🔒"} Level {passiveLevel} passive · {stats.passive.label}
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-400">
                  Tap the hero&apos;s portrait in battle; it recharges every {c.ability_cooldown_seconds ?? 40}s (first use {c.ability_first_seconds ?? 5}s after the drop). Stats and ability grow +{c.growth_pct}% per level.
                </p>
              </div>

              <table className="mt-3 w-full text-sm">
                <tbody>
                  {now.map(([k, v], i) => (
                    <tr key={k} className="border-t border-slate-100">
                      <td className="py-1 text-slate-500">{k}</td>
                      <td className="py-1 text-right font-bold">{v}</td>
                      {after && !training && (
                        <td className="w-36 whitespace-nowrap py-1 pl-2 text-right font-bold text-green-600">{after[i][1] !== v ? `→ ${after[i][1]}` : ""}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {bonusBits.length > 0 && <p className="mt-1 text-xs text-slate-500">Includes {bonusBits.join(" · ")}</p>}

              <div className="mt-3">
                {!c.owned ? (
                  <>
                    <Button variant="gold" className="w-full" disabled={busy || Boolean(unlockBlock)} onClick={act.onUnlock}>
                      🔓 Unlock for {state.next_unlock ? fmtGold(state.next_unlock.gold) : "—"} gold
                    </Button>
                    {unlockBlock && <p className="mt-1 text-center text-xs font-bold text-red-600">{unlockBlock}</p>}
                  </>
                ) : training ? (
                  <Progress start={c.upgrade_started_at!} end={c.upgrade_ends_at!} now={serverNow} label={`💪 Training to level ${level + 1}`} />
                ) : c.next_level ? (
                  <>
                    <div className="mb-1 flex justify-between text-sm font-bold text-slate-500">
                      <span className="flex items-center gap-1"><GoldCoin className="h-4 w-4" /> {fmtGold(c.next_level.cost)}</span>
                      <span>⏱ {fmtDuration(c.next_level.build_seconds)}</span>
                    </div>
                    <Button className="w-full" disabled={busy || Boolean(blocker)} onClick={act.onUpgrade}>
                      Upgrade to level {c.next_level.level}
                    </Button>
                    {blocker && <p className="mt-1 text-center text-xs font-bold text-red-600">{blocker}</p>}
                  </>
                ) : (
                  <p className="text-center font-bold text-slate-400">Max level reached</p>
                )}
              </div>

              <div className="mt-4">
                <h3 className="font-display text-lg">Voice lines</h3>
                <div className="mt-1 flex flex-wrap gap-2">
                  {VOICE_SLOTS.map((v) => (
                    <button key={v} disabled className="rounded-xl bg-slate-100 px-3 py-1.5 text-sm font-bold text-slate-400">
                      ▶ {v}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-slate-400">Recording and playback arrive with the Voice Studio (Phase 4).</p>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      {picker && (
        <div onClick={(e) => e.stopPropagation()}>
          <GearPicker
            cfg={cfg}
            slot={picker}
            hero={c}
            gear={state.gear}
            characters={characters}
            gold={state.gold}
            busy={busy}
            onEquip={act.onEquip}
            onUpgrade={act.onUpgradeGear}
            onClose={() => setPicker(null)}
          />
        </div>
      )}
    </div>
  );
}

function SkinChip({
  label, hint, color, active, disabled, onClick,
}: {
  label: string;
  hint?: string;
  color?: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={hint}
      className={`rounded-xl border-2 px-2 py-1 text-left text-xs font-extrabold transition disabled:cursor-not-allowed ${
        active ? "bg-sky-500 text-white" : "bg-white text-slate-700 hover:bg-slate-50"
      } ${disabled && !active ? "opacity-45" : ""}`}
      style={{ borderColor: active ? "#0ea5e9" : (color ?? "#e2e8f0") }}
    >
      {label}
      {hint && <span className="block text-[10px] font-bold text-slate-400">{hint}</span>}
    </button>
  );
}

function Progress({ start, end, now, label }: { start: string; end: string; now: number; label: string }) {
  const s = Date.parse(start);
  const e = Date.parse(end);
  const t = Math.min(1, Math.max(0, (now - s) / Math.max(1, e - s)));
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm font-bold">
        <span className="text-slate-600">{label}</span>
        <span className="text-sky-600">{fmtDuration((e - now) / 1000)}</span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-green-500" style={{ width: `${t * 100}%` }} />
      </div>
    </div>
  );
}
