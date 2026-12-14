"use client";

/**
 * 🎙️ Voice Tower: every hero's voice lines (all 6, locked ones too) with play buttons,
 * "Play all" per hero, and voices on/off + volume at the top.
 * (Recording your own lines in the app comes later; for now clips are added as files.)
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useGame } from "@/components/GameContext";
import { CharacterArt } from "@/components/CharacterArt";
import { VoiceLineButtons } from "@/components/VoiceLines";
import { VoiceSettingsPanel } from "@/components/VoiceSettingsPanel";
import { HeroSkeletons } from "@/components/Loading";
import { Button, Panel } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLive } from "@/lib/live";
import { skinArt } from "@/lib/game/progression";
import { ROLE_LABEL } from "@/lib/game/characters";
import type { CharactersState } from "@/lib/game/types";

export default function VoiceTowerPage() {
  const { me, characters, skinOf } = useGame();
  const router = useRouter();
  const [owned, setOwned] = useState<Set<string> | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("get_characters");
    if (!error && data) setOwned(new Set((data as CharactersState).characters.filter((c) => c.owned).map((c) => c.id)));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(["heroes"], () => void load());

  const list = Object.values(characters).sort((a, b) => a.sort - b.sort);

  return (
    <div className="h-full overflow-y-auto bg-gradient-to-b from-indigo-200 to-sky-100 px-3 pb-10 pt-28">
      <div className="mx-auto flex max-w-5xl flex-col gap-3">
        <div className="flex items-center gap-2">
          <h1 className="font-display mr-auto text-3xl text-slate-800">🎙️ Voice Tower</h1>
          <Button variant="ghost" className="px-3 py-1.5 text-sm" onClick={() => router.push("/village?select=voice_studio")}>
            🔨 Upgrade tower
          </Button>
          <Button variant="ghost" className="px-3 py-1.5 text-sm" onClick={() => router.push("/characters")}>
            🦸 Heroes
          </Button>
        </div>

        <VoiceSettingsPanel testId={me?.character_id} className="!p-4" />

        {!list.length ? (
          <HeroSkeletons className="!grid-cols-1 md:!grid-cols-2" />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {list.map((c) => {
              const locked = owned ? !owned.has(c.id) : false;
              const skin = locked ? null : skinOf(me?.id, c.id);
              return (
                <Panel key={c.id} className="flex gap-3 !p-3">
                  <CharacterArt src={skinArt(c, skin)} name={c.name} width={84} locked={locked} skin={skin} voiceId={c.id} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-display text-xl" style={{ color: c.color }}>{c.name}</span>
                      <span className="text-xs font-bold text-slate-400">{ROLE_LABEL[c.role]}</span>
                      {locked && <span className="rounded-full bg-slate-200 px-2 text-[10px] font-extrabold text-slate-500">🔒 not unlocked</span>}
                      {c.id === me?.character_id && <span className="rounded-full bg-yellow-200 px-2 text-[10px] font-extrabold text-yellow-900">you</span>}
                    </div>
                    <VoiceLineButtons id={c.id} playAll className="mt-1.5" />
                  </div>
                </Panel>
              );
            })}
          </div>
        )}
        <p className="text-center text-xs text-slate-500">
          Voices play when you tap a hero, when they join a battle, every 15 seconds while they fight (raiders and
          defenders), on their ability, when they fall, and on the result screen and replays.
        </p>
      </div>
    </div>
  );
}
