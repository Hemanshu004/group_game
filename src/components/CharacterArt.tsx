"use client";

/* eslint-disable @next/next/no-img-element */
import { skinFilter, type SkinDef } from "@/lib/game/progression";
import { playVoice } from "@/lib/audio/voice";
import { useSpeaking } from "@/lib/audio/useVoice";

/** A small speech bubble shown while this character's voice line plays. */
export function SpeechBubble({ id, size = 22, className = "" }: { id?: string | null; size?: number; className?: string }) {
  const speaking = useSpeaking();
  if (!id || speaking !== id) return null;
  return (
    <span
      className={`pointer-events-none absolute z-10 flex animate-bounce items-center justify-center rounded-full border-2 border-slate-800 bg-white shadow ${className}`}
      style={{ width: size * 1.5, height: size * 1.2, fontSize: size * 0.7 }}
      aria-label="Speaking"
    >
      🔊
    </span>
  );
}

/**
 * Full-body character art (512×640). `locked` shows a dark silhouette.
 * `skin` adds the skin's glow/colour filter and its badge (pass skinArt() as src for real skin art).
 */
export function CharacterArt({
  src,
  name,
  width = 160,
  locked = false,
  skin = null,
  className = "",
  voiceId,
  tapToTalk = true,
}: {
  src: string;
  name: string;
  width?: number;
  locked?: boolean;
  skin?: SkinDef | null;
  className?: string;
  /** Character id: tapping plays their voice, and a bubble shows while they talk. */
  voiceId?: string;
  tapToTalk?: boolean;
}) {
  const s = locked ? null : skin;
  return (
    <span
      className={`relative inline-block shrink-0 ${voiceId && tapToTalk ? "cursor-pointer" : ""} ${className}`}
      style={{ width }}
      onPointerUp={voiceId && tapToTalk ? () => void playVoice(voiceId, "tap") : undefined}
    >
      <SpeechBubble id={voiceId} size={Math.max(16, width * 0.13)} className="-top-1 right-0" />
      <img
        src={src}
        alt={locked ? `${name} (locked)` : s ? `${name} (${s.label} skin)` : name}
        width={width}
        height={(width * 640) / 512}
        draggable={false}
        className={`block select-none ${locked ? "brightness-0 opacity-70" : ""}`}
        style={{ filter: skinFilter(s) }}
      />
      {s?.emoji && (
        <span
          className="absolute right-[8%] top-[2%] select-none drop-shadow"
          style={{ fontSize: Math.max(14, width * 0.16) }}
          aria-hidden
        >
          {s.emoji}
        </span>
      )}
    </span>
  );
}

/** Round head-and-shoulders crop of the character art. */
export function CharacterPortrait({
  src,
  name,
  size = 40,
  ring = "#ffffff",
  skin = null,
  className = "",
  voiceId,
}: {
  src: string;
  name: string;
  size?: number;
  ring?: string;
  skin?: SkinDef | null;
  className?: string;
  /** Shows a speech bubble while this character talks (no tap: portraits sit inside buttons). */
  voiceId?: string;
}) {
  const glow = skin?.glow;
  return (
    <span className={`relative inline-block shrink-0 ${className}`} style={{ width: size, height: size }}>
      <SpeechBubble id={voiceId} size={Math.max(12, size * 0.32)} className="-right-3 -top-3" />
      <span
        className="absolute inset-0 overflow-hidden rounded-full bg-sky-100"
        style={{ boxShadow: `0 0 0 3px ${glow ?? ring}${glow ? `, 0 0 10px 3px ${glow}` : ""}` }}
      >
        <img
          src={src}
          alt={name}
          draggable={false}
          className="absolute max-w-none select-none"
          style={{ width: size * 1.9, left: -size * 0.45, top: -size * 0.02, filter: skin?.filter }}
        />
      </span>
      {skin?.emoji && (
        <span className="absolute -bottom-1 -right-1 select-none leading-none" style={{ fontSize: size * 0.42 }} aria-hidden>
          {skin.emoji}
        </span>
      )}
    </span>
  );
}
