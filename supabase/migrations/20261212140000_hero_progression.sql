-- =============================================================================
-- Gang Clash: hero progression after unlocking
--
-- Run AFTER 20261212130000_fixed_characters.sql.
--
--   * hero_progression_config: ONE table that holds every progression number
--     (passives, stars + shards, star ability upgrades, gear, chests, skins,
--     bond, shop limits). Admin edits it in Settings → Dev tools → Config.
--   * Level 5 passive per hero
--   * Stars 1★–5★ bought with shards (shards are spent); 3★ and 5★ upgrade the ability
--   * Daily free chest: shards for one random hero you own (once per IST day)
--   * Gear: weapon + armour slot per hero, 4 rarities, levels 1–5 (gold)
--   * Chests that hold gear (raid chests arrive with battles in Phase 3)
--   * Skins (cosmetic): seasonal windows, birthday, Golden for the weekly champion
--   * Bond with friends' heroes (raised by raids in Phase 3)
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.player_heroes') is null then
    raise exception 'Run 20261212130000_fixed_characters.sql first.';
  end if;
  if to_regclass('public.hero_progression_config') is not null then
    raise exception 'public.hero_progression_config already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. The one progression config table
-- -----------------------------------------------------------------------------
create table public.hero_progression_config (
  key         text primary key,
  value       jsonb not null check (jsonb_typeof(value) = 'object'),
  note        text not null default '',
  updated_at  timestamptz not null default now()
);

insert into public.hero_progression_config (key, value, note) values
('levels',
 '{"passive_level": 5}',
 'Hero level at which the passive below switches on. Level costs live in hero_level_defs; the Hero Hall caps the hero level.'),

('passives',
 '{"hemanshu":   {"stat": "dps",    "pct": 10,       "label": "+10% damage"},
   "shailendra": {"stat": "hp",     "pct": 15,       "label": "+15% HP"},
   "aarya":      {"stat": "range",  "add_tiles": 1,  "label": "+1 tile range"},
   "subhash":    {"stat": "speed",  "pct": 20,       "label": "+20% speed"},
   "nirmal":     {"stat": "splash", "pct": 15,       "label": "+15% splash radius"},
   "kanishka":   {"stat": "heal",   "pct": 10,       "label": "+10% healing"}}',
 'One passive per hero, active from levels.passive_level. stat: hp | dps | heal | speed | splash | range.'),

('stars',
 '{"max": 5, "shards_to_reach": {"2": 10, "3": 25, "4": 50, "5": 100}}',
 'Shards spent to go up one star (1★→2★ costs 10, ... 4★→5★ costs 100).'),

('star_abilities',
 '{"hemanshu":   {"3": {"label": "Rage Slash hits 2 targets",               "ability": {"targets": 2}},
                  "5": {"label": "Rage buff lasts 8s",                      "ability": {"buff_seconds": 8}}},
   "shailendra": {"3": {"label": "Iron Wall lasts 9s",                      "ability": {"seconds": 9}},
                  "5": {"label": "Iron Wall reflects 20% damage",           "ability": {"reflect_pct": 20}}},
   "aarya":      {"3": {"label": "Arrow Rain hits 7 buildings",             "ability": {"max_targets": 7}},
                  "5": {"label": "Arrow Rain also slows defenses (−30% fire rate, 4s)", "ability": {"slow_pct": 30, "slow_seconds": 4}}},
   "subhash":    {"3": {"label": "Gold Heist +35% loot",                    "ability": {"loot_bonus_pct": 35}},
                  "5": {"label": "Gold Heist steals from 2 buildings",      "ability": {"targets": 2}}},
   "nirmal":     {"3": {"label": "Meteor hits twice",                       "ability": {"hits": 2}},
                  "5": {"label": "Meteor leaves burning ground (40/s, 4s)", "ability": {"burn_dps": 40, "burn_seconds": 4}}},
   "kanishka":   {"3": {"label": "Healing Bloom adds a 200 HP shield (5s)", "ability": {"shield_hp": 200, "shield_seconds": 5}},
                  "5": {"label": "Healing Bloom revives one fallen troop",  "ability": {"revives": 1}}}}',
 'Ability upgrades at 3★ and 5★. "ability" numbers are merged over character_defs.ability (5★ keeps the 3★ upgrade).'),

