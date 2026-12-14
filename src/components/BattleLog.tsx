"use client";

/**
 * 🛡️ Battle log (village): who raided me (with Watch replay + Revenge) and my own raids.
 * A red badge counts new defenses; a raid notification opens it (/village?log=1).
 * Also shows my shield while it lasts.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useGame } from "@/components/GameContext";
import { CharacterPortrait } from "@/components/CharacterArt";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { fmtGold } from "@/lib/game/format";
import { skinArt } from "@/lib/game/progression";
import type { BattleLog as Log, LogEntry } from "@/lib/game/battle";

export function BattleLog({ className = "", hidden = false }: { className?: string; hidden?: boolean }) {
  const router = useRouter();
  const [log, setLog] = useState<Log | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"defenses" | "attacks">("defenses");
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("get_battle_log");
    if (!error) setLog(data as Log);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // live updates bring new raids at once; this slow check is only a safety net
    const t = window.setInterval(() => !document.hidden && load(), 120000);
    // opened from a raid notification
    if (new URLSearchParams(window.location.search).get("log") === "1") {
      setOpen(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => window.clearInterval(t);
  }, [load]);

  useLive(["battles"], () => void load());

  // the shield countdown ticks every second
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // seen once opened (the "new" marks stay until the next load)
  useEffect(() => {
    if (!open || !log?.unseen) return;
    void supabaseBrowser()
      .rpc("mark_battle_log_seen")
      .then(() => setLog((l) => (l ? { ...l, unseen: 0 } : l)));
  }, [open, log?.unseen]);

  const shieldLeft = log?.shield_until && now ? Math.max(0, Math.ceil((Date.parse(log.shield_until) - now) / 1000)) : 0;
  const rows = log ? log[tab] : [];

  return (
    <>
      <div className={`pointer-events-none fixed left-2 z-20 flex flex-col items-start gap-1 sm:left-3 ${hidden ? "hidden" : ""} ${className}`}>
        <button
          onClick={() => {
            setOpen(true);
            void load();
          }}
          className="pointer-events-auto relative rounded-xl border-2 border-white/80 bg-slate-900/75 px-2.5 py-1 text-sm font-extrabold text-white shadow"
        >
          🛡️ Battle log
          {(log?.unseen ?? 0) > 0 && (
            <span className="absolute -right-2 -top-2 min-w-5 rounded-full bg-red-500 px-1 text-center text-xs leading-5 text-white shadow">
              {log!.unseen}
            </span>
          )}
        </button>
        {shieldLeft > 0 && (
          <span className="rounded-full bg-sky-500/90 px-2 py-0.5 text-xs font-extrabold text-white shadow">
            🛡️ Shield {Math.floor(shieldLeft / 60)}:{String(shieldLeft % 60).padStart(2, "0")}
          </span>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3" onClick={() => setOpen(false)}>
          <div className="flex max-h-[88dvh] w-full max-w-lg flex-col rounded-3xl bg-white p-4 shadow-2xl short:p-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl">🛡️ Battle log</h3>
              <button onClick={() => setOpen(false)} className="text-2xl leading-none text-slate-400" aria-label="Close">×</button>
            </div>
            <div className="mt-2 flex gap-1.5">
              {(["defenses", "attacks"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`rounded-full px-3 py-1 text-sm font-extrabold ${tab === t ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-500"}`}
                >
                  {t === "defenses" ? "🛡️ Defenses" : "⚔️ My raids"}
                </button>
              ))}
            </div>
            {shieldLeft > 0 && tab === "defenses" && (
              <p className="mt-2 rounded-xl bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-700">
                You have a shield for {Math.ceil(shieldLeft / 60)} min: nobody can attack you. Attacking someone removes it.
              </p>
            )}
            <ul className="mt-2 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {!log && <li className="text-sm font-bold text-slate-400">Loading…</li>}
              {log && rows.length === 0 && (
                <li className="text-sm font-bold text-slate-400">{tab === "defenses" ? "Nobody has raided you yet." : "You haven't raided anybody yet."}</li>
              )}
              {rows.map((r) => (
                <Row
                  key={r.id}
                  r={r}
                  mine={tab === "attacks"}
                  onReplay={() => router.push(`/replay?id=${r.id}`)}
                  onRevenge={() => router.push(`/attack?id=${r.other}&revenge=${r.id}`)}
                />
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

function Row({ r, mine, onReplay, onRevenge }: { r: LogEntry; mine: boolean; onReplay: () => void; onRevenge: () => void }) {
  const { characters, skinOf } = useGame();
  const c = r.character_id ? characters[r.character_id] : null;
  const skin = c ? skinOf(r.other, c.id) : null;
  const stars = "★".repeat(r.stars) + "☆".repeat(3 - r.stars);
  let text: string;
  if (mine) {
    text = r.closed
      ? `You left your raid on ${r.name} — it counted as a loss`
      : r.stars > 0
        ? `You raided ${r.name} — ${r.stars}★, +${fmtGold(r.loot)} gold`
        : `You attacked ${r.name} — their village held (${r.pct}%)`;
  } else {
    text = r.closed
      ? `${r.name} attacked but left early — you win`
      : r.stars > 0
        ? `${r.name} raided you — ${r.stars}★, stole ${fmtGold(r.loot)} gold`
        : `${r.name} attacked — your village held (${r.pct}%)`;
  }
  return (
    <li className={`flex items-center gap-2 rounded-2xl px-2 py-1.5 ${r.new ? "bg-red-50 ring-2 ring-red-200" : "bg-slate-50"}`}>
      {c ? <CharacterPortrait src={skinArt(c, skin)} name={c.name} size={36} ring={c.color} skin={skin} /> : <span className="text-2xl">⚔️</span>}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold leading-tight text-slate-700">{text}</div>
        <div className="flex items-center gap-2 text-xs font-bold text-slate-400">
          <span className="text-yellow-500">{stars}</span>
          <span className={r.trophies < 0 ? "text-red-500" : "text-sky-600"}>🏆 {r.trophies >= 0 ? "+" : ""}{r.trophies}</span>
          <span>{ago(r.at)}</span>
          {r.is_bot && <span className="text-red-400">test bot</span>}
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
        {r.replay && (
          <button onClick={onReplay} className="rounded-xl bg-sky-100 px-2 py-1 text-xs font-extrabold text-sky-700">
            ▶ Watch replay
          </button>
        )}
        {!mine && r.revenge && (
          <button onClick={onRevenge} className="rounded-xl bg-red-500 px-2 py-1 text-xs font-extrabold text-white shadow-[0_2px_0_#991b1b]">
            ⚔️ Revenge
          </button>
        )}
      </div>
    </li>
  );
}

/** "5 min ago", "3 h ago", "2 d ago". */
function ago(iso: string) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
