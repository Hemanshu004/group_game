# Gang Clash — private base-building & raid game for 6 friends

A Clash-of-Clans-style game (isometric village, town halls, raids) made ONLY for one friend
group of 6 players. Every player is one of 6 fixed hero characters (drawn with their own face)
with their own recorded voice. Original game, original names, original art — **never copy Supercell / Clash of
Clans assets, names, logos, sounds or UI art.** "Inspired by" the genre only.

Players: Hemanshu (admin), Shailendra, Aarya, Subhash, Nirmal, Kanishka.

**All currency is fake. No real money, no purchases, no cash-out — ever.**

---

## 1. Tech stack (use exactly this)

- **App shell:** Next.js (App Router) + TypeScript + Tailwind — login, menus, leaderboard, settings
- **Game rendering:** **Phaser 3** inside a React component — isometric village, world map, battles
- **Backend:** Supabase (existing project) — Postgres, Auth (Google), Realtime, Storage, Edge Functions (Deno), pg_cron
- **Battle logic:** one shared, deterministic TypeScript module (`/shared/battle`) used by BOTH the browser (to play the battle) and a Supabase Edge Function (to re-run and verify it). Seeded RNG, fixed tick rate, no `Math.random`, no floats that drift (use integers / fixed-point).
- **Audio:** Web Audio API for sound effects and voice effects; MediaRecorder for recording voices
- **Hosting:** Vercel Hobby (free), Supabase Free, everything on free tiers
- **PWA:** installable from the browser; game screens prefer **landscape**
- **Timezone:** Asia/Kolkata (IST) for all schedules

## 2. Reuse from the old project (same Supabase project)

- Keep: Supabase project, `.env.local` keys, Google login, the `allowed_emails` table, the
  `hook_before_user_created` auth hook function, admin role, the single private group.
- Write ONE new migration that drops the old game tables (markets, bets, pets, jobs, perks,
  buildings, etc.) and creates the new schema. **Do not drop** `allowed_emails`, the auth hook
  function, or anything the hook depends on. Show me the list of tables you will drop before running.
- Never edit old migrations; always add new ones.

## 3. Golden rules

1. Build **phase by phase** (section 11). Stop after each phase with: what was built, migrations
   to run (in order), and a test checklist.
2. All gold / trophy / upgrade changes happen **server-side** (Postgres functions or Edge
   Functions) in transactions; every gold change writes a row to `transactions`.
3. Row Level Security on every table; only allowlisted members can read anything.
4. Max 6 players + admin-only test bots (`is_bot = true`, visible only to admin).
5. Admin-only **Dev tools** in Settings: give gold, finish all timers (both logged in `admin_log`, shown as 📒 Admin log), **🚀 LAUNCH RESET** (typed "RESET": deletes test bots, battles, feed and gold history; every real player back to the start; keeps allowlist, character links, birthdays, colours, config, voice files), add/delete
   test bots, force weekly reset, link characters, give shards / gear chests, set birthdays,
   make a test champion, edit `hero_progression_config` and `economy_config`, edit village colours,
   reset my own progress. Hidden from everyone else.
6. Keep assets small (WebP/compressed audio); the game must load fast on a mid-range Android phone.
7. EXACTLY 6 PLAYERS MAX. The allowlist can hold at most 6 emails (me + 5
   friends); the database must reject a 7th. No public signup, no invites,
   no extra groups, no spectators. Test bots are admin-only and must be
   deletable with one button before launch. No features beyond CLAUDE.md.

8. ACCOUNT MUST BE LINKED TO A CHARACTER. The admin links each of the 6
   allowlisted Gmails to exactly one fixed character (section 7). Until linked,
   a player sees only "Ask Hemanshu to link your account" — no map, village
   or anything else. One email ↔ one character, enforced by the database.
   Linking is **identity only** (name, face on the map and top bar, who receives the 20%):
   linking or re-linking NEVER gives anyone a hero.
   (This replaces the old selfie/photo onboarding, which is removed.)

## 4. Art & look

- Bright, colourful, **isometric** village like the genre (grass tiles, stone walls, wooden
  buildings, cannons, towers) — but all original or properly licensed.
- Use free **CC0** isometric asset packs (e.g. from kenney.nl) or itch.io packs whose licence allows
  use; list every asset + licence in `CREDITS.md`. Structure code so art can be swapped later.
- Characters: 6 fixed chibi characters with each friend's real face, provided by the group as
  `public/assets/characters/<id>.png` (512×640, transparent) and served as compressed `.webp`
  copies (`scripts/convert-art.sh`). No in-app photo upload or background removal.
- UI chrome (menus, buttons) is clean and simple: white rounded panels, one bold game font
  for titles, readable body font. Game world is colourful; menus stay simple.

## 5. World map