('shard_sources',
 '{"raid_win": {"min": 2, "max": 5}, "daily_chest": {"min": 5, "max": 10}}',
 'raid_win: shards for each hero used in a won raid (Phase 3). daily_chest: free once per IST day, for one random hero you own.'),

('gear',
 '{"max_level": 5,
   "slots": {"weapon": {"label": "Weapon", "emoji": "🗡️", "boosts": "damage (healing for Kanishka)"},
             "armour": {"label": "Armour", "emoji": "🛡️", "boosts": "HP"}},
   "rarities": {"common":    {"label": "Common",    "color": "#64748b", "base_pct": 3,  "pct_per_level": 1, "upgrade_cost": [200, 400, 800, 1600]},
                "rare":      {"label": "Rare",      "color": "#2563eb", "base_pct": 6,  "pct_per_level": 2, "upgrade_cost": [500, 1000, 2000, 4000]},
                "epic":      {"label": "Epic",      "color": "#9333ea", "base_pct": 10, "pct_per_level": 3, "upgrade_cost": [1200, 2400, 4800, 9600]},
                "legendary": {"label": "Legendary", "color": "#d97706", "base_pct": 15, "pct_per_level": 4, "upgrade_cost": [3000, 6000, 12000, 24000]}},
   "names": {"weapon": {"common": "Iron Blade",   "rare": "Storm Spear", "epic": "Thunder Axe",      "legendary": "Sunfire Blade"},
             "armour": {"common": "Leather Vest", "rare": "Chain Coat",  "epic": "Dragonscale Mail", "legendary": "Starforged Plate"}}}',
 'Bonus % = base_pct + pct_per_level × (level − 1). upgrade_cost[0] is level 1→2, ... [3] is 4→5. Paid in gold, instant.'),

('chests',
 '{"raid": {"per_three_star_raid": 1, "rarity_weights": {"common": 60, "rare": 28, "epic": 10, "legendary": 2}}}',
 'Gear chests. One per 3-star raid (Phase 3); the admin can also hand them out. Each chest = 1 random gear piece.'),

('skins',
 '{"golden":   {"label": "Golden",   "kind": "champion", "emoji": "👑", "glow": "#facc15", "tint": "#ffe9a8",
                "filter": "sepia(0.5) saturate(1.8) brightness(1.06)", "art": {}},
   "diwali":   {"label": "Diwali",   "kind": "seasonal", "from": "10-25", "to": "11-15", "emoji": "🪔", "glow": "#fb923c",
                "filter": "saturate(1.15)", "art": {}},
   "holi":     {"label": "Holi",     "kind": "seasonal", "from": "03-10", "to": "03-31", "emoji": "🎨", "glow": "#ec4899",
                "filter": "saturate(1.35)", "art": {}},
   "birthday": {"label": "Birthday", "kind": "birthday", "emoji": "🎂", "glow": "#f472b6", "art": {}}}',
 'Cosmetic only. seasonal: usable from..to (MM-DD, IST; move the dates each year). birthday: that friend''s hero on their birthday (admin sets birthdays), shown automatically. champion: the weekly champion''s heroes; shown automatically on their own character. "art": {"<character id>": "/assets/characters/<file>.webp"} swaps in real skin art when you have it.'),

('bond',
 '{"max_level": 5, "raids_for_level": {"2": 3, "3": 8, "4": 15, "5": 25}, "stat_pct_per_level": 3, "friend_loot_pct": 5}',
 'Bond with a friend''s hero: total raids using it to reach each level. Each level above 1 gives +3% HP/damage/healing to your copy. friend_loot_pct: share of the loot paid to that friend every raid (Phase 3).'),

('shop',
 '{"shards": {"price_per_shard": 60, "daily_limit": 20}, "gear_chest": {"price": 3000, "daily_limit": 2}}',
 'Shop prices and daily limits (the shop arrives in Phase 5).');

