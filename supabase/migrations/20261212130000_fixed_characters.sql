-- =============================================================================
-- Gang Clash — Phase 1b: six fixed characters (replaces selfie onboarding)
--
-- Run AFTER 20261212120000_gang_clash_reset_phase1.sql.
--
--   * character_defs: the 6 characters + all balance numbers (tweak here)
--   * character_unlock_tiers: price / Town Hall needed for the 2nd..6th unlock
--   * hero_level_defs: gold + time to level a hero (levels 1..10)
--   * Hero Hall building (slot 5): its level is the max hero level,
--     and it is capped at Town Hall + 2
--   * admin links each allowlisted Gmail to exactly one character
--   * every player owns their own character free; unlocking a friend's
--     character pays that friend 20% and posts to the feed
--   * hero upgrades use a builder
--   * selfie onboarding removed (save_hero, hero_* columns, hero-faces policies)
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.players') is null then
    raise exception 'Run 20261212120000_gang_clash_reset_phase1.sql first.';
  end if;
  if to_regclass('public.character_defs') is not null then
    raise exception 'public.character_defs already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Remove the selfie onboarding
-- -----------------------------------------------------------------------------
drop function public.save_hero(text, text);
drop function public.admin_set_hero_role(uuid, text);

drop policy if exists "hero faces: members can view" on storage.objects;
drop policy if exists "hero faces: upload own"       on storage.objects;
drop policy if exists "hero faces: replace own"      on storage.objects;
-- The (now unused) hero-faces bucket stays; delete it from the dashboard.

alter table public.players
  drop column hero_role,
  drop column hero_face_path,
  drop column face_updated_at,
  drop column onboarded_at;

-- -----------------------------------------------------------------------------
-- 2. Balance tables (all tweakable later with plain UPDATEs)
-- -----------------------------------------------------------------------------
create table public.character_defs (
  id            text primary key,                 -- also the art file name
  name          text not null unique,
  role          text not null check (role in ('warrior','tank','archer','rogue','mage','healer')),
  color         text not null,                    -- card / UI colour
  sort          smallint not null,
  hp            integer not null,
  dps           integer not null,                 -- damage per second (0 = does not attack)
  heal_per_sec  integer not null default 0,
  heal_range_tiles numeric(4,1) not null default 0,
  range_tiles   numeric(4,1) not null default 0,  -- 0 = melee
  splash_tiles  numeric(4,1) not null default 0,
  speed         text not null check (speed in ('slow','medium','fast')),
  target_pref   text not null check (target_pref in ('nearest','defenses','gold','groups','allies')),
  ability_name  text not null,
  ability_desc  text not null,
  ability       jsonb not null,                   -- numbers for the Phase 3 battle engine
  growth_pct    smallint not null default 8,      -- stats + ability grow this % per level
  art_path      text not null
);

insert into public.character_defs
  (id, name, role, color, sort, hp, dps, heal_per_sec, heal_range_tiles, range_tiles, splash_tiles,
   speed, target_pref, ability_name, ability_desc, ability, art_path)