- One island map showing all 6 players' villages (their Town Hall level visible on the map,
  name + their character standing beside it, trophies, shield icon if shielded). Each Town Hall
  uses its owner's village colours (`village_colors`).
- The **weekly champion's** village shows a golden crown and flag.
- Tap a village → popup: Visit (read-only view of their base) · Attack · Profile.

## 6. Village (my base)

- Isometric grid with **fixed building slots** (no drag and drop). New slots open as Town Hall levels up.
- Tap a building → info panel: level, stats, upgrade cost, build time, **Upgrade** button.
- Upgrades take gold + time. **2 builders from the start** (`economy_config.builders`: base +
  optional extra at a Town Hall level).
- Economy (MEDIUM; all numbers in config tables): starting gold 1,000 and a **daily login bonus of
  200 gold** once per IST day (`economy_config`). **Every building and hero upgrade takes 1–5 minutes**,
  scaling with level (lowest level 1 min → highest 5 min; nothing longer anywhere), so **gold, not
  time, is the limit**; gold mines fill in 3 h; costs in `building_defs` / `hero_level_defs` (raised
  40% in Phase 3A to keep the medium pace). Target pace for a casual player (3–4 visits a day): an
  upgrade every visit, a hero unlocked about once a day, max Town Hall in about a week (7–10 days).
- **One layout for everyone** (same buildings in the same spots; players only upgrade buildings,
  heroes and army): 24×24 grid, 18 fixed slots (`village_slots`). A compact town: Town Hall in the
  middle with a 1-tile yard, a tight ring of 3×3 buildings round it inside the outer wall; barracks +
  army camps (east) and the Hero Hall (south, by the road) just outside the wall; trees, a pond,
  rocks and flowers only outside the walls, identical in every village. Town Hall 1 opens TH, mine,
  cannon, vault, Hero Hall, barracks, army camp, Voice Tower (built at Lv 1 for free); TH2 walls (outer ring), archer tower;
  TH3 2nd cannon; TH4 2nd army camp, bomb tower; TH5 2nd vault + inner wall ring round the Town Hall;
  TH6 2nd mine, 2nd archer tower; TH7 3rd cannon; TH8 3rd mine (`wall_rings` outlines,
  `game_settings.village_paths`).
- **Village colours** per character (roofs, banners, tents, wall trim + flags; same on the World
  map), in `village_colors`, editable in Dev tools: Hemanshu blue, Shailendra purple, Kanishka green,
  Aarya pink, Nirmal orange, Subhash red.
- **Buildings look upgraded:** Lv 1–2 wood, Lv 3–5 stone, Lv 6+ stone + gold trim, banners and a glow;
  higher levels are drawn bigger with more details. Walls: wood → stone → reinforced. Tapping shows a
  level badge. While upgrading: scaffolding, a hammering builder, dust and a timer bar; on finish a
  sparkle burst + "Level up!".
- **Village chief:** the owner's own linked character always stands next to their Town Hall with a
  "<Name>'s village" banner, in their own view and when visited. This is identity only, not
  ownership. Owned heroes stand at the Hero Hall; the owner's own character is shown once (as chief).
- **Screen layout:** top tabs World · Village · Leaderboard · Settings; top-left player card (avatar,
  name, player level = 1 + every upgrade done); top-right stacked Gold (current / storage bar),
  Trophies, Builders free; bottom-left ⚔️ Attack (opens the World map until Phase 3); bottom-right
  one big 🦸 Heroes button (red badge when a hero is affordable or a chest is waiting). **No shop.** Chunky buttons with a 3D edge;
  compact on landscape phones.
- **Group feed as toasts** (bottom-left of the World map and the Village): only new events pop up
  (last seen id per player on the device, so a reload never replays old lines; checked every 10 s);
  each slides in, stays 10 s, fades out; max 3 at a time (newest on top, older fade early); tap to
  dismiss. A small **📜 Activity** button opens the last 50 events.
- Buildings (all names original-friendly; level caps set by Town Hall):

| Building | Purpose |
|---|---|
| Town Hall (Lv 1–8) | Main level; unlocks slots, buildings and max levels |
| Gold Mine | Produces gold over time; tap to collect (storage cap) |
| Gold Vault | Stores gold; protects a % of it from raids |
| Barracks | Train troops (time + gold) |
| Army Camp | Troop capacity |
| Hero Hall (Lv 1–10) | Max hero level = Hero Hall level; Hero Hall level ≤ Town Hall + 2 |
| Voice Tower (`voice_studio`) | Tower with a loudspeaker + mic in the village colour; tap opens the Voice Tower screen; level unlocks voice slots and effects (section 8) |
| Cannon | Ground defense |
| Archer Tower | Ranged defense |
| Bomb Tower | Splash defense (unlocks later) |
| Walls | Fixed wall rings; upgrade as a group |

