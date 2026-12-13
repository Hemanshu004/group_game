"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errMsg, fmtGold } from "@/lib/game/format";
import type { Player } from "@/lib/game/types";
import { useGame } from "./GameContext";
import { Button, Panel, Pill, Title } from "./ui";

interface AllowRow {
  email: string;
  display_name: string | null;
  is_admin: boolean;
  character_id: string | null;
  birthday: string | null;
}

interface ConfigRow {
  key: string;
  value: unknown;
  note: string;
}

/** Admin-only dev tools (golden rule 5). The server re-checks admin on every call. */
export function DevTools() {
  const { refreshMe, refreshSkins, refreshColors, characters, themeOf } = useGame();
  const [champion, setChampion] = useState<string | null>(null);
  const [config, setConfig] = useState<ConfigRow[]>([]);
  const [economy, setEconomy] = useState<ConfigRow[]>([]);
  const [colors, setColors] = useState<Record<string, { roof: string; flag: string }>>({});
  const [owned, setOwned] = useState<Record<string, string[]>>({});
  const chars = Object.values(characters).sort((a, b) => a.sort - b.sort);
  const [players, setPlayers] = useState<Player[]>([]);
  const [allow, setAllow] = useState<AllowRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const [p, a, h, g, c, e, l] = await Promise.all([
      sb.from("players").select("*").order("map_spot"),
      sb.from("allowed_emails").select("email, display_name, is_admin, character_id, birthday").order("created_at"),
      sb.from("player_heroes").select("player_id, character_id"),
      sb.from("game_settings").select("champion_player_id, champion_until").maybeSingle(),
      sb.from("hero_progression_config").select("key, value, note").order("key"),
      sb.from("economy_config").select("key, value, note").order("key"),
      sb.from("village_colors").select("character_id, roof, flag"),
    ]);
    const until = g.data?.champion_until ? Date.parse(g.data.champion_until) : 0;
    setChampion(g.data?.champion_player_id && until > Date.now() ? g.data.champion_player_id : null);
    setConfig((c.data ?? []) as ConfigRow[]);
    setEconomy((e.data ?? []) as ConfigRow[]);
    setColors(
      Object.fromEntries(
        ((l.data ?? []) as { character_id: string; roof: string; flag: string }[]).map((r) => [r.character_id, { roof: r.roof, flag: r.flag }]),
      ),
    );
    setPlayers((p.data ?? []) as Player[]);
    setAllow((a.data ?? []) as AllowRow[]);
    const map: Record<string, string[]> = {};
    for (const r of (h.data ?? []) as { player_id: string; character_id: string }[]) {
      (map[r.player_id] ??= []).push(r.character_id);
    }
    setOwned(map);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function run(label: string, fn: string, args?: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabaseBrowser().rpc(fn, args);
    setBusy(false);
    if (error) setMsg(`❌ ${label}: ${errMsg(error)}`);
    else
      setMsg(
        `✅ ${label}${typeof data === "number" ? ` (${data})` : ""}${
          data && typeof data === "object" && "text" in data ? `: ${(data as { text: string }).text}` : ""
        }`,
      );
    await Promise.all([load(), refreshMe(), refreshSkins(), refreshColors()]);
  }

  const bots = players.filter((p) => p.is_bot);

  return (
    <Panel className="border-4 border-amber-300">
      <div className="flex items-center justify-between">
        <Title>🛠️ Dev tools</Title>
        <Pill className="bg-amber-100 text-amber-800">Admin only</Pill>
      </div>
      {msg && <p className="mt-2 rounded-xl bg-slate-50 p-2 text-sm font-semibold">{msg}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => run("Finished all timers", "admin_finish_all_timers")}>
          ⏩ Finish all timers
        </Button>
        <Button variant="ghost" disabled={busy || players.length >= 6} onClick={() => run("Added a test bot", "admin_add_test_bot")}>
          🤖 Add test bot
        </Button>
        <Button
          variant="danger"
          disabled={busy || bots.length === 0}
          onClick={() => run("Deleted all test bots", "admin_delete_all_test_bots", undefined, `Delete all ${bots.length} test bots and their villages?`)}
        >
          🗑️ Delete all test bots
        </Button>
        <Button
          variant="danger"
          disabled={busy}
          onClick={() =>
            run(
              "Reset my progress",
              "admin_reset_my_progress",
              undefined,
              "Reset YOUR village, heroes, gear, troops and gold to starting values? (Trophies and other players are not touched.)",
            )
          }
        >
          ♻️ Reset my progress
        </Button>
        <Button variant="ghost" disabled title="Comes with battles in Phase 3">Reset attacks</Button>
        <Button variant="ghost" disabled title="Comes with leaderboards in Phase 5">Force weekly reset</Button>
      </div>

      <h3 className="font-display mt-6 text-xl">Players ({players.length}/6 spots)</h3>
      <div className="mt-2 flex flex-col gap-2">
        {players.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-slate-50 p-2.5 text-sm">
            <span className="font-display min-w-24 text-base">{p.display_name}</span>
            {p.is_bot && <Pill className="bg-red-100 text-red-700">bot</Pill>}
            <Pill>TH {p.town_hall_level}</Pill>
            <Pill>🪙 {fmtGold(p.gold)}</Pill>
            <Pill>{p.character_id ? (characters[p.character_id]?.name ?? p.character_id) : "no character"}</Pill>
            <Pill>🦸 {owned[p.id]?.length ?? 0}/6</Pill>
            {p.is_bot && (
              <select
                className="rounded-lg border border-slate-200 bg-white px-2 py-1"
                value=""
                disabled={busy}
                onChange={(e) =>
                  e.target.value &&
                  run(`${p.display_name} unlocked ${characters[e.target.value]?.name}`, "admin_bot_unlock", {
                    p_bot: p.id,
                    p_character: e.target.value,
                  })
                }
              >
                <option value="">Bot unlocks…</option>
                {chars
                  .filter((c) => !(owned[p.id] ?? []).includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
            )}
            <span className="flex-1" />
            <button
              disabled={busy}
              title="+50 shards for every hero this player owns"
              onClick={() => run(`Gave 50 shards to each of ${p.display_name}'s heroes`, "admin_give_shards", { p_player: p.id, p_amount: 50 })}
              className="rounded-lg bg-yellow-50 px-2 py-1 font-bold text-yellow-800 hover:bg-yellow-100 disabled:opacity-50"
            >
              +50 ⭐
            </button>
            <button
              disabled={busy}
              title="Give one unopened gear chest"
              onClick={() => run(`Gave a gear chest to ${p.display_name}`, "admin_give_chest", { p_player: p.id })}
              className="rounded-lg bg-sky-100 px-2 py-1 font-bold text-sky-800 hover:bg-sky-200 disabled:opacity-50"
            >
              +📦
            </button>
            <button
              disabled={busy}
              title={champion === p.id ? "Remove champion" : "Make weekly champion for 7 days (test; the real weekly job comes in Phase 5)"}
              onClick={() =>
                run(champion === p.id ? "Cleared the champion" : `${p.display_name} is champion for 7 days`, "admin_set_champion", {
                  p_player: champion === p.id ? null : p.id,
                })
              }
              className={`rounded-lg px-2 py-1 font-bold disabled:opacity-50 ${champion === p.id ? "bg-yellow-400 text-yellow-950" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
            >
              👑
            </button>
            {[1000, 10000, 100000].map((n) => (
              <button
                key={n}
                disabled={busy}
                onClick={() => run(`Gave ${fmtGold(n)} gold to ${p.display_name}`, "admin_give_gold", { p_player: p.id, p_amount: n })}
                className="rounded-lg bg-yellow-100 px-2 py-1 font-bold text-yellow-900 hover:bg-yellow-200 disabled:opacity-50"
              >
                +{n >= 1000 ? `${n / 1000}k` : n}
              </button>
            ))}
            {p.is_bot && (
              <button
                disabled={busy}
                onClick={() => run(`Deleted ${p.display_name}`, "admin_delete_test_bot", { p_player: p.id }, `Delete ${p.display_name}?`)}
                className="rounded-lg bg-red-100 px-2 py-1 font-bold text-red-700 hover:bg-red-200 disabled:opacity-50"
              >
                Delete
              </button>
            )}
          </div>
        ))}
      </div>

      <h3 className="font-display mt-6 text-xl">Village colours</h3>
      <p className="text-sm text-slate-500">Roof (roofs, banners, tents, wall trim) and flag colour of each character&apos;s village, also on the World map.</p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {chars.map((c) => {
          const cur = colors[c.id] ?? themeOf(c.id);
          return (
            <div key={c.id} className="flex items-center gap-2 rounded-2xl bg-slate-50 p-2 text-sm">
              <span className="font-display min-w-24 text-base">{c.name}</span>
              {(["roof", "flag"] as const).map((k) => (
                <label key={k} className="flex items-center gap-1 font-semibold text-slate-600">
                  {k}
                  <input
                    type="color"
                    className="h-8 w-10 cursor-pointer rounded border border-slate-200 bg-white"
                    value={cur[k]}
                    disabled={busy}
                    onChange={(e) => setColors((m) => ({ ...m, [c.id]: { ...cur, [k]: e.target.value } }))}
                  />
                </label>
              ))}
              <Button
                variant="ghost"
                className="ml-auto px-3 py-1 text-sm"
                disabled={busy}
                onClick={() =>
                  run(`${c.name}'s village colours saved`, "admin_set_village_color", {
                    p_character: c.id,
                    p_roof: cur.roof,
                    p_flag: cur.flag,
                  })
                }
              >
                Save
              </Button>
            </div>
          );
        })}
      </div>

      <h3 className="font-display mt-6 text-xl">Allowlist ({allow.length}/6)</h3>
      <p className="text-xs text-slate-500">
        Link each email to exactly one character. Linking is identity only (name, face, who earns the 20%): it never
        gives a hero. Everyone starts with Hemanshu and unlocks the rest with gold. Each friend also needs to be a test
        user on the Google sign-in screen (Google Cloud console).
      </p>
      <div className="mt-2 flex flex-col gap-1.5">
        {allow.map((a) => (
          <div key={a.email} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
            <span className="font-bold">{a.display_name ?? "—"}</span>
            <span className="truncate text-slate-500">{a.email}</span>
            {a.is_admin && <Pill className="bg-amber-100 text-amber-800">admin</Pill>}
            <span className="flex-1" />
            <label className="flex items-center gap-1 text-xs font-bold text-slate-500" title="Birthday (year ignored): their hero wears the Birthday skin that day">
              🎂
              <input
                type="date"
                className="rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-sm"
                defaultValue={a.birthday ?? ""}
                disabled={busy}
                onBlur={(e) =>
                  e.target.value !== (a.birthday ?? "") &&
                  run(`Birthday saved for ${a.email}`, "admin_set_birthday", { p_email: a.email, p_birthday: e.target.value || null })
                }
              />
            </label>
            <select
              className="rounded-lg border border-slate-200 bg-white px-2 py-1"
              value={a.character_id ?? ""}
              disabled={busy}
              onChange={(e) =>
                run(
                  e.target.value ? `Linked ${a.email} to ${characters[e.target.value]?.name}` : `Unlinked ${a.email}`,
                  "admin_link_character",
                  { p_email: a.email, p_character: e.target.value || null },
                )
              }
            >
              <option value="">Not linked</option>
              {chars.map((c) => (
                <option key={c.id} value={c.id} disabled={allow.some((o) => o.character_id === c.id && o.email !== a.email)}>
                  {c.name}
                </option>
              ))}
            </select>
            {!a.is_admin && (
              <button
                disabled={busy}
                onClick={() =>
                  run(`Removed ${a.email}`, "admin_remove_email", { p_email: a.email },
                    `Remove ${a.email}? Their account, village and gold are deleted.`)
                }
                className="rounded-lg bg-red-100 px-2 py-1 font-bold text-red-700 hover:bg-red-200 disabled:opacity-50"
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          await run(`Added ${email}`, "admin_add_email", { p_email: email, p_display_name: name });
          setEmail("");
          setName("");
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2"
          placeholder="friend@gmail.com"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          className="w-36 rounded-xl border border-slate-200 px-3 py-2"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={busy || allow.length >= 6}>Add</Button>
      </form>
      {allow.length >= 6 && <p className="mt-2 text-xs font-bold text-slate-500">The allowlist is full (6 players max).</p>}

      <h3 className="font-display mt-6 text-xl">Economy config</h3>
      <p className="text-xs text-slate-500">
        Starting gold, daily login bonus, builders (base + extra at a Town Hall level) and raid loot (economy_config).
        Building and hero costs live in building_defs / hero_level_defs.
      </p>
      <div className="mt-2 flex flex-col gap-1.5">
        {economy.map((row) => (
          <ConfigEditor
            key={row.key}
            row={row}
            busy={busy}
            onSave={(value) => run(`Saved economy "${row.key}"`, "admin_set_economy", { p_key: row.key, p_value: value })}
          />
        ))}
      </div>

      <h3 className="font-display mt-6 text-xl">Hero progression config</h3>
      <p className="text-xs text-slate-500">
        Every progression number lives in one table (hero_progression_config). Edit the JSON and save; the server
        checks it is a JSON object. Takes effect immediately for everyone.
      </p>
      <div className="mt-2 flex flex-col gap-1.5">
        {config.map((row) => (
          <ConfigEditor
            key={row.key}
            row={row}
            busy={busy}
            onSave={(value) => run(`Saved config "${row.key}"`, "admin_set_config", { p_key: row.key, p_value: value })}
          />
        ))}
      </div>

      <AdminLog refreshKey={msg} />
      <LaunchReset busy={busy} onRun={() => run("LAUNCH RESET done", "admin_launch_reset", { p_confirm: "RESET" })} />
    </Panel>
  );
}

interface LogRow {
  id: number;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

const LOG_LABEL: Record<string, string> = {
  give_gold: "💰 Gave gold",
  finish_all_timers: "⏩ Finished all timers",
  launch_reset: "🚀 LAUNCH RESET",
};

/** Admin actions (give gold, finish timers, launch reset), newest first. */
function AdminLog({ refreshKey }: { refreshKey: string | null }) {
  const [rows, setRows] = useState<LogRow[]>([]);
  useEffect(() => {
    void supabaseBrowser()
      .from("admin_log")
      .select("id, action, details, created_at")
      .order("id", { ascending: false })
      .limit(20)
      .then(({ data }) => setRows((data ?? []) as LogRow[]));
  }, [refreshKey]);
  return (
    <details className="mt-5 rounded-xl bg-slate-50 px-3 py-2 text-sm">
      <summary className="cursor-pointer font-bold">📒 Admin log <span className="font-normal text-slate-500">· last 20 admin actions</span></summary>
      <ul className="mt-2 space-y-1">
        {rows.length === 0 && <li className="text-slate-400">Nothing logged yet.</li>}
        {rows.map((r) => (
          <li key={r.id} className="rounded-lg bg-white px-2 py-1">
            <span className="font-bold">{LOG_LABEL[r.action] ?? r.action}</span>{" "}
            <span className="text-slate-500">
              {r.action === "give_gold"
                ? `${fmtGold(Number(r.details.amount ?? 0))} to ${String(r.details.name ?? "?")}`
                : r.action === "finish_all_timers"
                  ? `${String(r.details.players ?? 0)} players`
                  : r.action === "launch_reset"
                    ? `${String(r.details.players_reset ?? 0)} players reset, ${String(r.details.bots_deleted ?? 0)} bots deleted`
                    : JSON.stringify(r.details)}
            </span>{" "}
            <span className="text-xs text-slate-400">{new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** One-time "start fresh for launch" with a typed confirmation. */
function LaunchReset({ busy, onRun }: { busy: boolean; onRun: () => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  return (
    <div className="mt-5 rounded-2xl border-2 border-red-300 bg-red-50 p-3">
      <p className="font-display text-xl text-red-700">🚀 Launch reset</p>
      <p className="text-sm text-red-800">
        Deletes all test bots, every battle, feed line and gold history, and puts <b>every player (you too)</b> back to
        the start: starting gold, Town Hall 1, all buildings Lv 1, empty army, only Hemanshu Lv 1, 0 trophies, no
        stars / shards / gear. Keeps the allowlist, character links, birthdays, village colours, config and voice files.
        <b> This cannot be undone.</b>
      </p>
      {!open ? (
        <Button variant="danger" className="mt-2" disabled={busy} onClick={() => setOpen(true)}>
          🚀 LAUNCH RESET…
        </Button>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder='Type "RESET"'
            className="w-36 rounded-lg border-2 border-red-300 bg-white px-2 py-1 font-mono font-bold"
          />
          <Button
            variant="danger"
            disabled={busy || typed !== "RESET"}
            onClick={() => {
              onRun();
              setOpen(false);
              setTyped("");
            }}
          >
            Reset everything
          </Button>
          <Button variant="ghost" onClick={() => { setOpen(false); setTyped(""); }}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

function ConfigEditor({ row, busy, onSave }: { row: ConfigRow; busy: boolean; onSave: (v: unknown) => void }) {
  const [text, setText] = useState(() => JSON.stringify(row.value, null, 2));
  const [err, setErr] = useState<string | null>(null);
  return (
    <details className="rounded-xl bg-slate-50 px-3 py-2 text-sm">
      <summary className="cursor-pointer font-bold">
        {row.key} <span className="font-normal text-slate-500">· {row.note}</span>
      </summary>
      <textarea
        className="mt-2 h-56 w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-xs"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setErr(null);
        }}
      />
      {err && <p className="text-xs font-bold text-red-600">{err}</p>}
      <div className="mt-1 flex gap-2">
        <Button
          className="px-3 py-1 text-sm"
          disabled={busy}
          onClick={() => {
            try {
              onSave(JSON.parse(text));
            } catch (e) {
              setErr(`Not valid JSON: ${(e as Error).message}`);
            }
          }}
        >
          Save
        </Button>
        <Button variant="ghost" className="px-3 py-1 text-sm" disabled={busy} onClick={() => setText(JSON.stringify(row.value, null, 2))}>
          Reset
        </Button>
      </div>
    </details>
  );
}
