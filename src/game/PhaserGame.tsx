"use client";

import { useEffect, useRef, useState } from "react";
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

// A game screen's code is arriving: start downloading the engine now, not only after the page
// has started up (saves seconds on a slow phone; the download is shared, never twice).
if (typeof window !== "undefined") void loadPhaser().catch(() => {});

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
  /** Loading screen: engine download (0–50 %), then the first art (50–100 %); null = ready. */
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>({ pct: 3, label: "Loading the game engine…" });

  useEffect(() => {
    let game: Phaser.Game | null = null;
    let cancelled = false;

    // the engine download gives no progress: creep towards 45 % while it comes in
    const creep = window.setInterval(
      () => setProgress((p) => (p && p.pct < 45 ? { ...p, pct: p.pct + Math.max(1, (45 - p.pct) * 0.08) } : p)),
      250,
    );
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
      window.clearInterval(creep);
      if (cancelled || !host.current) return;
      setProgress({ pct: 50, label: "Drawing the world…" });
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
        callbacks: {
          preBoot: (g) => {
            g.registry.set("bridge", bridge);
            g.events.on("gc-progress", (f: number) => setProgress((p) => (p ? { ...p, pct: 50 + Math.round(f * 48) } : p)));
            g.events.once("gc-ready", () => setProgress(null));
          },
        },
        scene: [SceneCls],
      });
    })();

    return () => {
      cancelled = true;
      window.clearInterval(creep);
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

  return (
    <>
      <div ref={host} className={className ?? "absolute inset-0 touch-none"} />
      {progress && (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 z-10 flex justify-center">
          <div className="w-56 rounded-2xl bg-slate-900/75 px-3 py-2 text-center text-xs font-extrabold text-white shadow-lg">
            {progress.label} {Math.round(progress.pct)}%
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/25">
              <div className="h-full rounded-full bg-green-400 transition-[width] duration-200" style={{ width: `${progress.pct}%` }} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
