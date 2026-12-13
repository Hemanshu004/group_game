"use client";

import type { ReactNode } from "react";
import { Button, GoldCoin, Panel } from "@/components/ui";
import { fmtGold } from "@/lib/game/format";
import { gearPct, gearUpgradeCost, type ProgressionConfig } from "@/lib/game/progression";
import type { CharacterDef, Gear, GearSlot } from "@/lib/game/types";

/** Gear pieces, the gear picker, stars, and the reveal popup used by chests. */

const RARITY_RANK = { legendary: 0, epic: 1, rare: 2, common: 3 } as const;

export function Stars({ n, max = 5, className = "" }: { n: number; max?: number; className?: string }) {
  return (
    <span className={`whitespace-nowrap leading-none ${className}`} aria-label={`${n} of ${max} stars`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < n ? "text-yellow-400 [text-shadow:0_1px_0_#a16207]" : "text-slate-300"}>
          ★
        </span>
      ))}
    </span>
  );
}

const boostLabel = (cfg: ProgressionConfig, g: Gear, healer: boolean) =>
  `+${gearPct(cfg, g)}% ${g.slot === "armour" ? "HP" : healer ? "healing" : "damage"}`;

/** One slot on the character detail screen. */
export function GearTile({
  cfg, slot, gear, healer, disabled, onClick,
}: {
  cfg: ProgressionConfig;
  slot: GearSlot;
  gear: Gear | null;
  healer: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const r = gear ? cfg.gear.rarities[gear.rarity] : null;
  const s = cfg.gear.slots[slot];
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full min-w-0 items-center gap-2 rounded-2xl border-2 bg-white p-2 text-left transition hover:-translate-y-0.5 disabled:opacity-50 disabled:hover:translate-y-0"
      style={{ borderColor: r?.color ?? "#e2e8f0", borderStyle: gear ? "solid" : "dashed" }}
    >
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-2xl"
        style={{ background: r ? `${r.color}22` : "#f1f5f9" }}
      >
        {s.emoji}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-extrabold" style={{ color: r?.color ?? "#94a3b8" }}>
          {gear ? gear.name : `No ${s.label.toLowerCase()}`}
        </span>
        <span className="block truncate text-xs font-bold text-slate-500">
          {gear ? `Lv ${gear.level} · ${boostLabel(cfg, gear, healer)}` : "Tap to equip"}
        </span>
      </span>
    </button>
  );
}