-- -----------------------------------------------------------------------------
-- 2. New columns and tables
-- -----------------------------------------------------------------------------
alter table public.player_heroes
  add column stars      smallint not null default 1 check (stars between 1 and 5),
  add column shards     integer  not null default 0 check (shards >= 0),
  add column skin       text,                                    -- null = automatic
  add column bond_raids integer  not null default 0 check (bond_raids >= 0);

alter table public.players
  add column daily_chest_on date;                                -- last free chest (IST date)

alter table public.allowed_emails
  add column birthday date;                                      -- year is ignored

alter table public.game_settings
  add column champion_player_id uuid references public.players(id) on delete set null,
  add column champion_until     timestamptz;

create table public.player_gear (
  id           uuid primary key default gen_random_uuid(),
  player_id    uuid not null references public.players(id) on delete cascade,
  slot         text not null check (slot in ('weapon', 'armour')),
  rarity       text not null check (rarity in ('common', 'rare', 'epic', 'legendary')),
  level        smallint not null default 1 check (level between 1 and 5),
  name         text not null,
  equipped_on  text,
  source       text not null,
  created_at   timestamptz not null default now(),
  foreign key (player_id, equipped_on) references public.player_heroes (player_id, character_id)
);
create unique index player_gear_one_per_slot
  on public.player_gear (player_id, equipped_on, slot) where equipped_on is not null;
create index player_gear_player_idx on public.player_gear (player_id);

create table public.player_chests (
  id          uuid primary key default gen_random_uuid(),
  player_id   uuid not null references public.players(id) on delete cascade,
  kind        text not null default 'raid',
  source      text not null,
  created_at  timestamptz not null default now(),
  opened_at   timestamptz,
  result      jsonb
);
create index player_chests_player_idx on public.player_chests (player_id) where opened_at is null;

-- -----------------------------------------------------------------------------
-- 3. Internal helpers
-- -----------------------------------------------------------------------------
create function public._cfg(p_key text)
returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce((select value from public.hero_progression_config where key = p_key), '{}'::jsonb) $$;

create function public._ist_today()
returns date
language sql stable set search_path = ''
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

/** Is MM-DD inside a from..to window (which may wrap past New Year)? */
create function public._md_in_window(p_md text, p_from text, p_to text)
returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when p_from is null or p_to is null then false
    when p_from <= p_to then p_md between p_from and p_to
    else p_md >= p_from or p_md <= p_to
  end
$$;

/** Bond level 1..max from the number of raids using that friend's hero. */
create function public._bond_level(p_raids integer)
returns integer
language sql stable security definer set search_path = ''
as $$
  select least(
    coalesce((public._cfg('bond') ->> 'max_level')::integer, 5),
    1 + (select count(*)::integer
           from jsonb_each_text(public._cfg('bond') -> 'raids_for_level') t(k, v)
          where p_raids >= t.v::integer))
$$;

