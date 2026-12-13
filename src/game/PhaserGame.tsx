"use client";

import { useEffect, useRef } from "react";
import type Phaser from "phaser";

type SceneClass = new (...args: never[]) => Phaser.Scene;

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
      const [PhaserLib, SceneCls] = await Promise.all([
        import("phaser"),
        loadScene(),
        document.fonts?.ready,
      ]);
      if (cancelled || !host.current) return;
      game = new PhaserLib.Game({
        type: PhaserLib.AUTO,
        parent: host.current,
        backgroundColor: background,
        banner: false,
        scale: { mode: PhaserLib.Scale.RESIZE, width: "100%", height: "100%" },
        input: { activePointers: 3 },
        loader: { crossOrigin: "anonymous" },
        render: { antialias: true, roundPixels: false },
        callbacks: { preBoot: (g) => g.registry.set("bridge", bridge) },
        scene: [SceneCls],
      });
    })();

    return () => {
      cancelled = true;
      game?.destroy(true);
    };
    // The game is created once per mount; data flows through the bridge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className={className ?? "absolute inset-0 touch-none"} />;
}
