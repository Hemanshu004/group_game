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

/**
 * Load one image into the scene's textures. Resolves true when it is there, false when it
 * failed (bad signal, phone just woke up). Only THIS file's success / error counts: an error
 * on another file must not end this load early.
 */
function loadImage(scene: Phaser.Scene, key: string, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (scene.textures.exists(key)) return resolve(true);
    const load = scene.load;
    const done = (ok: boolean) => {
      load.off(`filecomplete-image-${key}`, onOk);
      load.off("loaderror", onErr);
      resolve(ok || scene.textures.exists(key));
    };
    const onOk = () => done(true);
    const onErr = (file: Phaser.Loader.File) => file.key === key && done(false);
    load.once(`filecomplete-image-${key}`, onOk);
    load.on("loaderror", onErr);
    load.image(key, url);
    load.start();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An image with a few retries (1 s, 3 s): one failed download no longer hides a hero until a refresh. */
async function loadImageRetry(scene: Phaser.Scene, key: string, url: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(attempt === 1 ? 1000 : 3000);
    if (!scene.sys?.game) return; // scene gone
    if (await loadImage(scene, key, attempt ? `${url}${url.includes("?") ? "&" : "?"}r=${attempt}` : url)) return;
  }
}

/** Make sure every art texture exists (creates missing ones once). */
export async function ensureArt(scene: Phaser.Scene, refs: ArtRef[], onProgress?: (fraction: number) => void): Promise<void> {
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
          : loadImageRetry(scene, key, entry.url);
      // a failed job is forgotten, so the next call tries again
      job = job.then(() => {
        if (!tm.exists(key)) map!.delete(key);
      });
      map.set(key, job);
    }
    jobs.push(job);
  }
  if (onProgress) {
    let done = 0;
    onProgress(jobs.length ? 0 : 1);
    jobs.forEach((j) => void j.then(() => onProgress(++done / jobs.length)));
  }
  await Promise.all(jobs);
}

/** Loading screen: how far the first art is (0…1), and "ready" once the scene can be seen. */
export const artProgress = (scene: Phaser.Scene) => (f: number) => scene.game.events.emit("gc-progress", f);
export const sceneReady = (scene: Phaser.Scene) => scene.game.events.emit("gc-ready");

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
