# Gang Clash — private base-building & raid game for 6 friends

A Clash-of-Clans-style game (isometric village, town halls, raids) made ONLY for one friend
group of 6 players. Every player is one of 6 fixed hero characters (drawn with their own face)
with their own recorded voice. Original game, original names, original art — **never copy Supercell / Clash of
Clans assets, names, logos, sounds or UI art.** "Inspired by" the genre only.

Players: Hemanshu (admin), Shailendra, Aarya, Subhash, Nirmal, Kanishka.

**All currency is fake. No real money, no purchases, no cash-out — ever.**

---

## 1. Tech stack (use exactly this)

- **App shell:** Next.js (App Router) + TypeScript + Tailwind — login, menus, shop, leaderboard, settings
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

1. Build **phase by phase** (section 12). Stop after each phase with: what was built, migrations
   to run (in order), and a test checklist.
2. All gold / trophy / upgrade changes happen **server-side** (Postgres functions or Edge
   Functions) in transactions; every gold change writes a row to `transactions`.
3. Row Level Security on every table; only allowlisted members can read anything.
4. Max 6 players + admin-only test bots (`is_bot = true`, visible only to admin).
5. Admin-only **Dev tools** in Settings: give gold, finish all timers, reset attacks, add/delete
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
  cannon, vault, Hero Hall, barracks, army camp; TH2 walls (outer ring), archer tower, Voice Studio;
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
  🦸 Heroes and 🛒 Shop (red badge when something is new/affordable). Chunky buttons with a 3D edge;
  compact on landscape phones.
- Buildings (all names original-friendly; level caps set by Town Hall):

| Building | Purpose |
|---|---|
| Town Hall (Lv 1–8) | Main level; unlocks slots, buildings and max levels |
| Gold Mine | Produces gold over time; tap to collect (storage cap) |
| Gold Vault | Stores gold; protects a % of it from raids |
| Barracks | Train troops (time + gold) |
| Army Camp | Troop capacity |
| Hero Hall (Lv 1–10) | Max hero level = Hero Hall level; Hero Hall level ≤ Town Hall + 2 |
| Voice Studio | Unlock voice slots and voice effects (section 8) |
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
- Visit: any member can open a friend's village read-only from the world map (no army shown;
  test bots visible to the admin only).

## 7. Characters (heroes) — 6 fixed characters, one per friend

All balance numbers live in DB config tables (`character_defs`, `character_unlock_tiers`,
`hero_level_defs`, Hero Hall rows in `building_defs`) so the admin can tweak them; every rule is
enforced server-side.

| Character | Role | HP | Damage/s | Range | Speed | Targets first |
|---|---|---|---|---|---|---|
| Hemanshu | Warrior | 900 | 90 | melee | medium | nearest building |
| Shailendra | Tank | 1800 | 35 | melee | slow | defenses |
| Aarya | Archer | 550 | 70 | 5 tiles | medium | nearest building |
| Subhash | Rogue | 600 | 75 | melee | fast | gold mines / vaults |
| Nirmal | Mage | 600 | 60 splash (1.5 tiles) | 3 tiles | medium | groups of buildings |
| Kanishka | Healer | 800 | heals 60 HP/s to the most-hurt ally within 4 tiles; never attacks buildings | — | — | follows the army |

**Abilities** (tap the hero's portrait in battle; once per battle):
- **Rage Slash** (Hemanshu): 600 damage to one target + all allies within 3 tiles deal +30% damage for 5s.
- **Iron Wall** (Shailendra): all defenses within 6 tiles must target him for 6s; he takes 50% less damage.
- **Arrow Rain** (Aarya): 250 damage to up to 5 buildings within 6 tiles.
- **Gold Heist** (Subhash): dashes to the nearest gold building, untargetable for 3s; that building drops +20% loot.
- **Meteor** (Nirmal): 1s warning circle, then 450 splash damage in a 2-tile radius.
- **Healing Bloom** (Kanishka): heals all allies within 4 tiles for 800 HP total over 5s (green glow).
- Stats and ability power grow **+8% per hero level** (integer math: `base × (100 + 8 × (lvl−1)) / 100`).

**Ownership & unlocking**
- Admin links each allowlisted Gmail to exactly one character (Settings → Dev tools). Unlinked
  players see "Ask Hemanshu to link your account".
- **Every player starts with Hemanshu (Warrior) at level 1 as their only hero**, whichever
  character their email is linked to (`economy_config.start.hero`).
- The other 5 (Shailendra, Aarya, Subhash, Nirmal, Kanishka) are unlocked with gold in any order,
  **including your own linked character** (no free self-unlock). Price depends on how many you own:
  2nd = 300 gold + TH2 · 3rd = 700 + TH2 · 4th = 1,200 + TH3 · 5th = 2,000 + TH3 · 6th = 3,000 + TH4
  (`character_unlock_tiers`).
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
`passives`, `stars`, `star_abilities`, `shard_sources`, `gear`, `chests`, `skins`, `bond`, `shop`),
editable by the admin in Dev tools. All rules run server-side. Final hero stats are computed by one
shared integer function (`src/lib/game/progression.ts` → moved into `/shared` with the battle engine):
`stat = levelStat × (100 + passive% + gear% + bond%) / 100`.

1. **Level 5 passive** (one per hero, on from hero level 5): Hemanshu +10% damage · Shailendra
   +15% HP · Aarya +1 tile range · Subhash +20% speed · Nirmal +15% splash radius · Kanishka +10% healing.
