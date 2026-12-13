/**
 * Gang Clash — Edge Function `verify-battle`.
 *
 * The browser plays a battle and sends { battle_id, inputs, engine }. This function
 * re-runs the battle with the SAME shared engine (copied from /shared/battle by
 * `npm run edge:sync`) from the snapshot start_battle froze, and settles it with
 * the VERIFIED result only (settle_verified_battle, service role). Then it sends the
 * defender a raid notification (web push, max 3 a day) if they turned alerts on.
 *
 * Secrets (Supabase sets the first two automatically):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT   (optional: no push without them)
 */
import { BATTLE_TICKS, simulate, snapshotSetup, type BattleInput, type Snapshot } from "../_shared/battle/index.ts";
import { ENGINE_HASH } from "../_shared/battle/version.ts";
import { sendPush, type PushSubscriptionKeys, type Vapid } from "./webpush.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** Call a Postgres function with the service role key. */
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      msg = JSON.parse(text).message ?? text;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** The signed-in player (from the user's own access token). */
async function userId(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization");
  if (!auth) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: auth } });
  if (!res.ok) return null;
  const u = await res.json();
  return typeof u?.id === "string" ? u.id : null;
}

const ID = /^[a-z_]{1,24}$/;
const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/** Only well-formed inputs reach the engine (it also ignores anything impossible). */
function cleanInputs(raw: unknown): BattleInput[] {
  if (!Array.isArray(raw)) return [];
  const out: BattleInput[] = [];
  for (const i of raw.slice(0, 4000)) {
    if (!i || typeof i !== "object" || !int(i.t, 0, BATTLE_TICKS)) continue;
    if (i.a === "end") out.push({ t: i.t, a: "end" });
    else if (i.a === "ability" && ID.test(i.id)) out.push({ t: i.t, a: "ability", id: i.id });
    else if (i.a === "deploy" && (i.kind === "troop" || i.kind === "hero") && ID.test(i.id) && int(i.x, -2000, 5000) && int(i.y, -2000, 5000)) {
      out.push({ t: i.t, a: "deploy", kind: i.kind, id: i.id, x: i.x, y: i.y });
    }
  }
  return out;
}

interface Push {
  title: string;
  body: string;
  url: string;
  subscriptions: PushSubscriptionKeys[];
}

/** Tell the defender (best effort: a failed push never fails the battle). */
async function notify(battleId: string) {
  const vapid: Vapid = {
    publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "",
    privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "",
    subject: Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com",
  };
  if (!vapid.publicKey || !vapid.privateKey) return;
  const push = await rpc<Push | null>("take_raid_push", { p_battle: battleId });
  if (!push) return;
  const message = { title: push.title, body: push.body, url: push.url, tag: `raid-${battleId}` };
  await Promise.all(
    push.subscriptions.map(async (s) => {
      try {
        const status = await sendPush(s, message, vapid);
        if (status === 404 || status === 410) await rpc("drop_push_subscription", { p_endpoint: s.endpoint });
        else if (status >= 300) console.warn("push failed", status);
      } catch (e) {
        console.warn("push error", String(e));
      }
    }),
  );
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const uid = await userId(req);
    if (!uid) return json({ error: "Sign in again." }, 401);
    const body = await req.json().catch(() => null);
    const battleId = typeof body?.battle_id === "string" ? body.battle_id : "";
    if (!/^[0-9a-f-]{36}$/i.test(battleId)) return json({ error: "Battle not found." }, 400);

    const b = await rpc<{ id: string; status: string; snapshot: Snapshot } | null>("battle_for_verify", {
      p_battle: battleId,
      p_attacker: uid,
    });
    if (!b) return json({ error: "Battle not found." }, 404);

    const inputs = cleanInputs(body?.inputs);
    // the battle as it really happened, re-run from the frozen snapshot
    const result = b.status === "active" ? simulate(snapshotSetup(b.snapshot), inputs) : null;
    const settled = await rpc<Record<string, unknown>>("settle_verified_battle", {
      p_battle: battleId,
      p_attacker: uid,
      p_inputs: inputs,
      p_result: result ?? {},
    });

    // the notification goes out after the reply (the player sees the result at once)
    const job = notify(battleId).catch((e) => console.warn("notify", String(e)));
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt?.waitUntil) rt.waitUntil(job);
    else await job;

    return json({ ...settled, verified_result: result, engine: ENGINE_HASH, engine_match: body?.engine === ENGINE_HASH });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
