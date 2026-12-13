import type { Building } from "./types";

/** Mine gold available right now (same formula as the server's _mine_available). */
export function mineAvailable(b: Building, serverNowMs: number): number {
  if (b.type !== "gold_mine" || b.level < 1 || b.upgrade_ends_at || !b.current) return 0;
  const secs = Math.max(0, (serverNowMs - Date.parse(b.last_collected_at)) / 1000);
  return Math.min(b.current.mine_cap, Math.floor((b.current.gold_per_hour * secs) / 3600));
}