values
  ('hemanshu', 'Hemanshu', 'warrior', '#dc2626', 1,  900, 90,  0, 0, 0,   0,   'medium', 'nearest',
   'Rage Slash', '600 damage to one target, and all allies within 3 tiles deal +30% damage for 5s.',
   '{"damage":600,"buff_pct":30,"buff_radius_tiles":3,"buff_seconds":5}',
   '/assets/characters/hemanshu.webp'),
  ('shailendra', 'Shailendra', 'tank', '#2563eb', 2, 1800, 35, 0, 0, 0,   0,   'slow',   'defenses',
   'Iron Wall', 'All defenses within 6 tiles must target him for 6s, and he takes 50% less damage.',
   '{"taunt_radius_tiles":6,"seconds":6,"damage_reduction_pct":50}',
   '/assets/characters/shailendra.webp'),
  ('aarya', 'Aarya', 'archer', '#7c3aed', 3,  550, 70,  0, 0, 5,   0,   'medium', 'nearest',
   'Arrow Rain', '250 damage to up to 5 buildings within 6 tiles.',
   '{"damage":250,"max_targets":5,"radius_tiles":6}',
   '/assets/characters/aarya.webp'),
  ('subhash', 'Subhash', 'rogue', '#334155', 4,  600, 75,  0, 0, 0,   0,   'fast',   'gold',
   'Gold Heist', 'Dashes to the nearest gold building, is untargetable for 3s, and that building drops +20% loot.',
   '{"untargetable_seconds":3,"loot_bonus_pct":20}',
   '/assets/characters/subhash.webp'),
  ('nirmal', 'Nirmal', 'mage', '#1d4ed8', 5,  600, 60,  0, 0, 3,   1.5, 'medium', 'groups',
   'Meteor', 'After a 1s warning circle, 450 splash damage in a 2-tile radius.',
   '{"damage":450,"radius_tiles":2,"delay_seconds":1}',
   '/assets/characters/nirmal.webp'),
  ('kanishka', 'Kanishka', 'healer', '#16a34a', 6,  800,  0, 60, 4, 0,   0,   'medium', 'allies',
   'Healing Bloom', 'Heals all allies within 4 tiles for a total of 800 HP over 5s.',
   '{"heal_total":800,"radius_tiles":4,"seconds":5}',
   '/assets/characters/kanishka.webp');

-- 2nd..6th unlock (in any order). The friend who owns the character gets royalty_pct.
create table public.character_unlock_tiers (
  nth          smallint primary key check (nth between 2 and 6),
  gold         integer not null,
  required_th  smallint not null,
  royalty_pct  smallint not null default 20
);
insert into public.character_unlock_tiers (nth, gold, required_th) values
  (2,   500, 2), (3,  1500, 3), (4,  3000, 4), (5,  6000, 5), (6, 12000, 6);

-- Cost to reach each hero level (level 1 is free)
create table public.hero_level_defs (
  level          smallint primary key check (level between 1 and 10),
  cost           integer not null,
  build_seconds  integer not null
);
insert into public.hero_level_defs (level, cost, build_seconds) values
  (1, 0, 0), (2, 400, 120), (3, 1000, 600), (4, 2500, 1800), (5, 5000, 3600),
  (6, 9000, 7200), (7, 15000, 14400), (8, 25000, 28800), (9, 40000, 43200), (10, 60000, 86400);

-- Hero Hall: level = max hero level; capped at Town Hall + 2 (required_th = level - 2)
insert into public.building_defs
  (type, level, cost, build_seconds, required_th, hp, gold_per_hour, mine_cap, storage_cap, protect_pct, damage, range_tiles)
values
  ('hero_hall',  1,      0,     0, 1,  700, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  2,    800,   120, 1,  780, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  3,   2000,   600, 1,  860, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  4,   4500,  1800, 2,  950, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  5,   9000,  3600, 3, 1050, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  6,  16000,  7200, 4, 1160, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  7,  28000, 14400, 5, 1280, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  8,  45000, 28800, 6, 1410, 0, 0, 0, 0, 0, 0),
  ('hero_hall',  9,  70000, 43200, 7, 1550, 0, 0, 0, 0, 0, 0),
  ('hero_hall', 10, 100000, 86400, 8, 1700, 0, 0, 0, 0, 0, 0);

insert into public.village_slots (slot, building_type, unlock_th, grid_x, grid_y, size)
values (5, 'hero_hall', 1, 2, 10, 3);

-- Every existing village gets a level-1 Hero Hall
insert into public.buildings (player_id, slot, type, level)
select id, 5, 'hero_hall', 1 from public.players
on conflict (player_id, slot) do nothing;

-- -----------------------------------------------------------------------------
-- 3. Who is which character
-- -----------------------------------------------------------------------------
alter table public.allowed_emails
  add column character_id text unique references public.character_defs(id);

alter table public.players
  add column character_id text unique references public.character_defs(id);

