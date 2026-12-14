"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { useGame } from "@/components/GameContext";
import type { FeedItem } from "@/lib/game/types";

/**
 * Group feed as toasts (bottom-left of the World map and the Village):
 *  - only NEW events pop up (the last seen id is remembered per player on this device,
 *    so a reload does not show old lines again);
 *  - each toast slides in, stays 10 s, then fades; at most 3 (newest on top), older
 *    ones fade early; tap one to dismiss it;
 *  - "📜 Activity" opens the last 50 events.
 */

const SHOW_MS = 10_000;
const FADE_MS = 400;
const MAX_TOASTS = 3;
/** Live updates bring new lines at once (useLive); this slower check is only a safety net. */
const POLL_MS = 60_000;

type Toast = FeedItem & { leaving: boolean };

const seenKey = (player: string) => `gc.feed.seen.${player}`;

export function FeedToasts({ hidden = false, className = "" }: { hidden?: boolean; className?: string }) {
  const { me } = useGame();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [history, setHistory] = useState<FeedItem[] | null>(null);
  const timers = useRef(new Map<number, number>());

  const remove = useCallback((id: number) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.clearTimeout(timers.current.get(id));
    timers.current.set(id, window.setTimeout(() => {
      timers.current.delete(id);
      setToasts((t) => t.filter((x) => x.id !== id));
    }, FADE_MS));
  }, []);

  const show = useCallback(
    (items: FeedItem[]) => {
      // newest on top
      setToasts((cur) => [...items.map((i) => ({ ...i, leaving: false })).reverse(), ...cur]);
      for (const i of items) timers.current.set(i.id, window.setTimeout(() => remove(i.id), SHOW_MS));
    },
    [remove],
  );

  // at most 3 at a time: older ones fade out early
  useEffect(() => {
    toasts.filter((t) => !t.leaving).slice(MAX_TOASTS).forEach((t) => remove(t.id));
  }, [toasts, remove]);

  // poll for new events (cheap: one small query every 10 s while the page is open)
  useEffect(() => {
    if (!me) return;
    const sb = supabaseBrowser();
    const key = seenKey(me.id);
    let live = true;

    const check = async () => {
      const seen = Number(localStorage.getItem(key) ?? NaN);
      if (Number.isNaN(seen)) {
        // first visit on this device: start from now, don't replay history
        const { data } = await sb.from("feed").select("id").order("id", { ascending: false }).limit(1);
        if (live) localStorage.setItem(key, String(data?.[0]?.id ?? 0));
        return;
      }
      const { data } = await sb
        .from("feed")
        .select("id, kind, text, created_at")
        .gt("id", seen)
        .order("id", { ascending: true })
        .limit(10);
      if (!live || !data?.length) return;
      // another tab may have shown them already
      if (Number(localStorage.getItem(key) ?? 0) >= data[data.length - 1].id) return;
      localStorage.setItem(key, String(data[data.length - 1].id));
      show((data as FeedItem[]).slice(-MAX_TOASTS));
    };

    void check();
    checkRef.current = check;
    const t = window.setInterval(() => {
      if (!document.hidden) void check();
    }, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [me, show]);

  const checkRef = useRef<(() => Promise<void>) | null>(null);
  useLive(["feed"], () => void checkRef.current?.());

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => window.clearTimeout(t));
  }, []);

  const openHistory = async () => {
    const { data } = await supabaseBrowser()
      .from("feed")
      .select("id, kind, text, created_at")
      .order("id", { ascending: false })
      .limit(50);
    setHistory((data ?? []) as FeedItem[]);
  };

  return (
    <>
      <div className={`pointer-events-none fixed left-2 z-20 flex flex-col items-start gap-1.5 sm:left-3 ${hidden ? "hidden" : ""} ${className}`}>
        <button
          onClick={openHistory}
          className="pointer-events-auto order-last rounded-full border-2 border-white/80 bg-slate-900/70 px-2.5 py-0.5 text-xs font-extrabold text-white shadow"
        >
          📜 Activity
        </button>
        {toasts.map((t) => (
          <button
            key={t.id}
            onClick={() => remove(t.id)}
            title="Tap to dismiss"
            className={`feed-toast pointer-events-auto max-w-[17rem] rounded-xl bg-white/95 px-3 py-1.5 text-left text-xs font-bold text-slate-700 shadow-lg sm:max-w-xs ${
              t.leaving ? "feed-toast-out" : ""
            }`}
          >
            {t.text}
          </button>
        ))}
      </div>

      {history && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setHistory(null)}>
          <div className="flex max-h-[85dvh] w-full max-w-md flex-col rounded-3xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl">📜 Activity</h3>
              <button onClick={() => setHistory(null)} className="text-2xl leading-none text-slate-400" aria-label="Close">×</button>
            </div>
            <p className="text-xs font-bold text-slate-400">The last 50 events in the group</p>
            <ul className="mt-2 flex-1 space-y-1 overflow-y-auto pr-1">
              {history.length === 0 && <li className="text-sm font-bold text-slate-400">Nothing yet.</li>}
              {history.map((f) => (
                <li key={f.id} className="rounded-xl bg-slate-50 px-3 py-1.5 text-sm">
                  <span className="font-semibold text-slate-700">{f.text}</span>
                  <span className="ml-2 whitespace-nowrap text-xs text-slate-400">{when(f.created_at)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

/** "5 min ago", "3 h ago", "2 d ago". */
function when(iso: string) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
