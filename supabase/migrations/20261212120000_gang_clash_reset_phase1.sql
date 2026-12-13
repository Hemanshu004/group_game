-- =============================================================================
-- Gang Clash — Phase 1: reset the old pet game + new foundation schema
--
-- Approved by the admin on 2026-12-12:
--   * drop 7 old tables:  pets, pet_sales, jobs, group_members, groups,
--                         profiles, transactions
--   * drop 24 old functions (listed in step 8)
--   * delete old test-bot login accounts (profiles.is_bot = true)
--   * replace the two auth.users triggers (on_auth_user_created / deleted)
--   * keep allowed_emails (+ rows) and hook_before_user_created (untouched)
--   * keep is_admin / is_allowed / my_email / admin_add_email /
--     admin_remove_email, rewritten to read allowed_emails only
--   * move the old group name into game_settings
--   * new private storage bucket hero-faces (old "creatures" bucket untouched)
--
-- Everything runs in ONE transaction. If any step fails, nothing changes.
-- Old objects are dropped by name WITHOUT cascade on purpose: if something
-- unexpected depends on them, this migration fails instead of silently
-- deleting more than was approved.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Safety checks: make sure this is the right project
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.allowed_emails') is null then
    raise exception 'public.allowed_emails is missing: is this the right Supabase project?';
  end if;
  if to_regprocedure('public.hook_before_user_created(jsonb)') is null then
    raise exception 'public.hook_before_user_created(jsonb) is missing: is this the right Supabase project?';
  end if;
  if to_regclass('public.players') is not null then
    raise exception 'public.players already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Keep the single private group's name (moves into game_settings)
-- -----------------------------------------------------------------------------
create table public.game_settings (
  id          boolean primary key default true check (id),   -- exactly one row
  group_name  text not null default 'Gang Clash',
  updated_at  timestamptz not null default now()
);

insert into public.game_settings (group_name)
select coalesce(
  (select nullif(btrim(name), '') from public.groups order by created_at limit 1),
  'Gang Clash'
);

-- -----------------------------------------------------------------------------
-- 2. Remember the old test-bot login accounts (deleted in step 9)
-- -----------------------------------------------------------------------------
create temporary table _old_bot_ids on commit drop as
  select id from public.profiles where is_bot is true;

-- -----------------------------------------------------------------------------
-- 3. Detach the old login triggers (recreated in step 14)
-- -----------------------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_deleted on auth.users;

-- -----------------------------------------------------------------------------
-- 4. Drop policies that would block the drops below:
--    * every policy on allowed_emails (recreated in step 13)
--    * any policy elsewhere (e.g. old storage policies) that mentions an old
--      table or old function
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  pat constant text :=
    '\m(pets|pet_sales|jobs|group_members|groups|profiles|transactions'
    '|admin_add_test_bots|admin_bot_buy|admin_delete_test_bots|admin_list_friends'
    '|admin_remove_member|admin_rename_group|buy_friend|buy_pet|can_see_user'
    '|collect_job|create_pet_for_member|enter_app|gen_invite_code'
    '|handle_deleted_user|handle_new_user|is_bot|is_group_member|job_spec'
    '|level_for_xp|remove_from_group|save_creature|shares_group_with|start_job'
    '|the_group_id)\M';
begin
  for r in
    select schemaname, tablename, policyname
    from pg_policies
    where not (schemaname = 'public' and tablename in
                ('pets','pet_sales','jobs','group_members','groups','profiles','transactions'))
      and (   (schemaname = 'public' and tablename = 'allowed_emails')
           or coalesce(qual, '') ~ pat
           or coalesce(with_check, '') ~ pat)
  loop
    raise notice 'Dropping policy "%" on %.%', r.policyname, r.schemaname, r.tablename;
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;

  -- 5. Unschedule old pg_cron jobs that call old functions (if pg_cron is on)
  if to_regclass('cron.job') is not null then
    for r in execute 'select jobid, jobname, command from cron.job' loop
      if r.command ~ pat then
        raise notice 'Unscheduling old cron job %', r.jobname;
        execute format('select cron.unschedule(%s::bigint)', r.jobid);
      end if;
    end loop;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 6. allowed_emails: drop its foreign keys (added_by pointed at old tables).