create table public.player_heroes (
  player_id           uuid not null references public.players(id) on delete cascade,
  character_id        text not null references public.character_defs(id),
  level               smallint not null default 1 check (level between 1 and 10),
  source              text not null check (source in ('own', 'unlock')),
  unlocked_at         timestamptz not null default now(),
  upgrade_started_at  timestamptz,
  upgrade_ends_at     timestamptz,
  primary key (player_id, character_id),
  check ((upgrade_started_at is null) = (upgrade_ends_at is null))
);

create table public.feed (
  id            bigint generated always as identity primary key,
  kind          text not null,
  actor_id      uuid references public.players(id) on delete cascade,
  subject_id    uuid references public.players(id) on delete set null,
  text          text not null,
  involves_bot  boolean not null default false,
  meta          jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index feed_created_idx on public.feed (created_at desc);

-- -----------------------------------------------------------------------------
-- 4. Internal helpers
-- -----------------------------------------------------------------------------
create function public._busy_builders(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select ((select count(*) from public.buildings
            where player_id = p_player and upgrade_ends_at is not null)
        + (select count(*) from public.player_heroes
            where player_id = p_player and upgrade_ends_at is not null))::integer
$$;

create function public._hero_hall_level(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce((select level from public.buildings
                    where player_id = p_player and type = 'hero_hall'), 0)::integer
$$;

/** Stat at a hero level: base × (100 + growth × (level − 1)) / 100, rounded down. */
create function public.hero_stat(p_base integer, p_level integer, p_growth_pct integer default 8)
returns integer
language sql immutable set search_path = ''
as $$ select (p_base * (100 + p_growth_pct * (p_level - 1)) / 100)::integer $$;

/** Make p_character this player's own character (free, level 1). */
create function public._set_player_character(p_player uuid, p_character text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- a test bot that was borrowing this character gives it up
  update public.players set character_id = null
   where character_id = p_character and id <> p_player and is_bot;
  update public.players set character_id = p_character where id = p_player;
  insert into public.player_heroes (player_id, character_id, level, source)
  values (p_player, p_character, 1, 'own')
  on conflict (player_id, character_id) do nothing;
end $$;

create function public._require_linked(p public.players)
returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p.character_id is null then
    raise exception 'Your account is not linked to a character yet. Ask Hemanshu to link it.'
      using errcode = '42501';
  end if;
end $$;

-- Timers now cover heroes too
create or replace function public._finish_due(p_player uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare r record; n integer := 0; v_heroes integer;
begin
  for r in
    select id, type, level, upgrade_ends_at
    from public.buildings
    where player_id = p_player and upgrade_ends_at <= now()
    order by upgrade_ends_at
    for update
  loop
    update public.buildings
       set level = r.level + 1,
           upgrade_started_at = null,
           upgrade_ends_at = null,
           last_collected_at = case when r.type = 'gold_mine' then r.upgrade_ends_at
                                    else last_collected_at end
     where id = r.id;
    if r.type = 'town_hall' then
      update public.players set town_hall_level = r.level + 1 where id = p_player;
    end if;
    n := n + 1;
  end loop;

  update public.player_heroes
     set level = level + 1, upgrade_started_at = null, upgrade_ends_at = null
   where player_id = p_player and upgrade_ends_at <= now();
  get diagnostics v_heroes = row_count;
  n := n + v_heroes;

  perform public._sync_slots(p_player);
  return n;
end $$;

create or replace function public._village_json(p_player uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'server_now',    now(),
    'player',        to_jsonb(p),
    'capacity',      public._gold_capacity(p.id),
    'builders',      public._builders_total(p.town_hall_level),
    'busy_builders', public._busy_builders(p.id),
    'buildings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'slot', b.slot, 'type', b.type, 'level', b.level,
        'upgrade_started_at', b.upgrade_started_at,
        'upgrade_ends_at', b.upgrade_ends_at,
        'last_collected_at', b.last_collected_at,
        'mine_available', public._mine_available(b),
        'grid_x', s.grid_x, 'grid_y', s.grid_y, 'size', s.size,
        'current', (select to_jsonb(d) from public.building_defs d
                     where d.type = b.type and d.level = b.level),
        'next',    (select to_jsonb(d) from public.building_defs d
                     where d.type = b.type and d.level = b.level + 1),
        'max_level', (select max(d.level) from public.building_defs d where d.type = b.type)
      ) order by b.slot)
      from public.buildings b
      join public.village_slots s on s.slot = b.slot
      where b.player_id = p.id
    ), '[]'::jsonb)
  )
  from public.players p
  where p.id = p_player
$$;

/** Unlock p_character for p_player (used by the player and by admin test bots). */
create function public._unlock_character(p_player uuid, p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p       public.players;
  c       public.character_defs;
  t       public.character_unlock_tiers;
  owner   public.players;
  v_nth   integer;
  v_roy   integer := 0;
  v_actor text;
  v_text  text;
begin
  select * into p from public.players where id = p_player for update;
  select * into c from public.character_defs where id = p_character;
  if not found then raise exception 'Unknown character.'; end if;
  if exists (select 1 from public.player_heroes where player_id = p.id and character_id = c.id) then
    raise exception 'You already have %.', c.name;
  end if;

  v_nth := (select count(*) from public.player_heroes where player_id = p.id) + 1;
  select * into t from public.character_unlock_tiers where nth = v_nth;
  if not found then raise exception 'Nothing left to unlock.'; end if;
  if p.town_hall_level < t.required_th then
    raise exception 'Your next unlock needs Town Hall level %.', t.required_th;
  end if;

  perform public._apply_gold(p.id, -t.gold, 'character_unlock', null,
                             jsonb_build_object('character', c.id, 'nth', v_nth));

  select * into owner from public.players where character_id = c.id and id <> p.id;
  if found then
    v_roy := (t.gold * t.royalty_pct / 100)::integer;
    if v_roy > 0 then
      perform public._apply_gold(owner.id, v_roy, 'unlock_royalty', null,
                                 jsonb_build_object('character', c.id, 'by', p.id));
    end if;
  end if;

  insert into public.player_heroes (player_id, character_id, level, source)
  values (p.id, c.id, 1, 'unlock');

  v_actor := coalesce((select name from public.character_defs where id = p.character_id), p.display_name);
  v_text  := v_actor || ' unlocked ' || c.name || '!';
  if owner.id is not null and v_roy > 0 then
    v_text := v_text || ' ' || c.name || ' earned ' || v_roy || ' gold 💚';
  end if;
  insert into public.feed (kind, actor_id, subject_id, text, involves_bot, meta)
  values ('unlock', p.id, owner.id, v_text,
          p.is_bot or coalesce(owner.is_bot, false),
          jsonb_build_object('character', c.id, 'gold', t.gold, 'royalty', v_roy));

  return jsonb_build_object('character', c.id, 'paid', t.gold, 'royalty', v_roy,
                            'owner_paid', owner.id is not null and v_roy > 0, 'text', v_text);
end $$;

-- -----------------------------------------------------------------------------
-- 5. Player RPCs (replace onboarding checks with the "linked" check)
-- -----------------------------------------------------------------------------
create or replace function public.get_my_village()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  return public._village_json(p.id);
end $$;

create or replace function public.collect_gold(p_building uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p public.players;
  b public.buildings;
  d public.building_defs;
  v_avail bigint; v_room bigint; v_gain bigint; v_left bigint; v_gold bigint;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);

  select * into b from public.buildings
   where id = p_building and player_id = p.id
   for update;
  if not found then raise exception 'Building not found.'; end if;
  if b.type <> 'gold_mine' then raise exception 'Only gold mines can be collected.'; end if;

  select * into d from public.building_defs where type = b.type and level = b.level;
  v_avail := public._mine_available(b);
  select gold into v_gold from public.players where id = p.id;
  v_room := greatest(0, public._gold_capacity(p.id) - v_gold);
  v_gain := least(v_avail, v_room);
  v_left := v_avail - v_gain;

  if v_gain > 0 then
    perform public._apply_gold(p.id, v_gain, 'mine_collect', b.id);
  end if;
  if v_avail > 0 then
    update public.buildings
       set last_collected_at = now()
             - make_interval(secs => (v_left * 3600.0 / d.gold_per_hour)::double precision)
     where id = b.id;
  end if;

  return jsonb_build_object(
    'gained', v_gain,
    'left_in_mine', v_left,
    'storage_full', v_left > 0,
    'village', public._village_json(p.id));
end $$;

create or replace function public.start_upgrade(p_building uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p  public.players;
  b  public.buildings;
  nd public.building_defs;
  v_avail bigint; v_room bigint; v_gain bigint;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id;

  select * into b from public.buildings
   where id = p_building and player_id = p.id
   for update;
  if not found then raise exception 'Building not found.'; end if;
  if b.upgrade_ends_at is not null then raise exception 'This building is already upgrading.'; end if;

  select * into nd from public.building_defs where type = b.type and level = b.level + 1;
  if not found then raise exception 'This building is already at max level.'; end if;
  if p.town_hall_level < nd.required_th then
    raise exception 'Needs Town Hall level %.', nd.required_th;
  end if;
  if public._busy_builders(p.id) >= public._builders_total(p.town_hall_level) then
    raise exception 'All builders are busy.';
  end if;

  if b.type = 'gold_mine' and b.level >= 1 then
    v_avail := public._mine_available(b);
    v_room  := greatest(0, public._gold_capacity(p.id) - p.gold);
    v_gain  := least(v_avail, v_room);
    if v_gain > 0 then
      perform public._apply_gold(p.id, v_gain, 'mine_collect', b.id);
    end if;
  end if;

  perform public._apply_gold(
    p.id, -nd.cost, 'upgrade', b.id,
    jsonb_build_object('type', b.type, 'to_level', nd.level));

  update public.buildings
     set upgrade_started_at = now(),
         upgrade_ends_at    = now() + make_interval(secs => nd.build_seconds),
         last_collected_at  = now()
   where id = b.id;

  return public._village_json(p.id);
end $$;

/** Everything the Characters screen needs. */
create function public.get_characters()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p public.players;
  v_admin boolean := public.is_admin();
  v_owned integer;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id;
  v_owned := (select count(*) from public.player_heroes where player_id = p.id);

  return jsonb_build_object(
    'server_now', now(),
    'gold', p.gold,
    'town_hall_level', p.town_hall_level,
    'hero_hall_level', public._hero_hall_level(p.id),
    'builders', public._builders_total(p.town_hall_level),
    'busy_builders', public._busy_builders(p.id),
    'my_character', p.character_id,
    'next_unlock', (select to_jsonb(t) from public.character_unlock_tiers t where t.nth = v_owned + 1),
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
                     where o.character_id = c.id and (not o.is_bot or v_admin))
        ) order by c.sort)
      from public.character_defs c
      left join public.player_heroes h on h.player_id = p.id and h.character_id = c.id
    ));
