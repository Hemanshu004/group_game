"use client";

/**
 * Character voices: public/assets/voices/<character>_<category>.mp3, listed by /api/voices.
 *
 * Categories: tap · drop · battle (battle_1, battle_2, … = a random one) · ability · win · defeat.
 * A missing category falls back to any clip of that character; no clips = silent.
 *
 * One voice at a time: while a voice plays, a new one is skipped — except ability / win /
 * defeat, which cut off battle chatter. Clips stop after 4 s.
 *
 * Playback uses Web Audio (decoded buffers): heroes in a battle are preloaded, everyone
 * else loads on first use. Mobile browsers (iPhone Safari, Android Chrome) keep audio locked
 * until a tap, and lock it again when the phone sleeps or the app goes to the background
 * ("suspended" / "interrupted"), so EVERY tap checks the audio and wakes it up if needed.
 * A failed download (bad signal) is never remembered: the next play tries again.
 *
 * Settings (on/off, volume) are saved per player on this device (localStorage).
 */

export type VoiceCategory = "tap" | "drop" | "battle" | "ability" | "win" | "defeat" | "taunt";
export type VoiceManifest = Record<string, Partial<Record<VoiceCategory | "other", string[]>>>;
export interface VoiceSettings { on: boolean; volume: number }

const MAX_MS = 4000;
/** These may cut off battle chatter. */
const INTERRUPTS: VoiceCategory[] = ["ability", "win", "defeat"];
const DEFAULTS: VoiceSettings = { on: true, volume: 0.8 };

let manifest: VoiceManifest | null = null;
let manifestLoading: Promise<VoiceManifest> | null = null;
let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
const lastClip = new Map<string, string>();
let current: { id: string; cat: VoiceCategory; src: AudioBufferSourceNode; timer: number } | null = null;
/** A clip being loaded to play next (counts as "playing" so nothing else starts meanwhile). */
let pending: { id: string; cat: VoiceCategory; token: number } | null = null;
let token = 0;
const listeners = new Set<(id: string | null) => void>();
const settingListeners = new Set<(s: VoiceSettings) => void>();

// ------------------------------------------------------------------ settings (per player)
let playerKey = "anon";
const storeKey = () => `gc.voice.${playerKey}`;

/** Call once the signed-in player is known, so each player keeps their own settings. */
export function setVoicePlayer(playerId: string | null | undefined) {
  const next = playerId || "anon";
  if (next === playerKey) return;
  playerKey = next;
  const s = voiceSettings();
  applyVolume(s);
  settingListeners.forEach((f) => f(s));
}

/**
 * Settings version: bumping it turns voices back ON (at a good volume) once for everyone, e.g.
 * players who switched them off or down while voices weren't working yet.
 */
const SETTINGS_V = 2;

export function voiceSettings(): VoiceSettings {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    let s = JSON.parse(localStorage.getItem(storeKey()) ?? "{}");
    if (s.v !== SETTINGS_V) {
      s = { on: true, volume: Math.max(typeof s.volume === "number" ? s.volume : 0, DEFAULTS.volume), v: SETTINGS_V };
      localStorage.setItem(storeKey(), JSON.stringify(s));
    }
    return {
      on: s.on !== false,
      volume: typeof s.volume === "number" ? Math.min(1, Math.max(0, s.volume)) : DEFAULTS.volume,
    };
  } catch {
    return DEFAULTS;
  }
}

export function setVoiceSettings(s: Partial<VoiceSettings>) {
  const next = { ...voiceSettings(), ...s, v: SETTINGS_V };
  localStorage.setItem(storeKey(), JSON.stringify(next));
  applyVolume(next);
  if (!next.on) stopVoice();
  settingListeners.forEach((f) => f(next));
}

export function onVoiceSettings(fn: (s: VoiceSettings) => void) {
  settingListeners.add(fn);
  return () => void settingListeners.delete(fn);
}

function applyVolume(s: VoiceSettings) {
  if (gain && ctx) gain.gain.setValueAtTime(s.on ? s.volume : 0, ctx.currentTime);
}