- Troops (original chibi designs in the same style as the heroes, tunics in the owner's village
  colour): **Brawler** (cheap melee, nearest building), **Archer** (ranged 4 tiles, low HP), **Bomber**
  (runs at walls and explodes for big wall damage, dying in the blast), **Giant** (slow, lots of HP,
  defenses only). Unlocked by Barracks level (1/2/3/4). HP, damage/s, range, speed, housing
  (1/1/2/5), gold cost in `troop_defs`.
- **Training is instant:** Barracks screen with troop cards (cost, housing); tapping a card pays and
  the troop joins the army at once (no timer, no queue). Army Camp capacity limits total housing
  ("Army 12/20"). Trained troops walk around and idle on the Army Camps. Troops used in a battle are
  gone afterwards (retrain before the next one).
- **Look & life (soft painted style, original art):** one baked soft-grass ground texture (no visible tile
  grid; colour noise, faint checker, tufts, soft paths/pond, a brighter patch + soft shading under each
  slot); buildings with gradients, thin soft outlines, curved roofs, planks/stones; waving flag cloths and
  Town Hall chimney smoke; builder huts (one per builder) whose builders walk to the building being upgraded
  (or the Hero Hall for hero upgrades) and hammer there; villagers walking the paths; trained troops round a
  flickering campfire on each army camp; owned heroes strolling by the Hero Hall (~1.3× bigger, glow ring);
  swaying trees, mine glints + coin pops when gold is ready, light motes, snow in Dec/Jan, cloud shadows.
- **Obstacles:** 18 fixed rocks / bushes / trees / dead trees / mushrooms / flowers round the village
  (`game_settings.village_obstacles`); tap to clear for a little gold (`economy_config.obstacles`,
  `clear_obstacle`), they grow back after 8 h (`player_obstacles`).
- Visit: any member can open a friend's village read-only from the world map (no army shown;
  test bots visible to the admin only).

## 7. Characters (heroes) — 6 fixed characters, one per friend

All balance numbers live in DB config tables (`character_defs`, `character_unlock_tiers`,
`hero_level_defs`, Hero Hall rows in `building_defs`) so the admin can tweak them; every rule is
enforced server-side.

| Character | Role | HP | Damage/s | Range | Speed | Targets first |
|---|---|---|---|---|---|---|
| Hemanshu | Warrior | 2200 | 90 | melee | medium | nearest building |
| Shailendra | Tank | 3000 | 45 | melee | slow | defenses |
| Aarya | Archer | 1600 | 70 | 5 tiles | medium | nearest building |
| Subhash | Rogue | 1800 | 75 | melee | fast | gold mines / vaults |
| Nirmal | Mage | 1800 | 66 splash (1.5 tiles) | 3 tiles | medium | groups of buildings |
| Kanishka | Healer | 2000 | heals 70 HP/s to the most-hurt ally within 4 tiles; never attacks buildings | — | — | follows the army |

