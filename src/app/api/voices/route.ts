import { readdir } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";

/**
 * Lists the voice clips in public/assets/voices by character and category:
 *   { "hemanshu": { "tap": ["/assets/voices/hemanshu_tap.mp3"], "battle": [".._battle_1.mp3", ".._battle_2.mp3"], … } }
 *
 * File names: <character>_<category>.mp3 with category tap · drop · ability · win · defeat ·
 * battle_N (any number). Other names of a character (e.g. hemanshu.mp3) go to "other" and are
 * only used as a fallback. When the same clip exists in several formats the .mp3 wins
 * (`npm run voices` makes MP3s from .opus / .ogg / .m4a / … files).
 *
 * Built once when the app is built (cached as long as possible), and read fresh on every request in dev.
 */
const IDS = ["hemanshu", "shailendra", "aarya", "subhash", "nirmal", "kanishka"];
const CATEGORIES = ["tap", "drop", "ability", "win", "defeat", "battle", "taunt"];
const EXT = /\.(mp3|m4a|ogg|oga|opus|webm|wav|aac)$/i;

type Manifest = Record<string, Record<string, string[]>>;

async function scan(): Promise<Manifest> {
  const dir = path.join(process.cwd(), "public", "assets", "voices");
  let files: string[] = [];
  try {
    files = (await readdir(dir)).filter((f) => EXT.test(f)).sort();
  } catch (e) {
    // At build / in dev: no folder = no voices. On a live server the files may not be readable
    // (they are served from the CDN): throw, so the cached build-time list stays in use.
    if (process.env.NODE_ENV === "development" || process.env.NEXT_PHASE === "phase-production-build") return {};
    throw e;
  }
  // one file per clip name, preferring .mp3
  const byBase = new Map<string, string>();
  for (const f of files) {
    const base = f.replace(EXT, "").toLowerCase();
    const had = byBase.get(base);
    if (!had || (/\.mp3$/i.test(f) && !/\.mp3$/i.test(had))) byBase.set(base, f);
  }
  const out: Manifest = {};
  for (const [base, f] of byBase) {
    const m = base.match(/^([a-z]+)(?:[_\- ]+(.*))?$/);
    if (!m || !IDS.includes(m[1])) continue;
    const rest = (m[2] ?? "").replace(/[_\- ]*\d+$/, ""); // battle_2 → battle
    const cat = CATEGORIES.includes(rest) ? rest : "other";
    ((out[m[1]] ??= {})[cat] ??= []).push(`/assets/voices/${encodeURIComponent(f)}`);
  }
  return out;
}

async function cachedScan(): Promise<Manifest> {
  "use cache";
  cacheLife("max");
  return scan();
}

export async function GET() {
  return Response.json(process.env.NODE_ENV === "development" ? await scan() : await cachedScan());
}
