"use client";

import { useEffect, useRef } from "react";
import type Phaser from "phaser";
import { reloadForNewVersion } from "@/lib/appVersion";

type SceneClass = new (...args: never[]) => Phaser.Scene;

let phaserPromise: Promise<typeof import("phaser")> | null = null;
/** The Phaser library (~310 KB gzipped), downloaded once and shared by every screen. */
export function loadPhaser() {
  phaserPromise ??= import("phaser").catch((e) => {
    phaserPromise = null;
    throw e;
  });
  return phaserPromise;
}

interface Props {
  /** Lazy-loads the scene module (Phaser only ever loads in the browser). */
  loadScene: () => Promise<SceneClass>;
  /** Passed to the scene through game.registry.get("bridge"). */
  bridge: unknown;
  background?: string;
  className?: string;
}

/** Mounts one Phaser game inside a React component and cleans it up. */
export default function PhaserGame({ loadScene, bridge, background = "#7cc243", className }: Props) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let game: Phaser.Game | null = null;
    let cancelled = false;

    (async () => {
      let PhaserLib: typeof import("phaser");
      let SceneCls: SceneClass;
      try {
        [PhaserLib, SceneCls] = await Promise.all([loadPhaser(), loadScene(), document.fonts?.ready]);
      } catch (e) {
        // a new version was deployed and this tab's files are gone: reload once
        reloadForNewVersion(e);
        return;
      }
      if (cancelled || !host.current) return;
      game = new PhaserLib.Game({
        type: PhaserLib.AUTO,
        parent: host.current,
        backgroundColor: background,
        banner: false,
        scale: { mode: PhaserLib.Scale.RESIZE, width: "100%", height: "100%" },
        input: { activePointers: 3 },
        loader: { crossOrigin: "anonymous" },
        // ask phones for the fast GPU; no extra anti-aliasing pass (the art is already smooth)
        render: { antialias: true, antialiasGL: false, roundPixels: false, powerPreference: "high-performance" },
        callbacks: { preBoot: (g) => g.registry.set("bridge", bridge) },
        scene: [SceneCls],
      });
    })();

    return () => {
      cancelled = true;
      if (!game) return;
      // free the GPU memory now (switching tabs many times must not pile up WebGL contexts)
      const gl = (game.renderer as { gl?: WebGLRenderingContext } | undefined)?.gl;
      game.destroy(true);
      game = null;
      // after Phaser has finished its (next-frame) destroy
      window.setTimeout(() => gl?.getExtension("WEBGL_lose_context")?.loseContext(), 500);
    };
    // The game is created once per mount; data flows through the bridge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className={className ?? "absolute inset-0 touch-none"} />;
}
