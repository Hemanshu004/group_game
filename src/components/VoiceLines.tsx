"use client";

/**
 * A character's voice lines with play buttons (Voice Studio + hero detail).
 * Lines come from public/assets/voices (listed by /api/voices). A line with no clip is
 * greyed out: "Not recorded yet". Taunt uses the tap clip until a taunt is recorded.
 */
import { useEffect, useRef, useState } from "react";
import { playClip, stopVoice, voiceLines, type VoiceCategory } from "@/lib/audio/voice";
import { useVoiceSettings } from "@/lib/audio/useVoice";

type Lines = Partial<Record<VoiceCategory | "other", string[]>>;
export interface VoiceLine {
  key: string;
  label: string;
  url: string | null;
  note?: string;
}

const SLOTS: { cat: VoiceCategory; label: string }[] = [
  { cat: "drop", label: "Battle cry" },
  { cat: "ability", label: "Ability shout" },
  { cat: "battle", label: "Battle chatter" },
  { cat: "tap", label: "Tap" },
  { cat: "win", label: "Victory" },
  { cat: "defeat", label: "Defeat" },
  { cat: "taunt", label: "Taunt" },
];

/** The list of lines (one row per clip; battle chatter can have several). */
export function lineList(lines: Lines): VoiceLine[] {
  const out: VoiceLine[] = [];
  for (const { cat, label } of SLOTS) {
    const clips = lines[cat] ?? [];
    if (cat === "taunt" && !clips.length && lines.tap?.length) {
      out.push({ key: "taunt", label, url: lines.tap[0], note: "uses Tap" });
    } else if (cat === "battle" && clips.length > 1) {
      clips.forEach((url, i) => out.push({ key: `battle${i}`, label: `${label} ${i + 1}`, url }));
    } else {
      out.push({ key: cat, label, url: clips[0] ?? null });
    }
  }
  return out;
}

/** Loads a character's lines (null while loading). */
export function useVoiceLines(id: string): VoiceLine[] | null {
  const [lines, setLines] = useState<{ id: string; list: VoiceLine[] } | null>(null);
  useEffect(() => {
    let live = true;
    void voiceLines(id).then((l) => live && setLines({ id, list: lineList(l) }));
    return () => {
      live = false;
    };
  }, [id]);
  return lines?.id === id ? lines.list : null;
}

/** Plays lines one by one (Play all). */
function usePlayer(id: string) {
  const [playing, setPlaying] = useState<string | null>(null);
  const run = useRef(0);
  useEffect(() => () => void (run.current++, stopVoice()), []);
  const play = async (list: VoiceLine[]) => {
    const my = ++run.current;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (run.current !== my) return;
      if (!l.url) continue;
      setPlaying(l.key);
      await playClip(id, l.url);
      if (run.current !== my) return;
      if (i < list.length - 1) await new Promise((r) => window.setTimeout(r, 400));
    }
    if (run.current === my) setPlaying(null);
  };
  const stop = () => {
    run.current++;
    stopVoice();
    setPlaying(null);
  };
  return { playing, play, stop };
}

export function VoiceLineButtons({ id, playAll = false, className = "" }: { id: string; playAll?: boolean; className?: string }) {
  const lines = useVoiceLines(id);
  const { playing, play, stop } = usePlayer(id);
  const { on } = useVoiceSettings();
  if (!lines) return <p className={`text-xs font-bold text-slate-400 ${className}`}>Loading voice lines…</p>;
  const recorded = lines.filter((l) => l.url);
  return (
    <div className={className}>
      {playAll && (
        <div className="mb-2 flex items-center gap-2">
          <button
            disabled={!recorded.length || !on}
            onClick={() => (playing ? stop() : void play(recorded))}
            className={`font-display rounded-xl px-3 py-1 text-sm text-white shadow-[0_3px_0_rgba(0,0,0,0.25)] active:translate-y-[2px] disabled:opacity-40 ${
              playing ? "bg-red-500" : "bg-green-500"
            }`}
          >
            {playing ? "⏹ Stop" : "▶ Play all"}
          </button>
          <span className="text-xs font-bold text-slate-400">
            {recorded.length} of {lines.length} recorded{!on && " · voices are off"}
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {lines.map((l) => {
          const isOn = playing === l.key;
          return l.url ? (
            <button
              key={l.key}
              disabled={!on}
              onClick={() => (isOn ? stop() : void play([l]))}
              className={`rounded-xl px-2.5 py-1 text-sm font-bold transition active:scale-95 disabled:opacity-50 ${
                isOn ? "bg-yellow-300 text-slate-900 shadow-[0_0_10px_2px_rgba(250,204,21,0.7)]" : "bg-sky-100 text-sky-900"
              }`}
            >
              {isOn ? "🔊" : "▶"} {l.label}
              {l.note && <span className="ml-1 text-[10px] font-bold text-slate-500">({l.note})</span>}
            </button>
          ) : (
            <span key={l.key} title="Not recorded yet" className="rounded-xl bg-slate-100 px-2.5 py-1 text-sm font-bold text-slate-300">
              {l.label} <span className="text-[10px]">· Not recorded yet</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
