"use client";

import Link from "next/link";
import { Panel, Title } from "@/components/ui";
import { useVoiceSettings } from "@/lib/audio/useVoice";
import { playVoice, setVoiceSettings } from "@/lib/audio/voice";

/** Settings → Voices: on/off and volume (saved per player on this device). */
export function VoiceSettingsPanel({ testId, studioLink = false, className }: { testId?: string | null; studioLink?: boolean; className?: string }) {
  const s = useVoiceSettings();
  return (
    <Panel className={className}>
      <div className="flex items-center justify-between gap-2">
        <Title>Voices</Title>
        {studioLink && (
          <Link href="/voices" className="font-display rounded-xl bg-sky-500 px-3 py-1 text-sm text-white shadow-[0_3px_0_#0369a1] active:translate-y-[2px]">
            🎙️ Voice Studio
          </Link>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <label className="flex cursor-pointer items-center gap-2 font-bold text-slate-700">
          <input
            type="checkbox"
            className="h-5 w-5 accent-green-500"
            checked={s.on}
            onChange={(e) => setVoiceSettings({ on: e.target.checked })}
          />
          Character voices
        </label>
        <label className="flex flex-1 items-center gap-2 font-bold text-slate-700">
          🔈
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(s.volume * 100)}
            disabled={!s.on}
            onChange={(e) => setVoiceSettings({ volume: Number(e.target.value) / 100 })}
            onPointerUp={() => testId && void playVoice(testId)}
            className="min-w-32 flex-1 accent-green-500"
            aria-label="Voice volume"
          />
          🔊 <span className="w-10 text-right tabular-nums">{Math.round(s.volume * 100)}%</span>
        </label>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Characters talk when you tap them, when they join a battle, every 15 seconds while they fight, on their ability, when they fall, and on the result screen. Saved for you on this device.
      </p>
    </Panel>
  );
}
