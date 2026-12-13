-- =============================================================================
-- Gang Clash: new starting-hero rule + ownership reset
--
-- Run AFTER 20261212160000_phase2_full_village.sql.
--
--   * EVERY player starts with Hemanshu (Warrior), level 1, as their only hero,
--     whatever character their email is linked to (economy_config.start.hero).
--   * The other 5 characters, including your own, are unlocked with gold at the
--     tier prices (2nd … 6th). The friend whose character it is still gets 20%
--     (nobody is paid for unlocking their own character).
--   * Linking an email is identity only (name, face on the map / top bar, who
--     receives the 20%). Linking or re-linking never gives a hero.
--   * Bug fix: re-linking used to hand out a free hero each time. All hero
--     ownership is reset to the new rule (test data, nothing refunded).
--   * The first admin on the allowlist is linked to Hemanshu.
--   * Dev tools: admin_reset_my_progress() resets the admin's own village,
--     heroes, gear, troops and gold to starting values.
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.troop_defs') is null then
    raise exception 'Run 20261212160000_phase2_full_village.sql first.';
  end if;
  if exists (select 1 from pg_proc where proname = 'admin_reset_my_progress'
               and pronamespace = 'public'::regnamespace) then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Config: the starter hero lives with the other starting values
-- -----------------------------------------------------------------------------
update public.economy_config
   set value = value || '{"hero": "hemanshu"}'::jsonb,
       note  = 'Starting gold and the one hero every player starts with (level 1)'
 where key = 'start';

-- Hero rows now say where they came from: starter | unlock ('own' is no longer used)
alter table public.player_heroes drop constraint if exists player_heroes_source_check;
alter table public.player_heroes
  add constraint player_heroes_source_check check (source in ('starter', 'unlock', 'own'));

/** The hero every player starts with (config, falls back to Hemanshu). */
create function public._starter_hero()
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select c.id from public.character_defs c where c.id = public._econ('start') ->> 'hero'),
    'hemanshu')
$$;

/** Give a player the starter hero at level 1 (no-op if they have it). */
create function public._grant_starter_hero(p_player uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.player_heroes (player_id, character_id, level, source)
  values (p_player, public._starter_hero(), 1, 'starter')
  on conflict (player_id, character_id) do nothing
$$;

-- -----------------------------------------------------------------------------
-- 2. Linking is identity only: it never adds a hero
-- -----------------------------------------------------------------------------
create or replace function public._set_player_character(p_player uuid, p_character text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- a test bot that was borrowing this character gives it up
  update public.players set character_id = null
   where character_id = p_character and id <> p_player and is_bot;
  update public.players set character_id = p_character where id = p_player;
end $$;

-- New players (friends and bots) start with the starter hero
create or replace function public._create_player(p_id uuid, p_name text, p_is_bot boolean)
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
  perform public._apply_gold(p_id, coalesce((public._econ('start') ->> 'gold')::bigint, 1000), 'starter');
  perform public._grant_starter_hero(p_id);
  return p_id;
end $$;

-- Unlocking: same tier prices; your own character costs gold too (no 20% to yourself)
create or replace function public._unlock_character(p_player uuid, p_character text)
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

  -- the starter hero counts as the 1st, so the first purchase is the "2nd" tier
  v_nth := (select count(*) from public.player_heroes where player_id = p.id) + 1;
  select * into t from public.character_unlock_tiers where nth = v_nth;
  if not found then raise exception 'Nothing left to unlock.'; end if;
  if p.town_hall_level < t.required_th then
    raise exception 'Your next unlock needs Town Hall level %.', t.required_th;
  end if;

  perform public._apply_gold(p.id, -t.gold, 'character_unlock', null,
                             jsonb_build_object('character', c.id, 'nth', v_nth));

  -- the friend whose character it is earns the royalty (never the buyer)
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
  if c.id = p.character_id then
    v_text := v_actor || ' unlocked their own hero! 🎉';
  else
    v_text := v_actor || ' unlocked ' || c.name || '!';
  end if;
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
-- 3. Dev tools: reset the admin's own progress to starting values
-- -----------------------------------------------------------------------------
create function public.admin_reset_my_progress()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p       public.players;
  v_start bigint := coalesce((public._econ('start') ->> 'gold')::bigint, 1000);
begin
  perform public._require_admin();
  p := public._me();
  select * into p from public.players where id = p.id for update;

  delete from public.troop_training where player_id = p.id;
  delete from public.player_troops  where player_id = p.id;
  delete from public.player_chests  where player_id = p.id;
  delete from public.player_gear    where player_id = p.id;
  delete from public.player_heroes  where player_id = p.id;
  delete from public.buildings      where player_id = p.id;

  update public.players
     set town_hall_level = 1, daily_bonus_on = null, daily_chest_on = null
   where id = p.id;
  perform public._sync_slots(p.id);
  update public.buildings set level = 1, last_collected_at = now() where player_id = p.id;
  perform public._grant_starter_hero(p.id);

  if p.gold <> v_start then
    perform public._apply_gold(p.id, v_start - p.gold, 'admin_reset', null,
                               jsonb_build_object('from', p.gold));
  end if;
  return public._village_json(p.id);
end $$;

-- -----------------------------------------------------------------------------
-- 4. Data fix: everyone owns only the starter hero at level 1
-- -----------------------------------------------------------------------------
update public.player_gear set equipped_on = null where equipped_on is not null;
delete from public.player_heroes where character_id <> public._starter_hero();
update public.player_heroes
   set level = 1, source = 'starter', stars = 1, shards = 0, skin = null, bond_raids = 0,
       upgrade_started_at = null, upgrade_ends_at = null, unlocked_at = now();
select public._grant_starter_hero(id) from public.players;

-- The first admin on the allowlist is Hemanshu (whoever else held Hemanshu is unlinked)
do $$
declare v_email text; v_player uuid;
begin
  select email into v_email from public.allowed_emails where is_admin order by created_at limit 1;
  if v_email is null then return; end if;

  update public.allowed_emails set character_id = null
   where character_id = 'hemanshu' and email <> v_email;
  update public.allowed_emails set character_id = 'hemanshu' where email = v_email;

  select u.id into v_player from auth.users u
    join public.players pl on pl.id = u.id
   where lower(u.email) = v_email;
  update public.players set character_id = null
   where character_id = 'hemanshu' and id is distinct from v_player;
  if v_player is not null then
    perform public._set_player_character(v_player, 'hemanshu');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Security
-- -----------------------------------------------------------------------------
revoke all on function public._starter_hero(), public._grant_starter_hero(uuid)
  from public, anon, authenticated;
revoke all on function public.admin_reset_my_progress() from public, anon;
grant execute on function public.admin_reset_my_progress() to authenticated;

commit;