--    The column itself is kept and re-linked to auth.users in step 10.
-- -----------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'public.allowed_emails'::regclass and contype = 'f'
  loop
    execute format('alter table public.allowed_emails drop constraint %I', r.conname);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 7. Drop the 7 old tables (children first). No CASCADE on purpose.
-- -----------------------------------------------------------------------------
drop table public.pet_sales;
drop table public.jobs;
drop table public.pets;
drop table public.transactions;
drop table public.group_members;
drop table public.groups;
drop table public.profiles;

-- -----------------------------------------------------------------------------
-- 8. Drop the 24 old functions. No CASCADE on purpose.
-- -----------------------------------------------------------------------------
drop function public.admin_add_test_bots();
drop function public.admin_bot_buy(uuid, uuid);
drop function public.admin_delete_test_bots();
drop function public.admin_list_friends();
drop function public.admin_remove_member(uuid);
drop function public.admin_rename_group(text);
drop function public.buy_friend(uuid, integer);
drop function public.buy_pet(uuid, uuid, integer);
drop function public.can_see_user(uuid);
drop function public.collect_job(uuid);
drop function public.create_pet_for_member();
drop function public.enter_app();
drop function public.gen_invite_code();
drop function public.handle_deleted_user();
drop function public.handle_new_user();
drop function public.is_bot(uuid);
drop function public.is_group_member(uuid);
drop function public.job_spec(text);
drop function public.level_for_xp(integer);
drop function public.remove_from_group(uuid, text);
drop function public.save_creature(text, text, text);
drop function public.shares_group_with(uuid);
drop function public.start_job(uuid);
drop function public.the_group_id();

-- These two are kept by name but rebuilt (their return types may differ).
drop function public.admin_add_email(text, text);
drop function public.admin_remove_email(text);

-- -----------------------------------------------------------------------------
-- 9. Delete the old test-bot login accounts
-- -----------------------------------------------------------------------------
delete from auth.users where id in (select id from _old_bot_ids);

-- -----------------------------------------------------------------------------
-- 10. allowed_emails: normalise, make email unique, re-link added_by
-- -----------------------------------------------------------------------------
update public.allowed_emails
   set email = lower(btrim(email))
 where email <> lower(btrim(email));

update public.allowed_emails set is_admin = false where is_admin is null;
alter table public.allowed_emails alter column is_admin set default false;
alter table public.allowed_emails alter column is_admin set not null;

do $$
begin
  if not exists (
    select 1
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.allowed_emails'::regclass
      and i.indisunique and i.indnkeyatts = 1 and a.attname = 'email'
  ) then
    alter table public.allowed_emails add constraint allowed_emails_email_key unique (email);
  end if;
end $$;

update public.allowed_emails a
   set added_by = null
 where added_by is not null
   and not exists (select 1 from auth.users u where u.id = a.added_by);

alter table public.allowed_emails
  add constraint allowed_emails_added_by_fkey
  foreign key (added_by) references auth.users(id) on delete set null;

-- -----------------------------------------------------------------------------
-- 11. Kept helper functions, rewritten to depend on allowed_emails only
-- -----------------------------------------------------------------------------
create or replace function public.my_email()
returns text
language sql stable security definer set search_path = ''
as $$
  select lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
$$;

create or replace function public.is_allowed()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.allowed_emails where email = public.my_email())
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.allowed_emails where email = public.my_email() and is_admin
  )
$$;

-- -----------------------------------------------------------------------------
-- 12. Golden rule 7: the allowlist can never hold more than 6 emails
-- -----------------------------------------------------------------------------
create function public.allowed_emails_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.email := lower(btrim(new.email));
  if new.email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'That does not look like an email address.';
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('gang_clash_allowlist'));
    if (select count(*) from public.allowed_emails) >= 6 then
      raise exception 'The allowlist is full: Gang Clash is limited to 6 players.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

