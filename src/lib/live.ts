"use client";

/**
 * Live updates without refreshing the page.
 *
 * - Supabase Realtime: one channel for the signed-in player. Changes to their own rows (gold,
 *   buildings, heroes, army, chests, gear), to every player (world map: gold, trophies, Town Hall),
 *   to battles they are in and to the group feed arrive as "topics".
 * - Coming back to the app (tab shown again, phone unlocked, back online, window focused): the
 *   login is refreshed, a dropped Realtime connection is re-opened and every screen reloads its
 *   data once ("resume"), because changes made while the phone slept may have been missed.
 *
 * Screens use `useLive(["heroes", "me"], reload)`: reload runs on those topics and on resume.
 */

import { useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabaseBrowser } from "./supabase/client";

export type LiveTopic =
  | "me" // my players row: gold, trophies, Town Hall, shield …
  | "players" // any player's row (world map, leaderboard)
  | "buildings" // my buildings (upgrades, mines)
  | "heroes" // my heroes + gear
  | "army" // my troops
  | "chests" // my chests
  | "battles" // battles I attacked or defended
  | "feed" // group feed
  | "resume"; // came back to the app: reload everything once

type Fn = (topic: LiveTopic) => void;
const listeners = new Set<{ topics: Set<LiveTopic>; fn: Fn }>();
const timers = new Map<LiveTopic, number>();

/** Several changes in a burst (one upgrade touches gold + building) → one reload per topic. */
function fire(topic: LiveTopic, delay = 250) {
  if (typeof window === "undefined") return;
  window.clearTimeout(timers.get(topic));
  timers.set(
    topic,
    window.setTimeout(() => {
      timers.delete(topic);
      for (const l of listeners) if (l.topics.has(topic) || topic === "resume") l.fn(topic);
    }, delay),
  );
}

/** Tell every screen about a change made here (e.g. after an action that the server confirmed). */
export const liveBump = (topic: LiveTopic) => fire(topic, 0);

let playerId: string | null = null;
let channel: RealtimeChannel | null = null;
let joined = false;
let retry = 0;
let retryTimer: number | undefined;

function open() {
  const sb = supabaseBrowser();
  if (!playerId) return;
  const me = playerId;
  const ch = sb.channel(`live:${me}:${Date.now()}`);
  const own = (table: string, topic: LiveTopic) =>
    ch.on("postgres_changes", { event: "*", schema: "public", table, filter: `player_id=eq.${me}` }, () => fire(topic));
  ch.on("postgres_changes", { event: "*", schema: "public", table: "players" }, (p) => {
    const row = (p.new ?? p.old) as { id?: string } | null;
    if (row?.id === me) fire("me");
    fire("players", 600);
  });
  own("buildings", "buildings");
  own("player_heroes", "heroes");
  own("player_gear", "heroes");
  own("player_troops", "army");
  own("player_chests", "chests");
  ch.on("postgres_changes", { event: "*", schema: "public", table: "battles", filter: `defender_id=eq.${me}` }, () => fire("battles"));
  ch.on("postgres_changes", { event: "*", schema: "public", table: "battles", filter: `attacker_id=eq.${me}` }, () => fire("battles"));
  ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "feed" }, () => fire("feed"));
  ch.subscribe((status) => {
    if (channel !== ch) return;
    if (status === "SUBSCRIBED") {
      // reconnected after a drop: catch up on whatever happened meanwhile
      if (retry > 0) fire("resume", 100);
      joined = true;
      retry = 0;
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      joined = false;
      reconnectSoon();
    }
  });
  channel = ch;
}

function close() {
  const ch = channel;
  channel = null;
  joined = false;
  if (ch) void supabaseBrowser().removeChannel(ch);
}

function reconnectSoon() {
  window.clearTimeout(retryTimer);
  if (!playerId || document.hidden) return; // resume() reconnects when the app is shown again
  const wait = Math.min(30000, 1000 * 2 ** Math.min(retry, 5));
  retry++;
  retryTimer = window.setTimeout(() => {
    close();
    open();
  }, wait);
}

let lastResume = 0;
async function resume() {
  if (!playerId || document.hidden) return;
  const now = Date.now();
  if (now - lastResume < 2000) return;
  lastResume = now;
  const sb = supabaseBrowser();
  // refreshes an expired login token (the phone slept through the automatic refresh)
  await sb.auth.getSession().catch(() => null);
  if (!joined) {
    retry = Math.max(retry, 1);
    close();
    open();
  }
  fire("resume", 0);
}

let hiddenAt = 0;
function onVisibility() {
  if (document.hidden) hiddenAt = Date.now();
  // a quick look at another app doesn't need a full reload; a few seconds or more does
  else if (!hiddenAt || Date.now() - hiddenAt > 3000 || !joined) void resume();
}

let wired = false;
function wire() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", () => void resume());
  window.addEventListener("pageshow", (e) => (e as PageTransitionEvent).persisted && void resume());
  window.addEventListener("focus", () => !joined && void resume());
}

/** Start (or switch) live updates for the signed-in player. null = stop. */
export function startLive(id: string | null) {
  if (typeof window === "undefined" || id === playerId) return;
  wire();
  close();
  playerId = id;
  retry = 0;
  if (id) open();
}

/** Run `fn` when any of these topics change, and once whenever the app comes back. */
export function useLive(topics: LiveTopic[], fn: Fn) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  const key = topics.join(",");
  useEffect(() => {
    const l = { topics: new Set(key.split(",") as LiveTopic[]), fn: (t: LiveTopic) => ref.current(t) };
    listeners.add(l);
    return () => void listeners.delete(l);
  }, [key]);
}