/** Skins this player may use on this character right now ('default' always). */
create function public._skins_available(p_player uuid, p_character text)
returns text[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_md  text := to_char(public._ist_today(), 'MM-DD');
  v_out text[] := array['default'];
  r     record;
begin
  for r in select key, value from jsonb_each(public._cfg('skins')) order by key loop
    if r.value ->> 'kind' = 'seasonal' then
      if public._md_in_window(v_md, r.value ->> 'from', r.value ->> 'to') then
        v_out := v_out || r.key;
      end if;
    elsif r.value ->> 'kind' = 'champion' then
      if exists (select 1 from public.game_settings g
                  where g.champion_player_id = p_player and g.champion_until > now()) then
        v_out := v_out || r.key;
      end if;
    elsif r.value ->> 'kind' = 'birthday' then
      if exists (select 1 from public.allowed_emails a
                  where a.character_id = p_character and a.birthday is not null
                    and to_char(a.birthday, 'MM-DD') = v_md) then
        v_out := v_out || r.key;
      end if;
    end if;
  end loop;
  return v_out;
end $$;

/** The skin actually shown. A chosen skin that is no longer available falls back to automatic. */
create function public._effective_skin(p_player uuid, p_character text, p_selected text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_avail text[] := public._skins_available(p_player, p_character);
  v_skins jsonb  := public._cfg('skins');
  k text;
begin
  if p_selected is not null and p_selected = any(v_avail) then
    return p_selected;
  end if;
  -- automatic: birthday first, then Golden on the champion's own character
  foreach k in array v_avail loop
    if v_skins -> k ->> 'kind' = 'birthday' then return k; end if;
  end loop;
  foreach k in array v_avail loop
    if v_skins -> k ->> 'kind' = 'champion'
       and exists (select 1 from public.players where id = p_player and character_id = p_character) then
      return k;
    end if;
  end loop;
  return 'default';
end $$;

/** Create one random gear piece for a player (weighted by chests.raid.rarity_weights). */
create function public._make_gear(p_player uuid, p_source text)
returns public.player_gear
language plpgsql security definer set search_path = ''
as $$
declare
  v_weights jsonb := public._cfg('chests') -> 'raid' -> 'rarity_weights';
  v_total   integer;
  v_roll    integer;
  v_rarity  text := 'common';
  v_slot    text := case when random() < 0.5 then 'weapon' else 'armour' end;
  r         record;
  g         public.player_gear;
begin
  select coalesce(sum(value::integer), 0) into v_total from jsonb_each_text(v_weights);
  if v_total > 0 then
    v_roll := floor(random() * v_total)::integer;
    for r in
      select key, value::integer as w from jsonb_each_text(v_weights)
       order by array_position(array['common','rare','epic','legendary'], key)
    loop
      if v_roll < r.w then v_rarity := r.key; exit; end if;
      v_roll := v_roll - r.w;
    end loop;
  end if;

  insert into public.player_gear (player_id, slot, rarity, name, source)
  values (p_player, v_slot, v_rarity,
          coalesce(public._cfg('gear') -> 'names' -> v_slot ->> v_rarity, initcap(v_rarity) || ' ' || v_slot),
          p_source)
  returning * into g;
  return g;
end $$;

/** Character name of a player (falls back to their display name). */
create function public._hero_name(p_player uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(c.name, p.display_name)
    from public.players p left join public.character_defs c on c.id = p.character_id
   where p.id = p_player
$$;

-- -----------------------------------------------------------------------------
-- 4. Player RPCs
-- -----------------------------------------------------------------------------
/** Everything the Characters screen needs (now with progression). */
create or replace function public.get_characters()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p public.players;
  v_admin boolean := public.is_admin();
  v_owned integer;
  v_today date := public._ist_today();
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id;
  v_owned := (select count(*) from public.player_heroes where player_id = p.id);

  return jsonb_build_object(
    'server_now', now(),
    'ist_today', v_today,
    'gold', p.gold,
    'town_hall_level', p.town_hall_level,
    'hero_hall_level', public._hero_hall_level(p.id),
    'builders', public._builders_total(p.town_hall_level),
    'busy_builders', public._busy_builders(p.id),
    'my_character', p.character_id,
    'next_unlock', (select to_jsonb(t) from public.character_unlock_tiers t where t.nth = v_owned + 1),
    'daily_chest_ready', p.daily_chest_on is null or p.daily_chest_on < v_today,
    'config', (select jsonb_object_agg(key, value) from public.hero_progression_config),
    'gear', coalesce((select jsonb_agg(to_jsonb(g) - 'player_id' order by g.created_at)
                        from public.player_gear g where g.player_id = p.id), '[]'::jsonb),
    'chests', coalesce((select jsonb_agg(jsonb_build_object('id', ch.id, 'kind', ch.kind, 'created_at', ch.created_at)
                                         order by ch.created_at)
                          from public.player_chests ch
                         where ch.player_id = p.id and ch.opened_at is null), '[]'::jsonb),
    'characters', (
      select jsonb_agg(
        to_jsonb(c) || jsonb_build_object(
          'owned', h.player_id is not null,
          'is_mine', c.id = p.character_id,
          'level', h.level,
          'upgrade_started_at', h.upgrade_started_at,
          'upgrade_ends_at', h.upgrade_ends_at,
          'next_level', (select to_jsonb(l) from public.hero_level_defs l
                          where h.level is not null and l.level = h.level + 1),
          'owner', (select jsonb_build_object('name', o.display_name, 'is_bot', o.is_bot)
                      from public.players o
                     where o.character_id = c.id and (not o.is_bot or v_admin)),
          'stars', h.stars,
          'shards', h.shards,
          'skin', h.skin,
          'effective_skin', case when h.player_id is null then 'default'
                                 else public._effective_skin(p.id, c.id, h.skin) end,
          'available_skins', case when h.player_id is null then '[]'::jsonb
                                  else to_jsonb(public._skins_available(p.id, c.id)) end,
          'bond_raids', case when h.player_id is null or c.id = p.character_id then null else h.bond_raids end,
          'bond_level', case when h.player_id is null or c.id = p.character_id then null
                             else public._bond_level(h.bond_raids) end
        ) order by c.sort)
      from public.character_defs c
      left join public.player_heroes h on h.player_id = p.id and h.character_id = c.id
    ));
end $$;

/** Free chest once per IST day: shards for one random hero you own. */
create function public.claim_daily_chest()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p      public.players;
  v_src  jsonb := public._cfg('shard_sources') -> 'daily_chest';
  v_min  integer;
  v_max  integer;
  v_n    integer;
  v_char text;
  v_name text;
begin
  p := public._me();
  perform public._require_linked(p);
  select * into p from public.players where id = p.id for update;
  if p.daily_chest_on is not null and p.daily_chest_on >= public._ist_today() then
    raise exception 'You already opened today''s free chest. A new one arrives at midnight (IST).';
  end if;

  v_min := coalesce((v_src ->> 'min')::integer, 5);
  v_max := greatest(v_min, coalesce((v_src ->> 'max')::integer, v_min));
  v_n   := v_min + floor(random() * (v_max - v_min + 1))::integer;

  select h.character_id into v_char
    from public.player_heroes h where h.player_id = p.id
   order by random() limit 1;

  update public.player_heroes set shards = shards + v_n
   where player_id = p.id and character_id = v_char;
  update public.players set daily_chest_on = public._ist_today() where id = p.id;

  select name into v_name from public.character_defs where id = v_char;
  return jsonb_build_object('character', v_char, 'shards', v_n,
                            'text', format('+%s %s shards!', v_n, v_name));
end $$;

/** Spend shards to raise a hero by one star. */
create function public.star_up_hero(p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p      public.players;
  h      public.player_heroes;
  v_cfg  jsonb := public._cfg('stars');
  v_need integer;
  v_up   text;
  v_name text;
begin
  p := public._me();
  perform public._require_linked(p);

  select * into h from public.player_heroes
   where player_id = p.id and character_id = p_character
   for update;
  if not found then raise exception 'Unlock this character first.'; end if;
  if h.stars >= coalesce((v_cfg ->> 'max')::integer, 5) then
    raise exception 'This hero already has max stars.';
  end if;

  v_need := (v_cfg -> 'shards_to_reach' ->> (h.stars + 1)::text)::integer;
  if v_need is null then raise exception 'Star costs are missing from the config.'; end if;
  if h.shards < v_need then
    raise exception 'Need % more shards.', v_need - h.shards;
  end if;

  update public.player_heroes
     set stars = stars + 1, shards = shards - v_need
   where player_id = p.id and character_id = p_character;

  -- 3★ / 5★ upgrade the ability: tell the group
  v_up := public._cfg('star_abilities') -> p_character -> (h.stars + 1)::text ->> 'label';
  if v_up is not null then
    select name into v_name from public.character_defs where id = p_character;
    insert into public.feed (kind, actor_id, text, involves_bot, meta)
    values ('star_up', p.id,
            case when p_character = p.character_id
                 then format('%s reached %s★: %s! ⭐', v_name, h.stars + 1, v_up)
                 else format('%s raised %s to %s★: %s! ⭐', public._hero_name(p.id), v_name, h.stars + 1, v_up)
            end,
            p.is_bot,
            jsonb_build_object('character', p_character, 'stars', h.stars + 1));
  end if;

  return public.get_characters();
end $$;

/** Open one of your unopened gear chests. */
create function public.open_chest(p_chest uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p  public.players;
  ch public.player_chests;
  g  public.player_gear;
begin
  p := public._me();
  perform public._require_linked(p);
  select * into ch from public.player_chests
   where id = p_chest and player_id = p.id and opened_at is null
   for update;
  if not found then raise exception 'Chest not found.'; end if;

  g := public._make_gear(p.id, ch.kind || '_chest');
  update public.player_chests set opened_at = now(), result = to_jsonb(g) - 'player_id' where id = ch.id;
  return to_jsonb(g) - 'player_id';
end $$;

/** Put a gear piece on a hero (p_character null = take it off). One weapon + one armour per hero. */
create function public.equip_gear(p_gear uuid, p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p public.players;
  g public.player_gear;
begin
  p := public._me();
  perform public._require_linked(p);
  select * into g from public.player_gear where id = p_gear and player_id = p.id for update;
  if not found then raise exception 'Gear not found.'; end if;

  if p_character is null then
    update public.player_gear set equipped_on = null where id = g.id;
    return public.get_characters();
  end if;

  if not exists (select 1 from public.player_heroes where player_id = p.id and character_id = p_character) then
    raise exception 'Unlock this character first.';
  end if;
  -- whatever that hero wore in this slot goes back to the bag
  update public.player_gear set equipped_on = null
   where player_id = p.id and equipped_on = p_character and slot = g.slot and id <> g.id;
  update public.player_gear set equipped_on = p_character where id = g.id;
  return public.get_characters();
end $$;

/** Upgrade a gear piece one level with gold (instant). */
create function public.upgrade_gear(p_gear uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p      public.players;
  g      public.player_gear;
  v_gear jsonb := public._cfg('gear');
  v_cost integer;
begin
  p := public._me();
  perform public._require_linked(p);
  select * into g from public.player_gear where id = p_gear and player_id = p.id for update;
  if not found then raise exception 'Gear not found.'; end if;
  if g.level >= coalesce((v_gear ->> 'max_level')::integer, 5) then
    raise exception 'This gear is at max level.';
  end if;

  v_cost := (v_gear -> 'rarities' -> g.rarity -> 'upgrade_cost' ->> (g.level - 1))::integer;
  if v_cost is null then raise exception 'Gear upgrade costs are missing from the config.'; end if;

  perform public._apply_gold(p.id, -v_cost, 'gear_upgrade', g.id,
                             jsonb_build_object('rarity', g.rarity, 'to_level', g.level + 1));
  update public.player_gear set level = level + 1 where id = g.id;
  return public.get_characters();
end $$;

/** Choose a skin (null = automatic). Only skins available right now. */
create function public.set_hero_skin(p_character text, p_skin text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players;
begin
  p := public._me();
  perform public._require_linked(p);
  if not exists (select 1 from public.player_heroes where player_id = p.id and character_id = p_character) then
    raise exception 'Unlock this character first.';
  end if;
  if p_skin is not null and not (p_skin = any(public._skins_available(p.id, p_character))) then
    raise exception 'That skin is not available right now.';
  end if;
  update public.player_heroes set skin = p_skin
   where player_id = p.id and character_id = p_character;
  return public.get_characters();
end $$;

/** The skin every visible hero is wearing (only non-default ones), for the map, village and top bar. */
create function public.hero_skins()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_admin boolean := public.is_admin();
begin
  if not public.is_allowed() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('player_id', x.player_id, 'character_id', x.character_id, 'skin', x.skin))
      from (select h.player_id, h.character_id,
                   public._effective_skin(h.player_id, h.character_id, h.skin) as skin
              from public.player_heroes h
              join public.players pl on pl.id = h.player_id
             where not pl.is_bot or v_admin) x
     where x.skin <> 'default'), '[]'::jsonb);
end $$;

-- -----------------------------------------------------------------------------
-- 5. Admin RPCs (Dev tools)
-- -----------------------------------------------------------------------------
create function public.admin_set_config(p_key text, p_value jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'The value must be a JSON object.';
  end if;
  update public.hero_progression_config set value = p_value, updated_at = now() where key = p_key;
  if not found then raise exception 'Unknown config key %.', p_key; end if;
end $$;

create function public.admin_set_birthday(p_email text, p_birthday date)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  update public.allowed_emails set birthday = p_birthday where email = lower(btrim(p_email));
  if not found then raise exception 'That email is not on the allowlist.'; end if;
end $$;

/** Test tool: make a player the weekly champion for 7 days (null = nobody). The real weekly job comes in Phase 5. */
create function public.admin_set_champion(p_player uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_player is not null and not exists (select 1 from public.players where id = p_player) then
    raise exception 'Player not found.';
  end if;
  update public.game_settings
     set champion_player_id = p_player,
         champion_until     = case when p_player is null then null else now() + interval '7 days' end,
         updated_at         = now();
end $$;

/** Test tool: give every hero a player owns some shards. */
create function public.admin_give_shards(p_player uuid, p_amount integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  perform public._require_admin();
  if p_amount is null or p_amount <= 0 or p_amount > 1000 then
    raise exception 'Amount must be between 1 and 1000.';
  end if;
  update public.player_heroes set shards = shards + p_amount where player_id = p_player;
  get diagnostics n = row_count;
  return n;
end $$;

/** Test tool: give a player an unopened gear chest. */
create function public.admin_give_chest(p_player uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if not exists (select 1 from public.players where id = p_player) then
    raise exception 'Player not found.';
  end if;
  insert into public.player_chests (player_id, kind, source) values (p_player, 'raid', 'admin');
end $$;

-- -----------------------------------------------------------------------------
-- 6. Row level security
-- -----------------------------------------------------------------------------
alter table public.hero_progression_config enable row level security;
alter table public.player_gear             enable row level security;
alter table public.player_chests           enable row level security;

create policy "members read progression config" on public.hero_progression_config
  for select to authenticated using (public.is_allowed());
create policy "members read gear (bots: admin only)" on public.player_gear
  for select to authenticated
  using (public.is_allowed() and exists (
    select 1 from public.players p
    where p.id = player_gear.player_id and (not p.is_bot or public.is_admin())));
create policy "read own chests" on public.player_chests
  for select to authenticated
  using (public.is_allowed() and (player_id = auth.uid() or public.is_admin()));

revoke all on public.hero_progression_config, public.player_gear, public.player_chests from anon;
revoke insert, update, delete, truncate
  on public.hero_progression_config, public.player_gear, public.player_chests
  from authenticated;
grant select on public.hero_progression_config, public.player_gear, public.player_chests to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Function permissions
-- -----------------------------------------------------------------------------
revoke all on function
  public._cfg(text),
  public._ist_today(),
  public._md_in_window(text, text, text),
  public._bond_level(integer),
  public._skins_available(uuid, text),
  public._effective_skin(uuid, text, text),
  public._make_gear(uuid, text),
  public._hero_name(uuid)
from public, anon, authenticated;

revoke all on function
  public.claim_daily_chest(),
  public.star_up_hero(text),
  public.open_chest(uuid),
  public.equip_gear(uuid, text),
  public.upgrade_gear(uuid),
  public.set_hero_skin(text, text),
  public.hero_skins(),
  public.admin_set_config(text, jsonb),
  public.admin_set_birthday(text, date),
  public.admin_set_champion(uuid),
  public.admin_give_shards(uuid, integer),
  public.admin_give_chest(uuid)
from public, anon;

grant execute on function
  public.claim_daily_chest(),
  public.star_up_hero(text),
  public.open_chest(uuid),
  public.equip_gear(uuid, text),
  public.upgrade_gear(uuid),
  public.set_hero_skin(text, text),
  public.hero_skins(),
  public.admin_set_config(text, jsonb),
  public.admin_set_birthday(text, date),
  public.admin_set_champion(uuid),
  public.admin_give_shards(uuid, integer),
  public.admin_give_chest(uuid)
to authenticated;

commit;