create trigger allowed_emails_guard
  before insert or update of email on public.allowed_emails
  for each row execute function public.allowed_emails_guard();

-- =============================================================================
-- NEW SCHEMA
-- =============================================================================

-- Players: one row per allowlisted human (id = auth.users.id) + admin test bots
create table public.players (
  id               uuid primary key,
  display_name     text not null check (char_length(display_name) between 1 and 40),
  is_bot           boolean not null default false,
  hero_role        text check (hero_role in ('healer','tank','archer','mage','warrior','rogue')),
  hero_face_path   text,
  face_updated_at  timestamptz,
  onboarded_at     timestamptz,
  gold             bigint  not null default 0 check (gold >= 0),
  trophies         integer not null default 0 check (trophies >= 0),
  weekly_trophies  integer not null default 0 check (weekly_trophies >= 0),
  town_hall_level  smallint not null default 1,
  map_spot         smallint not null unique check (map_spot between 1 and 6),
  created_at       timestamptz not null default now()
);

-- Fixed building slots (no drag and drop). Later phases add rows.
create table public.village_slots (
  slot           smallint primary key,
  building_type  text not null,
  unlock_th      smallint not null default 1,
  grid_x         smallint not null,
  grid_y         smallint not null,
  size           smallint not null
);

-- Building stats per level. The single source of truth for costs & timers.
create table public.building_defs (
  type           text not null,
  level          smallint not null check (level >= 1),
  cost           integer not null check (cost >= 0),
  build_seconds  integer not null check (build_seconds >= 0),
  required_th    smallint not null,
  hp             integer not null,
  gold_per_hour  integer not null default 0,
  mine_cap       integer not null default 0,
  storage_cap    integer not null default 0,
  protect_pct    smallint not null default 0,
  damage         integer not null default 0,
  range_tiles    smallint not null default 0,
  primary key (type, level)
);

create table public.buildings (
  id                  uuid primary key default gen_random_uuid(),
  player_id           uuid not null references public.players(id) on delete cascade,
  slot                smallint not null references public.village_slots(slot),
  type                text not null,
  level               smallint not null default 0 check (level >= 0),  -- 0 = empty plot
  upgrade_started_at  timestamptz,
  upgrade_ends_at     timestamptz,
  last_collected_at   timestamptz not null default now(),
  unique (player_id, slot),
  check ((upgrade_started_at is null) = (upgrade_ends_at is null))
);
create index buildings_upgrading_idx on public.buildings (upgrade_ends_at)
  where upgrade_ends_at is not null;