2. **Stars 1★–5★ via shards.** Shards are per hero and are **spent** to star up:
   2★ = 10, 3★ = 25, 4★ = 50, 5★ = 100 shards. Sources: winning a raid with that hero (2–5 shards
   each, Phase 3), a **free daily chest** (5–10 shards for one random hero you own, once per IST day),
   the shop (gold, daily limit, Phase 5). **3★ and 5★ upgrade the ability** (5★ keeps the 3★ upgrade);
   reaching them posts to the feed:
   - Hemanshu: 3★ Rage Slash hits 2 targets · 5★ buff lasts 8s
   - Shailendra: 3★ Iron Wall lasts 9s · 5★ reflects 20% damage
   - Aarya: 3★ Arrow Rain hits 7 buildings · 5★ also slows defenses (−30% fire rate, 4s)
   - Subhash: 3★ Gold Heist +35% loot · 5★ steals from 2 buildings
   - Nirmal: 3★ Meteor hits twice · 5★ leaves burning ground (40/s, 4s)
   - Kanishka: 3★ Healing Bloom adds a shield (200 HP, 5s) · 5★ revives one fallen troop
3. **Gear:** each hero has a **weapon** slot (+% damage; +% healing for Kanishka) and an **armour**
   slot (+% HP). Rarity Common / Rare / Epic / Legendary (bonus 3/6/10/15% at Lv1, +1/2/3/4% per
   level). Gear levels 1–5, upgraded instantly with gold. Gear comes from **gear chests**: 1 per
   3-star raid (Phase 3) and the shop (Phase 5). Gear is the player's, movable between their heroes.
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
- Army = camp troops + **up to 2 unlocked heroes**. A row of hero portraits with HP bars; tapping
  a portrait fires its ability (once). Tween-based animations and ability effects.
- Your own character guards your village when you are attacked (if you have unlocked it; otherwise
  Hemanshu does); its ability auto-triggers when it
  drops below 50% HP.

**Screens**
- **Characters collection:** 6 cards; locked ones are dark silhouettes with price, TH requirement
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
- **Taunt:** after a successful raid, attacker can attach their taunt line; the defender hears it
  when they open the replay.
- Global mute toggle + per-character mute.

## 9. Battles (async, like the genre)

- Attack flow: pick target on world map → scout their base → choose army (troops from camp + your
  up to 2 unlocked heroes) → **deploy by tapping the edge of their map** → units auto-target
  (nearest building; Giants target defenses; Bombers target walls) → defenses shoot back → 3-minute
  timer → result.
- Result: % destroyed, **0–3 stars** (50% = 1 star, Town Hall destroyed = 1 star, 100% = 3 stars),
  gold loot, trophies won/lost. Loot (`economy_config.raid_loot`): 10% / 20% / 30% of the
  defender's unprotected gold for 1★ / 2★ / 3★, capped by the attacker's Town Hall (300 at TH1 …
  1,000 at TH8), plus a win bonus from the game of 100 / 250 / 400 gold.
- Hero rewards on a won raid: 2–5 shards for each hero used; 1 gear chest for a 3-star raid; +1 bond
  raid for each friend's hero used, and that friend earns 5% of the loot (all numbers from
  `hero_progression_config`).
- Verification: browser sends the seed + deployment inputs; Edge Function re-runs the shared
  simulation and awards the verified result only.
- Defense: the defender later sees a **replay** (re-simulated from the same inputs) with voices.
- Rules: 3 attacks per day per player; 12-hour shield after being raided with ≥ 1 star (attacking
  removes your own shield); cannot attack the same player twice in 12 h except via **Revenge**
  (once, from the defense log).
- Notifications (web push, max 3/day): "⚔️ Nirmal raided you — 2 stars, stole 340 gold [Revenge]".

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

## 11. Shop (gold only)

- Opens from the 🛒 Shop button in the village. Sections: Heroes (unlocks, live now), Boosts
  (placeholders until built), Decorations (later).
- Speed-up (halve a timer), Shield 8h, extra attack for today, hero outfits/colours,
  village decorations (flags, statues with your face), Royal Decree perks set by admin.
- Hero shards (gold per shard, daily limit) and gear chests (gold, daily limit); prices + limits in
  `hero_progression_config.shop`.

## 12. Build phases

**Phase 1 — Reset + foundation:** new folder project, reuse Supabase/Google login/allowlist, reset
migration, Phaser integrated, fixed characters (admin linking, unlocks with 20% payout + feed,
Hero Hall + hero levelling, Characters screens), hero progression (Lv5 passives, stars + shards
+ daily chest, gear + chests, skins, bond display), world map with 6 village
spots, my village with Town Hall + 3 basic buildings in fixed slots, gold mine collect, upgrades with
timers + builder, admin dev tools, test bots with villages.

**Phase 2 — Full village:** all buildings, walls, troops + barracks training, army camp,
visit friends' villages (read-only), daily login bonus, economy config in Dev tools.

**Phase 3 — Battles:** shared deterministic battle engine, deploy + auto-battle in Phaser, edge
verification, loot/stars/trophies, defense log, replays, shields, revenge, attack limits,
hero rewards (raid shards, gear chest per 3-star raid, bond + 5% loot to the hero's friend).


**Phase 4 — Voices:** Voice Studio, per-character recording (admin can upload any), effects,
battle playback, taunts, mutes.

**Phase 5 — Leaderboards & weekly champion:** leaderboards, weekly reset job, crown + Golden skin,
Hall of Fame, shop (incl. shards + gear chests), push notifications.

**Phase 6 — Polish & launch:** sounds, animations, performance on phones, landscape handling,
deploy to Vercel, README with setup steps and how to add the 6 friends (app allowlist + Google
test users + Supabase redirect URL for the Vercel domain).

## 13. Environment variables
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=   # server / edge functions only, never in client code
VAPID_PUBLIC_KEY= / VAPID_PRIVATE_KEY=
```