/** Pick / swap / upgrade the gear in one slot of one hero. */
export function GearPicker({
  cfg, slot, hero, gear, characters, gold, busy, onEquip, onUpgrade, onClose,
}: {
  cfg: ProgressionConfig;
  slot: GearSlot;
  hero: CharacterDef;
  gear: Gear[];
  characters: Record<string, CharacterDef>;
  gold: number;
  busy: boolean;
  onEquip: (g: Gear, on: string | null) => void;
  onUpgrade: (g: Gear) => void;
  onClose: () => void;
}) {
  const s = cfg.gear.slots[slot];
  const items = gear
    .filter((g) => g.slot === slot)
    .sort((a, b) =>
      a.equipped_on === hero.id ? -1 : b.equipped_on === hero.id ? 1 :
      RARITY_RANK[a.rarity] - RARITY_RANK[b.rarity] || b.level - a.level);
  const healer = hero.role === "healer";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center" onClick={onClose}>
      <Panel className="max-h-[88vh] w-full max-w-lg overflow-y-auto">
        <div onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between">
            <div>
              <h2 className="font-display text-2xl">{s.emoji} {s.label} for {hero.name}</h2>
              <p className="text-xs font-bold text-slate-500">Boosts {s.boosts}. One {s.label.toLowerCase()} per hero.</p>
            </div>
            <button onClick={onClose} className="text-3xl leading-none text-slate-400" aria-label="Close">×</button>
          </div>

          {items.length === 0 && (
            <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-center text-sm font-bold text-slate-500">
              No {s.label.toLowerCase()} pieces yet. Gear comes from raid chests (one per 3-star raid) and the shop.
            </p>
          )}

          <div className="mt-3 flex flex-col gap-2">
            {items.map((g) => {
              const r = cfg.gear.rarities[g.rarity];
              const cost = gearUpgradeCost(cfg, g);
              const here = g.equipped_on === hero.id;
              const elsewhere = g.equipped_on && !here ? characters[g.equipped_on]?.name ?? g.equipped_on : null;
              return (
                <div key={g.id} className="flex items-center gap-2 rounded-2xl border-2 p-2" style={{ borderColor: here ? r.color : `${r.color}55` }}>
                  <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: r.color }} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-extrabold" style={{ color: r.color }}>{g.name}</p>
                    <p className="text-xs font-bold text-slate-500">
                      {r.label} · Lv {g.level}/{cfg.gear.max_level} · {boostLabel(cfg, g, healer)}
                      {here && " · equipped"}
                      {elsewhere && ` · on ${elsewhere}`}
                    </p>
                  </div>
                  {cost !== null ? (
                    <button
                      disabled={busy || gold < cost}
                      onClick={() => onUpgrade(g)}
                      title={gold < cost ? `Need ${fmtGold(cost - gold)} more gold` : `Upgrade to level ${g.level + 1}`}
                      className="flex shrink-0 items-center gap-1 rounded-xl bg-yellow-100 px-2 py-1.5 text-xs font-extrabold text-yellow-900 hover:bg-yellow-200 disabled:opacity-50"
                    >
                      ⬆ <GoldCoin className="h-3.5 w-3.5" /> {fmtGold(cost)}
                    </button>
                  ) : (
                    <span className="shrink-0 text-xs font-extrabold text-slate-400">MAX</span>
                  )}
                  {here ? (
                    <Button variant="ghost" className="shrink-0 px-3 py-1.5 text-sm" disabled={busy} onClick={() => onEquip(g, null)}>
                      Remove
                    </Button>
                  ) : (
                    <Button className="shrink-0 px-3 py-1.5 text-sm" disabled={busy} onClick={() => onEquip(g, hero.id)}>
                      Equip
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </Panel>
    </div>
  );
}

/** Pop-up reward reveal (chests). */
export function Reveal({
  color, title, subtitle, children, onClose,
}: {
  color: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-slate-900/70" onClick={onClose}>
      <style>{`
        @keyframes gc-spin { to { transform: rotate(360deg); } }
        @keyframes gc-pop { 0% { transform: scale(0.2); opacity: 0 } 60% { transform: scale(1.12); opacity: 1 } 100% { transform: scale(1) } }
      `}</style>
      <div
        className="absolute h-[120vmax] w-[120vmax] opacity-50"
        style={{ background: `repeating-conic-gradient(${color}88 0deg 12deg, transparent 12deg 24deg)`, animation: "gc-spin 20s linear infinite" }}
      />
      <div className="relative flex flex-col items-center text-center" style={{ animation: "gc-pop 0.6s ease-out both" }}>
        {children}
        <h2 className="font-display mt-2 text-4xl text-white drop-shadow-[0_4px_0_rgba(0,0,0,0.4)]" style={{ color }}>{title}</h2>
        {subtitle && <p className="mt-2 max-w-md rounded-2xl bg-white/90 px-4 py-2 font-bold text-slate-700">{subtitle}</p>}
        <Button variant="gold" className="mt-4" onClick={onClose}>Nice!</Button>
      </div>
    </div>
  );
}

/** Big gear icon for the chest reveal. */
export function GearBadge({ cfg, gear }: { cfg: ProgressionConfig; gear: Gear }) {
  const r = cfg.gear.rarities[gear.rarity];
  return (
    <div
      className="flex h-36 w-36 items-center justify-center rounded-[2rem] border-4 bg-white text-7xl shadow-2xl"
      style={{ borderColor: r.color, boxShadow: `0 0 40px 8px ${r.color}99` }}
    >
      {cfg.gear.slots[gear.slot].emoji}
    </div>
  );
}
