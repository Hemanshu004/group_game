import type Phaser from "phaser";
import type { ArtRef } from "./art/manifest";

/** SVG art is rasterised at this scale and drawn at 1/RES for crisp edges. */
export const ART_RES = 2;

const pending = new WeakMap<Phaser.Textures.TextureManager, Map<string, Promise<void>>>();

function rasterise(svg: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = Math.ceil(img.width * ART_RES);
      c.height = Math.ceil(img.height * ART_RES);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      resolve(c);
    };
    img.onerror = () => reject(new Error("Could not draw SVG art"));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
}

function loadImage(scene: Phaser.Scene, key: string, url: string): Promise<void> {
  return new Promise((resolve) => {
    scene.load.image(key, url);
    scene.load.once(`filecomplete-image-${key}`, () => resolve());
    scene.load.once("loaderror", () => resolve());
    scene.load.start();
  });
}

/** Make sure every art texture exists (creates missing ones once). */
export async function ensureArt(scene: Phaser.Scene, refs: ArtRef[]): Promise<void> {
  const tm = scene.textures;
  let map = pending.get(tm);
  if (!map) pending.set(tm, (map = new Map()));
  const jobs: Promise<void>[] = [];
  for (const { key, entry } of refs) {
    if (tm.exists(key)) continue;
    let job = map.get(key);
    if (!job) {
      job =
        entry.kind === "svg"
          ? rasterise(entry.svg()).then((canvas) => {
              if (!tm.exists(key)) tm.addCanvas(key, canvas);
            })
          : loadImage(scene, key, entry.url);
      map.set(key, job);
    }
    jobs.push(job);
  }
  await Promise.all(jobs);
}

/** Display scale for a sprite made from an art ref. */
export function artScale(ref: ArtRef): number {
  return ref.entry.kind === "svg" ? 1 / ART_RES : (ref.entry.scale ?? 1);
}

/** Load (or reload) a remote image such as a player's face. */
export function loadRemoteImage(scene: Phaser.Scene, key: string, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (scene.textures.exists(key)) {
      resolve(true);
      return;
    }
    const onDone = (k: string) => {
      if (k !== key) return;
      cleanup();
      resolve(true);
    };
    const onErr = (file: Phaser.Loader.File) => {
      if (file.key !== key) return;
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      scene.load.off("filecomplete", onDone);
      scene.load.off("loaderror", onErr);
    };
    scene.load.on("filecomplete", onDone);
    scene.load.on("loaderror", onErr);
    scene.load.image(key, url);
    scene.load.start();
  });
}