// ------------------------------------------------------------------ audio context + unlock
function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    // iPhone: play voices even with the ring/silent switch on (Safari 16.4+)
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "playback";
    ctx = new AC();
    gain = ctx.createGain();
    gain.connect(ctx.destination);
    applyVolume(voiceSettings());
  }
  return ctx;
}

/** Runs inside every user gesture while audio isn't running: resume it and play one silent sample. */
function unlock() {
  const c = audio();
  if (!c || c.state === "running") return;
  void c.resume().catch(() => {});
  try {
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination);
    src.start(0);
  } catch {
    /* ignore */
  }
}

const UNLOCK_EVENTS = ["pointerdown", "touchend", "mousedown", "keydown"] as const;

if (typeof document !== "undefined") {
  // kept for the whole session: the phone locks audio again after sleeping
  for (const e of UNLOCK_EVENTS) document.addEventListener(e, unlock, { capture: true, passive: true });
  // no voices from a hidden tab; back on screen: wake the audio (works without a tap on most phones;
  // if not, the next tap does it)
  const wake = () => {
    if (document.hidden) return stopVoice();
    if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", wake);
  window.addEventListener("focus", wake);
}

// ------------------------------------------------------------------ clips
export function loadVoices(): Promise<VoiceManifest> {
  if (manifest) return Promise.resolve(manifest);
  manifestLoading ??= fetch("/api/voices")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((m: VoiceManifest) => (manifest = m))
    .catch(() => {
      manifestLoading = null; // try again next time (a failed load must not mean silence all session)
      return {} as VoiceManifest;
    });
  return manifestLoading;
}

/** Wait (up to `ms`) for the audio to run — resume() can hang outside a tap on iPhone. */
function resumeWithin(c: AudioContext, ms = 600): Promise<void> {
  return Promise.race([c.resume().catch(() => {}), new Promise<void>((r) => window.setTimeout(r, ms))]);
}

function loadBuffer(url: string): Promise<AudioBuffer | null> {
  let p = buffers.get(url);
  if (!p) {
    const c = audio();
    p = !c
      ? Promise.resolve(null)
      : fetch(url)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((data) => new Promise<AudioBuffer>((res, rej) => c.decodeAudioData(data, res, rej)))
          .catch(() => {
            buffers.delete(url); // try again next time
            return null;
          });
    buffers.set(url, p);
  }
  return p;
}

function allClips(id: string): string[] {
  const m = manifest?.[id];
  return m ? Object.values(m).flat() : [];
}

/** Clips for a category, or any of that character's clips if it has none (a taunt falls back to tap first). */
function clipsFor(id: string, cat: VoiceCategory): string[] {
  const own = manifest?.[id]?.[cat];
  if (own?.length) return own;
  const tap = manifest?.[id]?.tap;
  if (cat === "taunt" && tap?.length) return tap;
  return allClips(id);
}

/** Every clip of a character by category (Voice Studio). */
export async function voiceLines(id: string): Promise<Partial<Record<VoiceCategory | "other", string[]>>> {
  const m = await loadVoices();
  return m[id] ?? {};
}

/** Load every clip of these characters now (the heroes in a battle). */
export async function preloadVoices(ids: string[]) {
  await loadVoices();
  await Promise.all(ids.flatMap((id) => allClips(id).map(loadBuffer)));
}

// ------------------------------------------------------------------ playing
/** Who is talking right now (character id) — for the speech bubble. */
export function speakingNow() {
  return current?.id ?? null;
}

export function onSpeaking(fn: (id: string | null) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

const emit = (id: string | null) => listeners.forEach((f) => f(id));

export function stopVoice() {
  pending = null;
  if (!current) return;
  const c = current;
  current = null;
  window.clearTimeout(c.timer);
  try {
    c.src.onended = null;
    c.src.stop();
  } catch {
    /* already stopped */
  }
  emit(null);
}

/** May a new line of this category start now? */
function mayStart(cat: VoiceCategory) {
  const busy = current ?? pending;
  if (!busy) return true;
  return INTERRUPTS.includes(cat) && busy.cat === "battle";
}

/**
 * A short two-note "ready" chime (synthesised, no file). Plays alongside voices, uses the
 * voice on/off + volume settings, and stays silent until audio is unlocked.
 */
export function playChime() {
  const s = voiceSettings();
  const c = audio();
  if (!c || !gain || !s.on || s.volume <= 0 || c.state !== "running") return;
  const t0 = c.currentTime;
  [880, 1320].forEach((f, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "triangle";
    o.frequency.value = f;
    const at = t0 + i * 0.09;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.25, at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(g).connect(gain!);
    o.start(at);
    o.stop(at + 0.25);
  });
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Resolves once no voice is playing or loading (gives up after `maxMs`). */
async function whenQuiet(maxMs = 5000) {
  const end = Date.now() + maxMs;
  while ((current || pending) && Date.now() < end) await sleep(80);
}

/**
 * Play lines one after another, each after the previous has finished, with a pause
 * between them (e.g. every hero of a battle on the end screen). Returns a stop function.
 */
export function playVoiceSequence(lines: { id: string; cat: VoiceCategory }[], gapMs = 500): () => void {
  let stopped = false;
  void (async () => {
    for (let i = 0; i < lines.length && !stopped; i++) {
      await whenQuiet();
      if (stopped) return;
      const started = await playVoice(lines[i].id, lines[i].cat);
      if (started) await whenQuiet();
      if (!stopped && started && i < lines.length - 1) await sleep(gapMs);
    }
  })();
  return () => {
    if (stopped) return;
    stopped = true;
    stopVoice();
  };
}

/**
 * Play one exact clip now (Voice Studio play buttons): stops whatever is playing.
 * Resolves when it has finished (or false if it couldn't play).
 */
export async function playClip(id: string, url: string): Promise<boolean> {
  const c = audio();
  if (!c || !voiceSettings().on) return false;
  stopVoice();
  if (c.state !== "running") await resumeWithin(c, 1500);
  const my = ++token;
  pending = { id, cat: "ability", token: my };
  const buf = await loadBuffer(url);
  if (pending?.token !== my) return false;
  pending = null;
  if (!buf || c.state !== "running") return false;
  return new Promise<boolean>((resolve) => {
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(gain!);
    const done = () => {
      if (current?.src === src) {
        window.clearTimeout(current.timer);
        current = null;
        emit(null);
      }
      resolve(true);
    };
    src.onended = done;
    current = { id, cat: "ability", src, timer: window.setTimeout(() => (src.stop(), done()), MAX_MS) };
    src.start();
    emit(id);
  });
}

/**
 * Play a random clip of a character's category (default: tap). Returns false if it was
 * skipped (voices off, another voice playing, no clips, audio still locked).
 */
export async function playVoice(id: string | null | undefined, cat: VoiceCategory = "tap"): Promise<boolean> {
  if (!id || typeof window === "undefined") return false;
  const s = voiceSettings();
  if (!s.on || s.volume <= 0 || !mayStart(cat)) return false;
  const c = audio();
  if (!c) return false;

  const my = ++token;
  pending = { id, cat, token: my };
  await loadVoices();
  const clips = clipsFor(id, cat);
  if (!clips.length) {
    if (pending?.token === my) pending = null;
    return false;
  }
  // random, but not the same clip twice in a row
  let url = clips[Math.floor(Math.random() * clips.length)];
  if (clips.length > 1 && url === lastClip.get(`${id}:${cat}`)) url = clips[(clips.indexOf(url) + 1) % clips.length];
  lastClip.set(`${id}:${cat}`, url);

  const buf = await loadBuffer(url);
  if (pending?.token !== my) return false; // something else took over while loading
  pending = null;
  if (!buf || !voiceSettings().on) return false;
  if (current) {
    if (!(INTERRUPTS.includes(cat) && current.cat === "battle")) return false;
    stopVoice();
  }
  if (c.state !== "running") await resumeWithin(c);
  if (c.state !== "running") return false; // still locked (no tap yet): stay silent

  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(gain!);
  const done = () => {
    if (current?.src !== src) return;
    window.clearTimeout(current.timer);
    current = null;
    emit(null);
  };
  src.onended = done;
  current = { id, cat, src, timer: window.setTimeout(() => (src.stop(), done()), MAX_MS) };
  src.start();
  emit(id);
  return true;
}