**Abilities** (tap the hero's portrait in battle) are on a **cooldown**, not once per battle: first use
**5 s after the drop**, then again every **40 s** — per hero in `character_defs.ability_cooldown_seconds`
/ `ability_first_seconds` (counted in ticks by the shared engine, so verification stays deterministic).
About 3–4 uses per battle, so each use is weaker (migration 14: damage ×0.5, healing/shields ×0.4,
durations ×0.7; Gold Heist's loot bonus doesn't stack across uses):
- **Rage Slash** (Hemanshu): 480 damage to one target + all allies within 3 tiles deal +30% damage for 6s.
- **Iron Wall** (Shailendra): all defenses within 6 tiles must target him for 7s; he takes 50% less damage.
- **Arrow Rain** (Aarya): 200 damage to up to 5 buildings within 6 tiles.
- **Gold Heist** (Subhash): dashes to the nearest gold building, untargetable for 4s; that building drops +20% loot.
- **Meteor** (Nirmal): 1s warning circle, then 360 splash damage in a 2-tile radius.
- **Healing Bloom** (Kanishka): heals all allies within 4 tiles for 512 HP total over 4s (green glow).
- Balance sim with cooldowns (heroes casting whenever ready): 6 heroes + full army and Hemanshu +
  Kanishka give the same stars / heroes alive as the old once-per-battle abilities; a maxed Shailendra +
  Kanishka pair dies at TH6–8 (Healing Bloom every 40 s doesn't make heroes unkillable).
- Heroes were made stronger in migration 11 (HP ≈ 2–3× a Giant's, abilities ~60% stronger); balance sim: one
  damage hero + half an army still 3★s TH1–2 and wins TH3. Kanishka never attacks buildings, so she can't win alone.
- Stats and ability power grow **+8% per hero level** (integer math: `base × (100 + 8 × (lvl−1)) / 100`).

**Ownership & unlocking**
- Admin links each allowlisted Gmail to exactly one character (Settings → Dev tools). Unlinked
  players see "Ask Hemanshu to link your account".
- **Every player starts with Hemanshu (Warrior) at level 1 as their only hero**, whichever
  character their email is linked to (`economy_config.start.hero`).
- The other 5 (Shailendra, Aarya, Subhash, Nirmal, Kanishka) are unlocked with gold in any order,
  **including your own linked character** (no free self-unlock). Price depends on how many you own:
  2nd = 300 gold · 3rd = 700 · 4th = 1,200 · 5th = 2,000 · 6th = 3,000 — **gold only, no Town Hall
  requirement** (`character_unlock_tiers`). Unlocking happens only on the Heroes screen.
- The friend whose character you unlock earns **20%** of the price, posted to the group feed:
  "Subhash unlocked Kanishka! Kanishka earned 300 gold 💚". Unlocking your own character pays
  nobody a royalty.
- Unlocks are permanent; each player has their own copy of each character with its own level.

**Levelling**
- Hero levels 1–10 cost gold + 1–5 minutes (rising each level) and **use a builder** (same builders as
  buildings). Max hero level = Hero Hall level (Hero Hall Lv 1–10, gold + time, Hero Hall ≤ Town Hall + 2).
- +8% stats and ability per level. The upgrade screen shows before → after stats.

### Hero progression (after unlocking)

Every progression number is in **one table, `hero_progression_config`** (key → JSON: `levels`,
`passives`, `stars`, `star_abilities`, `shard_sources`, `gear`, `chests`, `skins`, `bond`),
editable by the admin in Dev tools. All rules run server-side. Final hero stats are computed by one
shared integer function (`src/lib/game/progression.ts` → moved into `/shared` with the battle engine):
`stat = levelStat × (100 + passive% + gear% + bond%) / 100`.

1. **Level 5 passive** (one per hero, on from hero level 5): Hemanshu +10% damage · Shailendra
   +15% HP · Aarya +1 tile range · Subhash +20% speed · Nirmal +15% splash radius · Kanishka +10% healing.
2. **Stars 1★–5★ via shards.** Shards are per hero and are **spent** to star up:
   2★ = 10, 3★ = 25, 4★ = 50, 5★ = 100 shards. Sources: winning a raid with that hero (2–5 shards
   each, Phase 3) and a **free daily chest** (5–10 shards for one random hero you own, once per IST
   day). **3★ and 5★ upgrade the ability** (5★ keeps the 3★ upgrade);
   reaching them posts to the feed:
   - Hemanshu: 3★ Rage Slash hits 2 targets · 5★ buff lasts 9s
   - Shailendra: 3★ Iron Wall lasts 10s · 5★ reflects 20% damage
   - Aarya: 3★ Arrow Rain hits 7 buildings · 5★ also slows defenses (−30% fire rate, 4s)
   - Subhash: 3★ Gold Heist +35% loot · 5★ steals from 2 buildings
   - Nirmal: 3★ Meteor hits twice · 5★ leaves burning ground (32/s, 6s)
   - Kanishka: 3★ Healing Bloom adds a shield (128 HP, 8s) · 5★ revives one fallen troop
3. **Gear:** each hero has a **weapon** slot (+% damage; +% healing for Kanishka) and an **armour**
   slot (+% HP). Rarity Common / Rare / Epic / Legendary (bonus 3/6/10/15% at Lv1, +1/2/3/4% per
   level). Gear levels 1–5, upgraded instantly with gold. Gear comes from **gear chests**: 1 per
   3-star raid (Phase 3). Gear is the player's, movable between their heroes.
4. **Skins (cosmetic only):** seasonal (**Diwali**, **Holi**; MM-DD windows in config, moved each
   year), **Birthday** (that friend's hero on their birthday — admin sets birthdays — shown
   automatically on every copy), **Golden** (the weekly champion's heroes for the week; shown
   automatically on their own character). Skin = optional real art per character in config, else a
   colour filter + glow + emoji badge. Shown everywhere the hero appears (cards, detail, top bar,
   village, world map, battles, replays).
5. **Bond:** using a friend's hero in raids raises your bond with it: levels 1–5 (3 / 8 / 15 / 25 raids),
   each level above 1 gives **+3% stats** to your copy. Every raid that uses a friend's hero pays
   that friend **5% of the loot** (Phase 3). No bond with your own character.

**In battle (Phase 3)**
- Army = camp troops + **any of your unlocked heroes — no hero limit, up to all 6**
  (`economy_config.attacks.max_heroes`). A row of hero portraits with HP bars (smaller buttons when
  many troop types + heroes must fit on a phone); tapping a portrait fires its ability. While it recharges the portrait shows a circular cooldown sweep
  with the seconds left; when ready it glows/pulses with "TAP!", plus a short "ready" chime and a shine
  (over the portrait and the hero). Tween-based animations and ability effects.
- **Defending heroes (3C):** all of a player's unlocked heroes guard their village when raided, at
  **70% strength** (HP, damage, healing, ability power; `economy_config.attacks.defender_hero_pct`).
  They stand round the Hero Hall (red ring + red HP bar), chase raiders within 8 tiles of home and
  walk back. They **auto-cast whenever ready and a raider is within 4 tiles** (Kanishka: when a hurt
  defender is in reach; she heals defenders only). Unit-targeted abilities: Rage Slash / Arrow Rain hit
  raiders, Iron Wall makes nearby raiders target him, Meteor hits raiders, Gold Heist is a dash (no loot).
  Raiding troops and heroes fight a defender that comes within reach; Giants and Bombers ignore them.
  Defenders don't count for stars. Sim (70%): defenders cost the raider ~0.5★ on average; at 100% a raid
  from the Hero Hall side was often wiped out.

**Screens**
- **Characters collection:** 6 cards; locked ones are dark silhouettes with the gold price
  and an Unlock button; a big celebration on unlock (plays the battle cry once voices exist).
- **Character detail:** big art (with skin), level + upgrade button with before → after stats,
  stars + shard bar + Star up, ability with 3★/5★ upgrades, Lv5 passive, gear slots (pick / swap /
  upgrade), skin picker, bond level, voice-line play buttons.
- **Heroes screen header:** free daily chest button, open gear chests, gear count.
- Your own (linked) character's portrait is in the top bar and stands beside your village on the
  world map, owned or not (identity). In the village, only the heroes that player owns stand at
  the Hero Hall.

## 8. Voices (per character; each player records only their OWN character)

- 5 voice slots per character: battle cry · ability shout · victory · defeat · taunt.
  Voice Studio level unlocks the slots: Lv1 battle cry · Lv2 victory · Lv3 defeat · Lv4 ability shout · Lv5 taunt.
- Record in-browser (MediaRecorder), max 4 seconds each, compressed (opus/webm), Supabase Storage.
- Each player records/re-records/deletes lines only for **their own** character. The **admin can
  upload lines for any character** (e.g. pre-recorded clips).
- **Voice effects** unlocked by Voice Studio level (applied with Web Audio at playback):
  deep, chipmunk, robot, echo, megaphone, giant. Player chooses one per voice line.
- Lines play in battle (deploy = battle cry, ability = ability shout, win/lose) and on the replay,
  for every hero in the army.
- **Character voice files (live now, before the Voice Studio):**
  - Files: `public/assets/voices/<character>_<category>.mp3`. Categories: `tap`, `drop`, `ability`,
    `win`, `defeat`, `battle_1`, `battle_2` (any number of `battle_N`). Listed by `/api/voices`
    (built at build time).
  - Clips in other formats (.opus .ogg .m4a .wav .webm .aac): `npm run voices` (ffmpeg) trims silence,
    normalises volume, caps at 4 s and writes a mono MP3 with the same name; originals move to
    `voices-src/` (git-ignored).
  - When: **tap** = tapping a character anywhere (village, Heroes screen, world map, hero unlock
    celebration) · **drop** = hero deployed · **battle_N** = a random one every 15 s while the hero is
    alive (first 15 s after the drop; a single battle_1 just repeats; **defending heroes too**, starting
    ~4 s after the first drop, one after another; also in replays) · **taunt** (`<id>_taunt.mp3`, else
    the tap clip) · **ability** = every ability use · **defeat** = the hero falls ·
    **win / defeat** = battle end screen (win if ≥ 1★, else defeat): **every hero used speaks, one by
    one, in the order they were dropped**, ~0.5 s apart, after any line still playing; the speaking
    hero's portrait on the end screen is highlighted; "Return home" stops the voices. Files are detected automatically (no hardcoded list): new clips need a rebuild /
    redeploy in production, and show up on reload in dev.
  - One voice at a time: a new line is skipped while a voice plays, except ability / win / defeat,
    which cut off battle chatter. A missing category falls back to any clip of that character; no clips = silent.
  - Web Audio playback; the battle's heroes (raiders + defenders) are preloaded, others load on first
    use. Phones lock audio until a tap and again after sleeping / backgrounding, so **every tap** wakes
    the audio if it isn't running, and coming back to the app tries to resume it; plays even with the
    iPhone silent switch on. A failed download (manifest or clip) is retried next time, never remembered.
  - Voice files, `/api/voices` and `/api/version` bypass the login proxy (`src/proxy.ts` matcher):
    otherwise every clip waited for a Supabase auth round trip, or got the login page instead of audio.
  - A 🔊 bubble shows over the speaking character.
  - Settings → Voices (everyone): on/off + volume, saved per player on the device (localStorage); ON by default.
  - **🎙️ Voice Tower screen** (`/voices`; tapping the Voice Tower building in the village, the
    building panel, the Heroes screen and Settings; "🔨 Upgrade tower" opens `/village?select=voice_studio`).
    Every village has the tower at Lv ≥ 1 from TH1 (migration 19: slot `unlock_th` 1, trigger
    `voice_tower_built` keeps it at Lv ≥ 1). Voice settings v2: every device was reset once to ON, ≥ 80%.
    The screen shows all 6 heroes,
    locked ones too; per hero play buttons for Battle cry (drop), Ability shout, Battle chatter (each
    battle_N), Tap, Victory, Defeat, Taunt (tap if no taunt file); missing lines greyed "Not recorded
    yet"; ▶ Play all per hero; voice on/off + volume at the top. The hero detail panel's "Voice lines"
    use the same buttons (`src/components/VoiceLines.tsx`). In-app recording is still Phase 4.
- **Taunt:** after a successful raid, attacker can attach their taunt line; the defender hears it
  when they open the replay.
- Global mute toggle + per-character mute.

## 9. Battles (async, like the genre)

- Attack flow: pick target on world map → scout their base → choose army (troops from camp + any of
  your unlocked heroes, all of them by default) → **deploy by tapping the edge of their map** → units auto-target
  (nearest building; Giants target defenses; Bombers target walls) → defenses shoot back → 3-minute
  timer → result.
- Result: % destroyed, **0–3 stars** (50% = 1 star, Town Hall destroyed = 1 star, 100% = 3 stars),
  gold loot, trophies won/lost. Loot (`economy_config.raid_loot`): 10% / 20% / 30% of the
  defender's unprotected gold for 1★ / 2★ / 3★, capped by the attacker's Town Hall (300 at TH1 …
  1,000 at TH8), plus a win bonus from the game **scaled by the attacker's Town Hall**
  (`raid_loot.win_bonus_by_th`, migration 17): 2★ = 250 / 350 / 400 / 900 / 1,000 / 1,150 / 1,250 / 1,250
  at TH1–8, 1★ ≈ 40% and 3★ ≈ 160% of that. The 2★ bonus covers the most a full army can cost at
  that TH, so **a 2★ raid never loses gold** (unless storage is full).
  Loot is limited by the attacker's free storage. Trophies (`economy_config.trophies`): +10 / +20 / +30
  for 1★ / 2★ / 3★, −10 for 0★; the defender gets the mirror change (never below 0).
- Engine (`/shared/battle`): 10 ticks/s, 3 min = 1,800 ticks, positions in 1/100 tiles, integer maths,
  seeded RNG, A* round walls (units break a wall when it is the cheapest way). Deploy zone = the band
  outside the outer wall's box, not next to any building. Ranges count from a building's edge.
  Balance (Phase 3B sim): building HP and defense damage were scaled up in 3B; a full army + hero
  takes ~3★ at TH1–3 and ~2★ at TH4–5; troops cost Brawler 8 / Archer 12 / Bomber 25 / Giant 50.
  No-hero-limit sim (all 6 heroes + full army, same-TH base, 4 sides): 3★ from most sides up to TH7,
  only one side holds at TH6–8. Defense buffs (up to +60% HP / damage) barely change that, so
  defenses were left as they are; a hero-housing rule (each hero takes 8 camp space) is the
  candidate if it needs toning down.
- Battle look: troops ~1.2× and heroes ~1.25× bigger than in 3B (heroes about twice a troop's height, glow
  ring); squash/stretch walks, attack lunges, white hit flash + knockback, deploy and footstep dust;
  buildings shake and throw debris, burn and smoke at low HP, collapse into rubble with a dust cloud;
  bigger ability effects with a camera zoom pulse; slow motion on the last building; confetti on 3★.
- Hero rewards on a won raid: 2–5 shards for each hero used; 1 gear chest for a 3-star raid; +1 bond
  raid for each friend's hero used, and that friend earns 5% of the loot (all numbers from
  `hero_progression_config`).
- **Verification (3C):** the browser sends the seed + deployment inputs to the Edge Function
  `verify-battle` (`supabase/functions/verify-battle`), which re-runs the shared simulation from the
  frozen battle snapshot (`battle_for_verify`) and settles **only the verified result** with
  `settle_verified_battle` (service role only; idempotent). Raids on friends can only be settled this
  way (`finish_battle` is test bots only, kept as a fallback). The Edge Function uses a generated
  copy of the engine in `supabase/functions/_shared/battle` (`npm run edge:sync`, also run by
  `prebuild`; `ENGINE_HASH` in `version.ts` shows a mismatch on the result screen):
  **redeploy the function after any engine change.**
- **Battle log (3C):** 🛡️ Battle log chip in the village (unseen badge, shield countdown): Defenses
  ("Nirmal raided you — 2★, stole 340 gold" + ▶ Watch replay + ⚔️ Revenge) and My raids.
- **Replays:** `/replay?id=` re-simulates from the stored seed + inputs (speed ×1/×2/×4, watch again),
  with the raiding heroes' voices and the end-screen voice sequence; only the two players in the battle
  can open it.
- **Every battle is closed** (`battles.status` never stays `active`): finish (win, defeat, time-out,
  "End battle") → `finish_battle`; leaving the attack page or closing the tab → `abandon_battle`
  (closed as a loss: 0★, −trophies, dropped troops used up); nobody finished it within 3 min + 1 min
  grace → closed as a loss (pg_cron every minute if enabled, else the next time anyone looks at an
  attack); dropped troops are counted from the recorded inputs (`battle_progress` every 3 s), so
  closing the tab still uses them up.
- **Why can't I attack:** `attack_status(target)` is the one check (start_battle uses it too); the
  Attack button (scout screen + world map popup) shows the exact reason: battle in progress (another
  tab/device, with minutes left), army empty (no troops and no hero picked), target under attack by
  someone else (shield / cooldown only if turned back on).
- The attack page must start fresh every time it is shown: Next.js `cacheComponents` keeps visited
  pages alive in a hidden React `<Activity>` with their old state (the attack page remounts via a key).
- Rules: **no daily attack limit, no shield, no same-target cooldown** (user decision 2026-12-14,
  migration 18: `economy_config.attacks.shield_minutes` / `same_target_cooldown_minutes` = 0 = off;
  Dev tools can turn them back on, and the 🛡️ map icon / Revenge-skips-cooldown code still works then).
  Anyone can attack anyone again at once. Still blocked: a target someone else is raiding right now
  (two open battles on one village can't both be settled). Revenge stays as a shortcut in the battle log.
  The 3-minute battle timer stays.
- Notifications (web push, max 3/day, `economy_config.attacks.push_per_day`): "⚔️ Nirmal raided you —
  2★, stole 340 gold"; tapping opens the battle log. Turned on per device in Settings → Raid alerts
  (iPhone: only from the Home Screen app). Sent by `verify-battle` (VAPID, own RFC 8291 code).
- Pacing sim with raids (3C + TH-scaled bonus): 1 raid per visit with a full army → TH8 in 6.5 days,
  everything maxed in 12 (no raids: 6.9 / 13). 2★+ raids always earn gold; 0–1★ raids at TH6–8
  (defending heroes hold many of them) still cost gold. **Heroes take no camp space** (user decision:
  keep no hero limit).

## 10. Leaderboards & weekly champion

- Tabs: 💰 Richest (gold), 🏆 Trophies (all-time), 📅 This week's trophies, 🏛️ Town Hall level.
  Each row: rank, avatar, name, value; my row highlighted; top 3 get gold / silver / bronze crowns.
  (The Leaderboard tab already exists; the weekly reset and champion come in Phase 5.)
- **Weekly reset Monday 00:00 IST** (pg_cron): player with the most weekly trophies becomes
  **Weekly Champion**:
  - golden crown on their village on the world map + **Golden skin** on their heroes for the week
  - their victory voice line plays once when other players open the app (mutable)
  - bonus gold + 1 "Royal Decree" (a real-life perk the group agreed on, e.g. pick the restaurant)
  - name added to the **Hall of Fame** (permanent)
- Weekly trophies reset; all-time trophies keep.

## 11. Build phases

**Phase 1 — Reset + foundation:** new folder project, reuse Supabase/Google login/allowlist, reset
migration, Phaser integrated, fixed characters (admin linking, unlocks with 20% payout + feed,
Hero Hall + hero levelling, Characters screens), hero progression (Lv5 passives, stars + shards
+ daily chest, gear + chests, skins, bond display), world map with 6 village
spots, my village with Town Hall + 3 basic buildings in fixed slots, gold mine collect, upgrades with
timers + builder, admin dev tools, test bots with villages.

**Phase 2 — Full village:** all buildings, walls, troops + barracks training, army camp,
visit friends' villages (read-only), daily login bonus, economy config in Dev tools.

**Phase 3 — Battles:** shared deterministic battle engine, deploy + auto-battle in Phaser, edge
verification, loot/stars/trophies, defense log, replays, shields, revenge,
hero rewards (raid shards, gear chest per 3-star raid, bond + 5% loot to the hero's friend).
3A = short timers + troops + instant training. 3B = the battle itself, playable against test bots
only (scout → deploy → auto-battle → end screen; loot, trophies, used troops removed; test bots have
max bases + full armies). 3C = Edge Function verification, raids on friends, defense log, replays,
shields, revenge, hero rewards, defending heroes, raid push alerts (done: migration 16).


**Phase 4 — Voices:** Voice Studio, per-character recording (admin can upload any), effects,
battle playback, taunts, mutes.

**Phase 5 — Leaderboards & weekly champion:** leaderboards, weekly reset job, crown + Golden skin,
Hall of Fame, push notifications. (No shop.)

**Phase 6 — Polish & launch:** sounds, animations, performance on phones, landscape handling,
deploy to Vercel, README with setup steps and how to add the 6 friends (app allowlist + Google
test users + Supabase redirect URL for the Vercel domain).

## 12. Live data & phones (fixes 2026-12-14, migration 18)

- **Why heroes vanished / "refresh needed"** (all fixed): (1) after a battle the app reloaded the
  character list and a failed request (phone just woke, token refreshing, weak signal) replaced it with
  an EMPTY list, and a failed login check even sent people to /login; (2) one failed download of a hero
  picture was remembered forever (and the loader's error listener reacted to ANY file's error), so that
  hero stayed invisible in the village / battle; (3) the battle hero bar crashed if the list was empty;
  (4) no live updates and nothing reloaded when the app came back from sleep; (5) after each Vercel
  deploy, an app left open had stale code files → "ChunkLoadError" on the next screen. Next/Vercel
  caching was NOT serving stale game data (all data is fetched from Supabase in the browser; requests
  now also use `cache: "no-store"`).
- Rule: **a failed reload never replaces data on screen with empty lists**; it keeps the old data and
  retries. Show a small loading badge / skeleton until heroes are known (never an empty village).
- **Live updates** (`src/lib/live.ts`): one Supabase Realtime channel per player (players, buildings,
  player_heroes, player_gear, player_troops, player_chests, battles, feed — publication in migration
  18; RLS applies). Screens call `useLive([...topics], reload)`; on coming back (tab shown after >3 s,
  online, pageshow, focus with a dropped channel) the login is refreshed, the channel re-opened and
  every screen reloads once ("resume"). Feed / battle-log polling is only a slow safety net (60 s / 2 min).
- **One start-up call:** `game_boot()` (player, admin, group name, characters, hero config, troops,
  colours, skins, top-bar status, bonus_due) instead of ~10 requests; falls back to the old reads if
  migration 18 isn't run. The daily bonus RPC is only called when `bonus_due`.
- **New versions:** `NEXT_PUBLIC_BUILD_ID` (Vercel deployment / commit) + `/api/version`; on coming
  back the app reloads itself if a new version is live (never mid-battle / replay: after leaving it),
  and a failed code download reloads once (`src/lib/appVersion.ts`, also from the error page).
- **Region:** Supabase is in Tokyo (ap-northeast-1), players in India. Vercel functions run in Tokyo
  (`vercel.json` `"regions": ["hnd1"]`, allowed on Hobby: one region). The page proxy (`src/proxy.ts`)
  verifies the login token locally with `getClaims` (ES256 signing keys) and remembers "linked" for
  10 min in an httpOnly `gc_link` cookie, so most page loads make no database call; it sends a
  `Server-Timing` header (auth / db / proxy ms). All pages are static; all game data is fetched from
  the browser straight to Supabase (no server rendering of data).
- **Phaser:** one shared lazy `loadPhaser()` (prefetched when the app is idle and as soon as a game screen's
  code loads); scenes are destroyed on leaving a screen and the WebGL context is released;
  `powerPreference: high-performance`, no MSAA. The game canvas shows a progress bar (engine download,
  then art: `artProgress` / `sceneReady` events from `src/game/textures.ts`).
- **Never load forever (migration 19 fixes, 2026-12-14):** every Supabase request aborts after 15 s; start-up
  (`refreshMe`) times out after 8 s per step; ANY `game_boot` error (not just "missing function") falls back
  to the separate reads and is logged (`[game] game_boot failed`). Until the player is known, `BootGate`
  covers the screen with a progress bar; on failure it shows the reason + 🔄 Retry (and keeps retrying).
  `<Loading>` shows the reason + Retry after an error or 8 s. The world map loads players / heroes / gear in
  parallel with start-up. (Cause of the "Loading the island…" hang: a `game_boot` error other than
  PGRST202 used to retry silently forever.)
- **Service worker** (`public/sw.js`, production only): `/_next/static/` cache-first, `/assets/`
  stale-while-revalidate; pages, API and Supabase are never cached.
- Load test (Slow 4G + 4× CPU, phone screen, mocked Supabase): cold map ready ≈ 6.4 s (≈ 750 KB, limited by
  bandwidth), warm (cached) map ready 2.0 → 1.5 s, village ≈ 1.6 s.

## 13. Environment variables
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=   # server / edge functions only, never in client code
NEXT_PUBLIC_VAPID_PUBLIC_KEY=   # browser (Vercel + .env.local); same value as VAPID_PUBLIC_KEY
```
Supabase Edge Function secrets (`supabase secrets set`, never in Vercel/git): `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto:). `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are
provided automatically. Make keys with `npm run vapid`.