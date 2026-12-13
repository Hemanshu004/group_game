"use client";

import { useEffect, useState } from "react";
import { onSpeaking, onVoiceSettings, speakingNow, voiceSettings, type VoiceSettings } from "./voice";

/** The character currently speaking (null = nobody). */
export function useSpeaking() {
  const [id, setId] = useState<string | null>(() => speakingNow());
  useEffect(() => onSpeaking(setId), []);
  return id;
}

export function useVoiceSettings(): VoiceSettings {
  const [s, setS] = useState<VoiceSettings>({ on: true, volume: 0.8 });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setS(voiceSettings());
    return onVoiceSettings(setS);
  }, []);
  return s;
}
