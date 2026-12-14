"use client";

/**
 * New versions without "please refresh".
 *
 * After every deploy, a tab (or the installed app) that was left open still runs the old
 * version, and the files of the old version are gone from the server: opening another screen
 * then fails to load ("ChunkLoadError") until someone refreshes. So:
 *  - a failed download of the app's own code reloads the page once (at most every 30 s);
 *  - when the app comes back to the screen it asks /api/version, and if a new version is out it
 *    reloads — but never in the middle of a battle or replay (it waits until you leave it).
 */

export const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
const KEY = "gc.reloadedAt";

const isChunkError = (e: unknown) => {
  const msg = String((e as { message?: string })?.message ?? e ?? "");
  const name = String((e as { name?: string })?.name ?? "");
  return (
    name === "ChunkLoadError" ||
    /Loading (CSS )?chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load chunk/i.test(msg)
  );
};

function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 30000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* private mode: still reload */
  }
  window.location.reload();
  return true;
}

/** Call with an error from loading code: reloads (once) if it is a stale-version error. */
export function reloadForNewVersion(e: unknown) {
  if (typeof window !== "undefined" && isChunkError(e) && reloadOnce()) return;
  console.error(e);
}

let newVersion = false;
const inBattle = () => /^\/(attack|replay)/.test(window.location.pathname);

/** Ask the server which version is live; reload now (or once the battle is over) if it changed. */
export async function checkVersion() {
  if (BUILD_ID === "dev" || typeof window === "undefined") return;
  try {
    const r = await fetch("/api/version", { cache: "no-store" });
    const { id } = (await r.json()) as { id?: string };
    if (id && id !== "dev" && id !== BUILD_ID) newVersion = true;
  } catch {
    return;
  }
  if (newVersion && !inBattle()) reloadOnce();
}

/** Leaving a battle / replay with a new version waiting: load it now. */
export function maybeReloadAfterNavigation() {
  if (newVersion && !inBattle()) reloadOnce();
}

let wired = false;
export function watchVersion() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  window.addEventListener("unhandledrejection", (e) => isChunkError(e.reason) && reloadOnce());
  window.addEventListener("error", (e) => isChunkError(e.error ?? e.message) && reloadOnce());
  document.addEventListener("visibilitychange", () => !document.hidden && void checkVersion());
  window.setInterval(() => !document.hidden && void checkVersion(), 10 * 60 * 1000);
}