end $$;

create function public.unlock_character(p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  return public._unlock_character(p.id, p_character);
end $$;

create function public.upgrade_hero(p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p public.players;
  h public.player_heroes;
  l public.hero_level_defs;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id;

  select * into h from public.player_heroes
   where player_id = p.id and character_id = p_character
   for update;
  if not found then raise exception 'Unlock this character first.'; end if;
  if h.upgrade_ends_at is not null then raise exception 'This hero is already training.'; end if;

  select * into l from public.hero_level_defs where level = h.level + 1;
  if not found then raise exception 'This hero is at max level.'; end if;
  if l.level > public._hero_hall_level(p.id) then
    raise exception 'Upgrade your Hero Hall to level % first.', l.level;
  end if;
  if public._busy_builders(p.id) >= public._builders_total(p.town_hall_level) then
    raise exception 'All builders are busy.';
  end if;

  perform public._apply_gold(p.id, -l.cost, 'hero_upgrade', null,
                             jsonb_build_object('character', p_character, 'to_level', l.level));

  update public.player_heroes
     set upgrade_started_at = now(),
         upgrade_ends_at    = now() + make_interval(secs => l.build_seconds)
   where player_id = p.id and character_id = p_character;

  return public.get_characters();
end $$;

-- -----------------------------------------------------------------------------
-- 6. Admin RPCs
-- -----------------------------------------------------------------------------
/** Link an allowlisted email to a character (p_character null = unlink). */
create function public.admin_link_character(p_email text, p_character text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email  text := lower(btrim(p_email));
  v_holder text;
  v_player uuid;
begin
  perform public._require_admin();
  if not exists (select 1 from public.allowed_emails where email = v_email) then
    raise exception 'That email is not on the allowlist.';
  end if;

  select u.id into v_player
    from auth.users u join public.players pl on pl.id = u.id
   where lower(u.email) = v_email;

  if p_character is null then
    update public.allowed_emails set character_id = null where email = v_email;
    if v_player is not null then
      update public.players set character_id = null where id = v_player;
    end if;
    return;
  end if;

  if not exists (select 1 from public.character_defs where id = p_character) then
    raise exception 'Unknown character.';
  end if;
  select email into v_holder from public.allowed_emails
   where character_id = p_character and email <> v_email;
  if v_holder is not null then
    raise exception '% is already linked to %. Unlink them first.', p_character, v_holder;
  end if;

  update public.allowed_emails set character_id = p_character where email = v_email;
  if v_player is not null then
    perform public._set_player_character(v_player, p_character);
  end if;
end $$;

create or replace function public.admin_finish_all_timers()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare r record; n integer := 0;
begin
  perform public._require_admin();
  update public.buildings     set upgrade_ends_at = now() where upgrade_ends_at > now();
  update public.player_heroes set upgrade_ends_at = now() where upgrade_ends_at > now();
  for r in
    select player_id from public.buildings where upgrade_ends_at is not null
    union
    select player_id from public.player_heroes where upgrade_ends_at is not null
  loop
    perform public._finish_due(r.player_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Bots borrow a character nobody is linked to, so you can test unlocks + royalties
create or replace function public.admin_add_test_bot()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id   uuid := gen_random_uuid();
  v_n    integer;
  v_th   integer := 1 + floor(random() * 5)::integer;     -- Town Hall 1..5
  v_char text;
begin
  perform public._require_admin();

  select c.id into v_char
    from public.character_defs c
   where not exists (select 1 from public.allowed_emails a where a.character_id = c.id)
     and not exists (select 1 from public.players pl where pl.character_id = c.id)
   order by c.sort
   limit 1;
  if v_char is null then
    raise exception 'Every character is already taken, so a bot has nobody to play.';
  end if;

  select coalesce(max((regexp_match(display_name, '^Test Bot ([0-9]+)$'))[1]::integer), 0) + 1
    into v_n
    from public.players where is_bot;

  perform public._create_player(v_id, 'Test Bot ' || v_n, true);

  update public.players
     set trophies = floor(random() * 400)::integer,
         town_hall_level = v_th
   where id = v_id;
  perform public._sync_slots(v_id);
  update public.buildings b
     set level = case
                   when b.type = 'town_hall' then v_th
                   else greatest(1, least(v_th + 1 - floor(random() * 2)::integer,
                         (select max(d.level) from public.building_defs d where d.type = b.type),
                         (select max(d.level) from public.building_defs d
                           where d.type = b.type and d.required_th <= v_th)))
                 end,
         last_collected_at = now() - interval '2 hours'
   where b.player_id = v_id;

  perform public._set_player_character(v_id, v_char);
  update public.player_heroes
     set level = greatest(1, least(public._hero_hall_level(v_id), 1 + floor(random() * 3)::integer))
   where player_id = v_id;

  -- bots get spare gold so they can unlock characters in tests
  perform public._apply_gold(v_id, 20000, 'admin_grant', null, jsonb_build_object('bot', true));
  return v_id;
end $$;

/** Dev tool: make a test bot unlock a character (tests royalties + feed). */
create function public.admin_bot_unlock(p_bot uuid, p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if not exists (select 1 from public.players where id = p_bot and is_bot) then
    raise exception 'Test bot not found.';
  end if;
  return public._unlock_character(p_bot, p_character);
end $$;

-- -----------------------------------------------------------------------------
-- 7. Login: link the new player to their character
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(new.email));
  v_name  text;
  v_char  text;
begin
  select display_name, character_id into v_name, v_char
    from public.allowed_emails where email = v_email;
  if not found then
    return new;
  end if;
  perform public._create_player(
    new.id,
    coalesce(nullif(btrim(v_name), ''),
             nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
             split_part(v_email, '@', 1)),
    false);
  if v_char is not null then
    perform public._set_player_character(new.id, v_char);
  end if;
  return new;
end $$;

-- The admin named Hemanshu is linked to Hemanshu automatically (if found)
do $$
declare v_email text; v_player uuid;
begin
  select email into v_email from public.allowed_emails
   where is_admin and display_name ilike 'hemanshu%'
   order by created_at limit 1;
  if v_email is not null then
    update public.allowed_emails set character_id = 'hemanshu' where email = v_email;
    select u.id into v_player from auth.users u
      join public.players pl on pl.id = u.id
     where lower(u.email) = v_email;
    if v_player is not null then
      perform public._set_player_character(v_player, 'hemanshu');
    end if;
  end if;
end $$;

-- Test bots made before this migration borrow a free character too
do $$
declare r record; v_char text;
begin
  for r in select id from public.players where is_bot and character_id is null order by created_at loop
    select c.id into v_char
      from public.character_defs c
     where not exists (select 1 from public.allowed_emails a where a.character_id = c.id)
       and not exists (select 1 from public.players pl where pl.character_id = c.id)
     order by c.sort limit 1;
    exit when v_char is null;
    perform public._set_player_character(r.id, v_char);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 8. Row level security
-- -----------------------------------------------------------------------------
alter table public.character_defs          enable row level security;
alter table public.character_unlock_tiers  enable row level security;
alter table public.hero_level_defs         enable row level security;
alter table public.player_heroes           enable row level security;
alter table public.feed                    enable row level security;

create policy "members read characters" on public.character_defs
  for select to authenticated using (public.is_allowed());
create policy "members read unlock tiers" on public.character_unlock_tiers
  for select to authenticated using (public.is_allowed());
create policy "members read hero levels" on public.hero_level_defs
  for select to authenticated using (public.is_allowed());
create policy "members read heroes (bots: admin only)" on public.player_heroes
  for select to authenticated
  using (public.is_allowed() and exists (
    select 1 from public.players p
    where p.id = player_heroes.player_id and (not p.is_bot or public.is_admin())));
create policy "members read feed (bots: admin only)" on public.feed
  for select to authenticated
  using (public.is_allowed() and (not involves_bot or public.is_admin()));

revoke all on public.character_defs, public.character_unlock_tiers, public.hero_level_defs,
              public.player_heroes, public.feed
  from anon;
revoke insert, update, delete, truncate on public.character_defs, public.character_unlock_tiers,
              public.hero_level_defs, public.player_heroes, public.feed
  from authenticated;
grant select on public.character_defs, public.character_unlock_tiers, public.hero_level_defs,
                public.player_heroes, public.feed
  to authenticated;

-- -----------------------------------------------------------------------------
-- 9. Function permissions
-- -----------------------------------------------------------------------------
drop function public._require_onboarded(public.players);

revoke all on function
  public._busy_builders(uuid),
  public._hero_hall_level(uuid),
  public._set_player_character(uuid, text),
  public._require_linked(public.players),
  public._unlock_character(uuid, text)
from public, anon, authenticated;

grant execute on function public.hero_stat(integer, integer, integer) to authenticated;

revoke all on function
  public.get_characters(),
  public.unlock_character(text),
  public.upgrade_hero(text),
  public.admin_link_character(text, text),
  public.admin_bot_unlock(uuid, text)
from public, anon;

grant execute on function
  public.get_characters(),
  public.unlock_character(text),
  public.upgrade_hero(text),
  public.admin_link_character(text, text),
  public.admin_bot_unlock(uuid, text)
to authenticated;

commit;