-- Every gold change writes one row here (golden rule 2)
create table public.transactions (
  id             bigint generated always as identity primary key,
  player_id      uuid not null references public.players(id) on delete cascade,
  amount         bigint not null,
  balance_after  bigint not null,
  reason         text not null,
  ref_id         uuid,
  meta           jsonb not null default '{}'::jsonb,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now()
);
create index transactions_player_idx on public.transactions (player_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Seed: slots (14 x 14 grid) and building stats
-- -----------------------------------------------------------------------------
insert into public.village_slots (slot, building_type, unlock_th, grid_x, grid_y, size) values
  (1, 'town_hall',  1, 5, 5, 4),
  (2, 'gold_mine',  1, 1, 6, 3),
  (3, 'cannon',     1, 6, 1, 3),
  (4, 'gold_vault', 1, 10, 6, 3);

-- Max level of a building is roughly Town Hall + 1 (required_th = level - 1).
insert into public.building_defs
  (type, level, cost, build_seconds, required_th, hp, gold_per_hour, mine_cap, storage_cap, protect_pct, damage, range_tiles)
values
  -- Town Hall: storage_cap = gold it can hold by itself
  ('town_hall', 1,      0,     0, 1, 1500, 0, 0,   1500, 0, 0, 0),
  ('town_hall', 2,   1000,   300, 1, 1800, 0, 0,   3000, 0, 0, 0),
  ('town_hall', 3,   4000,  1800, 2, 2200, 0, 0,   6000, 0, 0, 0),
  ('town_hall', 4,  12000,  7200, 3, 2700, 0, 0,  10000, 0, 0, 0),
  ('town_hall', 5,  30000, 14400, 4, 3300, 0, 0,  20000, 0, 0, 0),
  ('town_hall', 6,  60000, 28800, 5, 4000, 0, 0,  40000, 0, 0, 0),
  ('town_hall', 7, 120000, 43200, 6, 4800, 0, 0,  80000, 0, 0, 0),
  ('town_hall', 8, 200000, 86400, 7, 5800, 0, 0, 150000, 0, 0, 0),
  -- Gold Mine: gold_per_hour, mine_cap = how much it holds before you collect
  ('gold_mine', 1,    150,    10, 1, 400,  200,  1000, 0, 0, 0, 0),
  ('gold_mine', 2,    300,    60, 1, 450,  400,  2000, 0, 0, 0, 0),
  ('gold_mine', 3,    800,   300, 2, 500,  600,  3500, 0, 0, 0, 0),
  ('gold_mine', 4,   2000,  1200, 3, 560,  900,  5000, 0, 0, 0, 0),
  ('gold_mine', 5,   5000,  3600, 4, 620, 1200,  8000, 0, 0, 0, 0),
  ('gold_mine', 6,  10000,  7200, 5, 690, 1600, 12000, 0, 0, 0, 0),
  ('gold_mine', 7,  20000, 14400, 6, 760, 2000, 16000, 0, 0, 0, 0),
  ('gold_mine', 8,  40000, 28800, 7, 840, 2500, 20000, 0, 0, 0, 0),
  -- Gold Vault: storage_cap adds to your max gold, protect_pct used in Phase 3
  ('gold_vault', 1,   300,    10, 1,  600, 0, 0,   1500, 20, 0, 0),
  ('gold_vault', 2,   500,   120, 1,  700, 0, 0,   3000, 25, 0, 0),
  ('gold_vault', 3,  1200,   600, 2,  800, 0, 0,   6000, 30, 0, 0),
  ('gold_vault', 4,  3000,  1800, 3,  950, 0, 0,  12000, 35, 0, 0),
  ('gold_vault', 5,  7000,  5400, 4, 1100, 0, 0,  25000, 40, 0, 0),
  ('gold_vault', 6, 14000, 10800, 5, 1300, 0, 0,  50000, 45, 0, 0),
  ('gold_vault', 7, 28000, 21600, 6, 1500, 0, 0,  80000, 50, 0, 0),
  ('gold_vault', 8, 55000, 36000, 7, 1750, 0, 0, 120000, 55, 0, 0),
  -- Cannon: damage / range used by the Phase 3 battle engine
  ('cannon', 1,   250,    10, 1, 420, 0, 0, 0, 0,  9, 9),
  ('cannon', 2,   400,    60, 1, 470, 0, 0, 0, 0, 11, 9),
  ('cannon', 3,  1000,   300, 2, 520, 0, 0, 0, 0, 15, 9),
  ('cannon', 4,  2500,  1200, 3, 570, 0, 0, 0, 0, 19, 9),
  ('cannon', 5,  6000,  3600, 4, 620, 0, 0, 0, 0, 25, 9),
  ('cannon', 6, 12000,  7200, 5, 670, 0, 0, 0, 0, 31, 9),
  ('cannon', 7, 24000, 14400, 6, 730, 0, 0, 0, 0, 40, 9),
  ('cannon', 8, 45000, 28800, 7, 800, 0, 0, 0, 0, 48, 9);

-- =============================================================================
-- INTERNAL FUNCTIONS (not callable from the browser)
-- =============================================================================

-- Change a player's gold and log it. The only place gold is ever changed.
create function public._apply_gold(
  p_player uuid, p_amount bigint, p_reason text,
  p_ref uuid default null, p_meta jsonb default '{}'::jsonb
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare v_balance bigint;
begin
  update public.players
     set gold = gold + p_amount
   where id = p_player and gold + p_amount >= 0
  returning gold into v_balance;

  if v_balance is null then
    if not exists (select 1 from public.players where id = p_player) then
      raise exception 'Player not found.';
    end if;
    raise exception 'Not enough gold.';
  end if;

  insert into public.transactions (player_id, amount, balance_after, reason, ref_id, meta)
  values (p_player, p_amount, v_balance, p_reason, p_ref, coalesce(p_meta, '{}'::jsonb));

  return v_balance;
end $$;

-- Max gold a player can hold = Town Hall storage + all vaults
create function public._gold_capacity(p_player uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(d.storage_cap), 0)::bigint
  from public.buildings b
  join public.building_defs d on d.type = b.type and d.level = b.level
  where b.player_id = p_player and b.type in ('town_hall', 'gold_vault')
$$;

-- 1 builder, 2nd builder unlocks at Town Hall 4
create function public._builders_total(p_th integer)
returns integer
language sql immutable set search_path = ''
as $$ select case when p_th >= 4 then 2 else 1 end $$;

-- Gold waiting in a mine (0 while it is being upgraded)
create function public._mine_available(b public.buildings)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case
      when b.type <> 'gold_mine' or b.level < 1 or b.upgrade_ends_at is not null then 0
      else least(
        d.mine_cap,
        floor(d.gold_per_hour
              * greatest(0, extract(epoch from (now() - b.last_collected_at)))
              / 3600)
      )::bigint
    end
    from public.building_defs d
    where d.type = b.type and d.level = b.level
  ), 0)
