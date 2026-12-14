"use client";

import { useRouter } from "next/navigation";
import { useGame } from "@/components/GameContext";
import { CharacterArt } from "@/components/CharacterArt";
import dynamic from "next/dynamic";
import { VoiceSettingsPanel } from "@/components/VoiceSettingsPanel";
import { RaidAlertsPanel } from "@/components/RaidAlertsPanel";
import { Button, Panel, Title } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ROLE_LABEL } from "@/lib/game/characters";
import { skinArt } from "@/lib/game/progression";

// admin only: not downloaded by anyone else
const DevTools = dynamic(() => import("@/components/DevTools").then((m) => m.DevTools), {
  loading: () => <p className="text-center font-bold text-slate-400">Loading Dev tools…</p>,
});

export default function SettingsPage() {
  const { me, myCharacter, isAdmin, skinOf } = useGame();
  const router = useRouter();

  async function signOut() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="h-full overflow-y-auto bg-sky-100 px-3 pb-10 pt-28">
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        {isAdmin && me && !me.character_id && (
          <p className="rounded-2xl bg-amber-100 p-3 font-bold text-amber-900">
            Your own account isn&apos;t linked to a character yet. Link it in the allowlist below, then open the
            World tab.
          </p>
        )}

        <Panel>
          <Title>My character</Title>
          {me && myCharacter && (
            <div className="mt-2 flex flex-wrap items-center gap-5">
              <CharacterArt src={skinArt(myCharacter, skinOf(me?.id, myCharacter.id))} name={myCharacter.name} voiceId={myCharacter.id} width={110} skin={skinOf(me?.id, myCharacter.id)} />
              <div className="flex-1">
                <p className="font-display text-2xl" style={{ color: myCharacter.color }}>{myCharacter.name}</p>
                <p className="font-bold text-slate-600">
                  {ROLE_LABEL[myCharacter.role]}: <span className="font-normal">{myCharacter.ability_name}</span>
                </p>
                <p className="mt-1 text-xs text-slate-400">Signed in as {me.display_name}. Only the admin can change which character you are.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="ghost" onClick={() => router.push("/characters")}>🦸 All heroes</Button>
                  <Button variant="ghost" onClick={() => router.push("/voices")}>🎙️ Voice Studio</Button>
                  <Button variant="ghost" onClick={signOut}>Sign out</Button>
                </div>
              </div>
            </div>
          )}
          {me && !myCharacter && (
            <div className="mt-2">
              <Button variant="ghost" onClick={signOut}>Sign out</Button>
            </div>
          )}
        </Panel>

        <VoiceSettingsPanel testId={myCharacter?.id} studioLink />

        {me?.character_id && <RaidAlertsPanel />}

        {isAdmin && <DevTools />}
      </div>
    </div>
  );
}