$$;

-- Create empty plots for slots unlocked by the current Town Hall level
create function public._sync_slots(p_player uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.buildings (player_id, slot, type, level)
  select p.id, s.slot, s.building_type, 0
  from public.players p
  join public.village_slots s on s.unlock_th <= p.town_hall_level
  where p.id = p_player
  on conflict (player_id, slot) do nothing
$$;

-- Complete any upgrades whose timer has run out (server clock)
create function public._finish_due(p_player uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare r record; n integer := 0;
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
  if n > 0 then
    perform public._sync_slots(p_player);
  end if;
  return n;
end $$;

-- Everything the village screen needs, in one JSON object
create function public._village_json(p_player uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'server_now',    now(),
    'player',        to_jsonb(p),
    'capacity',      public._gold_capacity(p.id),
    'builders',      public._builders_total(p.town_hall_level),
    'busy_builders', (select count(*) from public.buildings x
                       where x.player_id = p.id and x.upgrade_ends_at is not null),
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

-- The calling player's row, locked for the rest of the transaction
create function public._me()
returns public.players
language plpgsql security definer set search_path = ''
as $$
declare p public.players;
begin
  if auth.uid() is null or not public.is_allowed() then
    raise exception 'You are not on the Gang Clash allowlist.' using errcode = '42501';
  end if;
  select * into p from public.players where id = auth.uid() for update;
  if not found then
    raise exception 'No player found for this account.';
  end if;
  return p;
end $$;

-- Golden rule 8: nothing works until the hero photo + role are saved
create function public._require_onboarded(p public.players)
returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p.hero_face_path is null or p.hero_role is null or p.onboarded_at is null then
    raise exception 'Finish creating your hero first.' using errcode = '42501';
  end if;
end $$;

create function public._require_admin()
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
end $$;

-- Create a player (human or bot) with a starter village and 1,000 gold
create function public._create_player(p_id uuid, p_name text, p_is_bot boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_spot integer;
begin
  if exists (select 1 from public.players where id = p_id) then
    return p_id;
  end if;

  perform pg_advisory_xact_lock(hashtext('gang_clash_map_spots'));

  select min(s) into v_spot
  from generate_series(1, 6) s
  where s not in (select map_spot from public.players);

  -- A real friend always gets a spot: the newest test bot moves out.
  if v_spot is null and not p_is_bot then
    delete from public.players
     where id = (select id from public.players where is_bot order by created_at desc limit 1)
    returning map_spot into v_spot;
  end if;

  if v_spot is null then
    raise exception 'All 6 village spots are taken.';
  end if;

  insert into public.players (id, display_name, is_bot, map_spot)
  values (p_id, left(coalesce(nullif(btrim(p_name), ''), 'Player'), 40), p_is_bot, v_spot);

  perform public._sync_slots(p_id);
  -- the starter village comes pre-built at level 1
  update public.buildings set level = 1, last_collected_at = now() where player_id = p_id;
  perform public._apply_gold(p_id, 1000, 'starter');

  return p_id;
end $$;

-- =============================================================================
-- 13. LOGIN TRIGGERS (replace the old ones)
-- =============================================================================
create function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(new.email));
  v_name  text;
begin
  select display_name into v_name from public.allowed_emails where email = v_email;
  if not found then
    return new;   -- the before-user-created hook already blocks non-allowlisted emails
  end if;
  perform public._create_player(
    new.id,
    coalesce(nullif(btrim(v_name), ''),
             nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
             split_part(v_email, '@', 1)),
    false);
  return new;
end $$;

create function public.handle_deleted_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.players where id = old.id;
  return old;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function public.handle_deleted_user();

-- Friends who already signed in before the reset get a player + village now
do $$
declare r record;
begin
  for r in
    select u.id, a.email, a.display_name, u.raw_user_meta_data
    from auth.users u
    join public.allowed_emails a on a.email = lower(btrim(u.email))
  loop
    perform public._create_player(
      r.id,
      coalesce(nullif(btrim(r.display_name), ''),
               nullif(btrim(r.raw_user_meta_data ->> 'full_name'), ''),
               split_part(r.email, '@', 1)),
      false);
  end loop;
end $$;

-- =============================================================================
-- PLAYER RPCs (called from the browser)
-- =============================================================================

create function public.get_my_village()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players;
begin
  p := public._me();
  perform public._require_onboarded(p);
  perform public._finish_due(p.id);
  return public._village_json(p.id);
end $$;

create function public.collect_gold(p_building uuid)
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
  perform public._require_onboarded(p);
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
    -- whatever did not fit stays in the mine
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

create function public.start_upgrade(p_building uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p  public.players;
  b  public.buildings;
  nd public.building_defs;
  v_busy integer; v_avail bigint; v_room bigint; v_gain bigint;
begin
  p := public._me();
  perform public._require_onboarded(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id;   -- fresh after timers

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

  select count(*) into v_busy from public.buildings
   where player_id = p.id and upgrade_ends_at is not null;
  if v_busy >= public._builders_total(p.town_hall_level) then
    raise exception 'All builders are busy.';
  end if;

  -- A mine pays out what fits before it closes for the upgrade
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

-- Onboarding + "change photo" in Settings. The photo can be replaced,
-- never removed. The role is chosen once (admin can change it later).
create function public.save_hero(p_face_path text, p_role text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players;
begin
  p := public._me();

  if p_face_path is null
     or p_face_path !~ ('^' || p.id::text || '/face\.(webp|png)$') then
    raise exception 'Invalid photo path.';
  end if;
  if not exists (select 1 from storage.objects
                  where bucket_id = 'hero-faces' and name = p_face_path) then
    raise exception 'Photo upload not found. Please try again.';
  end if;

  if p.hero_role is null then
    if p_role is null or p_role not in ('healer','tank','archer','mage','warrior','rogue') then
      raise exception 'Choose a role for your hero.';
    end if;
    update public.players set hero_role = p_role where id = p.id;
  elsif p_role is not null and p_role <> p.hero_role then
    raise exception 'Your role is locked. Ask the admin to change it.';
  end if;

  update public.players
     set hero_face_path  = p_face_path,
         face_updated_at = now(),
         onboarded_at    = coalesce(onboarded_at, now())
   where id = p.id
  returning * into p;

  return to_jsonb(p);
end $$;

-- =============================================================================
-- ADMIN RPCs (dev tools + allowlist)
-- =============================================================================

create function public.admin_add_email(p_email text, p_display_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if exists (select 1 from public.allowed_emails where email = lower(btrim(p_email))) then
    raise exception 'That email is already on the allowlist.';
  end if;
  insert into public.allowed_emails (email, display_name, is_admin, added_by)
  values (p_email, nullif(btrim(p_display_name), ''), false, auth.uid());
end $$;

create function public.admin_remove_email(p_email text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_email text := lower(btrim(p_email));
begin
  perform public._require_admin();
  if exists (select 1 from public.allowed_emails where email = v_email and is_admin) then
    raise exception 'Admin emails cannot be removed here.';
  end if;
  delete from public.allowed_emails where email = v_email;
  if not found then raise exception 'That email is not on the allowlist.'; end if;
  -- their login account goes too; on_auth_user_deleted removes their player
  delete from auth.users where lower(email) = v_email;
end $$;

create function public.admin_give_gold(p_player uuid, p_amount integer)
returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then
    raise exception 'Amount must be between 1 and 1,000,000.';
  end if;
  return public._apply_gold(p_player, p_amount, 'admin_grant', null,
                            jsonb_build_object('by', auth.uid()));
end $$;

create function public.admin_finish_all_timers()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare r record; n integer := 0;
begin
  perform public._require_admin();
  update public.buildings set upgrade_ends_at = now() where upgrade_ends_at > now();
  for r in select distinct player_id from public.buildings where upgrade_ends_at is not null loop
    n := n + public._finish_due(r.player_id);
  end loop;
  return n;
end $$;

create function public.admin_set_hero_role(p_player uuid, p_role text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_role not in ('healer','tank','archer','mage','warrior','rogue') then
    raise exception 'Unknown role.';
  end if;
  update public.players set hero_role = p_role where id = p_player;
  if not found then raise exception 'Player not found.'; end if;
end $$;

-- Test bots: admin-only, never log in, visible only to the admin
create function public.admin_add_test_bot()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_n     integer;
  v_th    integer := 1 + floor(random() * 5)::integer;     -- Town Hall 1..5
  v_roles text[] := array['healer','tank','archer','mage','warrior','rogue'];
begin
  perform public._require_admin();

  select coalesce(max((regexp_match(display_name, '^Test Bot ([0-9]+)$'))[1]::integer), 0) + 1
    into v_n
    from public.players where is_bot;

  perform public._create_player(v_id, 'Test Bot ' || v_n, true);

  update public.players
     set hero_role       = v_roles[1 + floor(random() * 6)::integer],
         onboarded_at    = now(),
         trophies        = floor(random() * 400)::integer,
         town_hall_level = v_th
   where id = v_id;

  perform public._sync_slots(v_id);

  update public.buildings b
     set level = case
                   when b.type = 'town_hall' then v_th
                   else greatest(1, least(v_th + 1 - floor(random() * 2)::integer,
                         (select max(d.level) from public.building_defs d where d.type = b.type)))
                 end,
         last_collected_at = now() - interval '2 hours'
   where b.player_id = v_id;

  perform public._apply_gold(v_id, (500 + floor(random() * 2000))::bigint, 'admin_grant', null,
                             jsonb_build_object('bot', true));
  return v_id;
end $$;

create function public.admin_delete_test_bot(p_player uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  delete from public.players where id = p_player and is_bot;
  if not found then raise exception 'Test bot not found.'; end if;
end $$;

create function public.admin_delete_all_test_bots()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  perform public._require_admin();
  delete from public.players where is_bot;
  get diagnostics n = row_count;
  return n;
end $$;

-- =============================================================================
-- 14. ROW LEVEL SECURITY (golden rule 3): only allowlisted members read;
--     all writes go through the functions above.
-- =============================================================================
alter table public.allowed_emails enable row level security;
alter table public.game_settings  enable row level security;
alter table public.players        enable row level security;
alter table public.village_slots  enable row level security;
alter table public.building_defs  enable row level security;
alter table public.buildings      enable row level security;
alter table public.transactions   enable row level security;

create policy "admin sees allowlist, members see own row" on public.allowed_emails
  for select to authenticated
  using (public.is_admin() or email = public.my_email());

create policy "members read settings" on public.game_settings
  for select to authenticated using (public.is_allowed());

create policy "members read players (bots: admin only)" on public.players
  for select to authenticated
  using (public.is_allowed() and (not is_bot or public.is_admin()));

create policy "members read slots" on public.village_slots
  for select to authenticated using (public.is_allowed());

create policy "members read building stats" on public.building_defs
  for select to authenticated using (public.is_allowed());

create policy "members read buildings (bots: admin only)" on public.buildings
  for select to authenticated
  using (public.is_allowed() and exists (
    select 1 from public.players p
    where p.id = buildings.player_id and (not p.is_bot or public.is_admin())));

create policy "own transactions (admin: all)" on public.transactions
  for select to authenticated
  using (player_id = auth.uid() or public.is_admin());

revoke all on public.game_settings, public.players, public.village_slots,
              public.building_defs, public.buildings, public.transactions
  from anon;
revoke insert, update, delete, truncate on public.allowed_emails, public.game_settings,
              public.players, public.village_slots, public.building_defs,
              public.buildings, public.transactions
  from anon, authenticated;
grant select on public.allowed_emails, public.game_settings, public.players,
                public.village_slots, public.building_defs, public.buildings,
                public.transactions
  to authenticated;

-- =============================================================================
-- 15. STORAGE: private hero-faces bucket. Own folder only; replace, never delete.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hero-faces', 'hero-faces', false, 524288, array['image/webp', 'image/png'])
on conflict (id) do nothing;

create policy "hero faces: members can view" on storage.objects
  for select to authenticated
  using (bucket_id = 'hero-faces' and public.is_allowed());

create policy "hero faces: upload own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'hero-faces' and public.is_allowed()
    and (storage.foldername(name))[1] = auth.uid()::text
    and storage.filename(name) in ('face.webp', 'face.png'));

create policy "hero faces: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'hero-faces' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (
    bucket_id = 'hero-faces' and public.is_allowed()
    and (storage.foldername(name))[1] = auth.uid()::text
    and storage.filename(name) in ('face.webp', 'face.png'));
-- No delete policy on purpose (golden rule 8).

-- =============================================================================
-- 16. FUNCTION PERMISSIONS
-- =============================================================================
-- Internal helpers + trigger functions: nobody calls these directly
revoke all on function
  public._apply_gold(uuid, bigint, text, uuid, jsonb),
  public._gold_capacity(uuid),
  public._builders_total(integer),
  public._mine_available(public.buildings),
  public._sync_slots(uuid),
  public._finish_due(uuid),
  public._village_json(uuid),
  public._me(),
  public._require_onboarded(public.players),
  public._require_admin(),
  public._create_player(uuid, text, boolean),
  public.allowed_emails_guard(),
  public.handle_new_user(),
  public.handle_deleted_user()
from public, anon, authenticated;

-- Used inside RLS policies, so signed-in users need them
grant execute on function public.my_email(), public.is_allowed(), public.is_admin()
  to authenticated;

-- Browser-callable RPCs (each one checks the allowlist / admin itself)
revoke all on function
  public.get_my_village(),
  public.collect_gold(uuid),
  public.start_upgrade(uuid),
  public.save_hero(text, text),
  public.admin_add_email(text, text),
  public.admin_remove_email(text),
  public.admin_give_gold(uuid, integer),
  public.admin_finish_all_timers(),
  public.admin_set_hero_role(uuid, text),
  public.admin_add_test_bot(),
  public.admin_delete_test_bot(uuid),
  public.admin_delete_all_test_bots()
from public, anon;

grant execute on function
  public.get_my_village(),
  public.collect_gold(uuid),
  public.start_upgrade(uuid),
  public.save_hero(text, text),
  public.admin_add_email(text, text),
  public.admin_remove_email(text),
  public.admin_give_gold(uuid, integer),
  public.admin_finish_all_timers(),
  public.admin_set_hero_role(uuid, text),
  public.admin_add_test_bot(),
  public.admin_delete_test_bot(uuid),
  public.admin_delete_all_test_bots()
to authenticated;

commit;
