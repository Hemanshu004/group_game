-- =============================================================================
-- Gang Clash: every battle gets closed, clear "why can't I attack" reasons,
-- daily attack limit + Reset attacks, and no hero limit.
--
-- Run AFTER 20261212220000_stronger_heroes_obstacles.sql.
--
--   * BATTLES ALWAYS CLOSE: a battle is closed as a loss (0★, trophies lost,
--     the troops it reports as dropped are used up) when
--       - the player leaves it (abandon_battle, sent by the app), or
--       - nobody finished it within 3 min + 1 min grace (closed tab, crash):
--         closed the next time the attacker looks at an attack.
--     A late finish_battle is also closed as a loss instead of failing.
--   * attack_status(target): one place that says whether you can attack and,
--     if not, exactly why (battle in progress, attacks used today, …).
--     start_battle uses the same check, so the button and the server agree.
--   * ATTACKS PER DAY: 3 per IST day (economy_config.attacks.per_day),
--     counting practice raids on test bots too, so it can be tested.
--     Admin "Reset attacks" (admin_reset_attacks) gives everyone their
--     attacks back and closes any open battle without a penalty.
--   * NO HERO LIMIT: bring every hero you have unlocked (up to 6).
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.player_obstacles') is null then
    raise exception 'Run 20261212220000_stronger_heroes_obstacles.sql first.';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'players' and column_name = 'attacks_reset_at') then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Config + columns
-- -----------------------------------------------------------------------------
alter table public.players add column attacks_reset_at timestamptz;   -- admin "Reset attacks"

insert into public.economy_config (key, value, note) values
('attacks', '{"per_day": 3, "battle_seconds": 180, "grace_seconds": 60, "max_heroes": 6}',
 'Attacks per IST day (test-bot raids count too); a battle not finished within battle_seconds + grace_seconds is closed as a loss; heroes per attack.')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------
/** When an open battle is closed automatically. */
create function public._battle_deadline(p_created timestamptz)
returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select p_created + make_interval(secs =>
    coalesce((public._econ('attacks') ->> 'battle_seconds')::integer, 180)
  + coalesce((public._econ('attacks') ->> 'grace_seconds')::integer, 60))
$$;

/** Attacks started today (IST), counted since the last admin reset. */
create function public._attacks_used(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from public.battles b
   where b.attacker_id = p_player
     and b.status <> 'abandoned'
     and b.created_at >= greatest(
           (public._ist_today()::timestamp at time zone 'Asia/Kolkata'),
           coalesce((select attacks_reset_at from public.players where id = p_player), '-infinity'::timestamptz))
$$;

/** Troops reported as dropped are gone (never more than the battle had or the army still has). */
create function public._spend_battle_troops(p_battle uuid, p_used jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  b      public.battles;
  v_used jsonb := '{}';
  r      record;
  n      integer;
begin
  select * into b from public.battles where id = p_battle;
  for r in select x.key as id, x.value as cnt
             from jsonb_each_text(case when jsonb_typeof(p_used) = 'object' then p_used else '{}'::jsonb end) x
  loop
    n := least(
      greatest(0, coalesce(case when r.cnt ~ '^\d{1,6}$' then r.cnt::integer end, 0)),
      coalesce((select (t ->> 'count')::integer from jsonb_array_elements(b.snapshot -> 'troops') t
                 where t ->> 'id' = r.id), 0),
      coalesce((select pt.count from public.player_troops pt
                 where pt.player_id = b.attacker_id and pt.troop_id = r.id), 0));
    if n > 0 then
      update public.player_troops set count = count - n
       where player_id = b.attacker_id and troop_id = r.id;
      v_used := v_used || jsonb_build_object(r.id, n);
    end if;
  end loop;
  delete from public.player_troops where player_id = b.attacker_id and count <= 0;
  return v_used;
end $$;

/**
 * Close an open battle as a loss: 0★, the attacker loses trophies (the defender
 * gets the mirror change), dropped troops are used up. p_reason: left / timeout / late.
 * Returns the result, or null if the battle was not open.
 */
create function public._close_battle_as_loss(p_battle uuid, p_used jsonb, p_reason text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  b        public.battles;
  att      public.players;
  def      public.players;
  v_used   jsonb;
  v_troph  integer;
  v_dtroph integer;
begin
  select * into b from public.battles where id = p_battle for update;
  if not found or b.status <> 'active' then
    return null;
  end if;
  select * into att from public.players where id = b.attacker_id for update;
  select * into def from public.players where id = b.defender_id for update;

  v_used   := public._spend_battle_troops(b.id, p_used);
  v_troph  := -least(coalesce((public._econ('trophies') ->> 'lose')::integer, 0), att.trophies);
  v_dtroph := -v_troph;
  update public.players
     set trophies = trophies + v_troph, weekly_trophies = greatest(0, weekly_trophies + v_troph)
   where id = att.id;
  update public.players
     set trophies = trophies + v_dtroph, weekly_trophies = greatest(0, weekly_trophies + v_dtroph)
   where id = def.id;

  update public.battles
     set status = 'done', finished_at = now(),
         result = jsonb_build_object('closed', p_reason, 'used', v_used),
         stars = 0, pct = 0, loot = 0, bonus = 0, trophies = v_troph
   where id = b.id;

  return jsonb_build_object(
    'stars', 0, 'pct', 0, 'loot', 0, 'bonus', 0, 'trophies', v_troph, 'used', v_used,
    'gold', att.gold, 'heist_pct', 0, 'closed', p_reason);
end $$;

/** Close this player's open battles whose time is up (closed tab, crash, lost connection). */
create function public._close_stale_battles(p_player uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  for r in select id from public.battles
            where attacker_id = p_player and status = 'active'
              and now() > public._battle_deadline(created_at)
  loop
    perform public._close_battle_as_loss(r.id, '{}'::jsonb, 'timeout');
  end loop;
end $$;

/**
 * Why `me` may not attack `p_target` right now, or null if they may.
 * The army check (no troops and no hero picked) is left to the caller.
 */
create function public._attack_block(me public.players, p_target uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t       public.players;
  v_open  public.battles;
  v_per   integer := coalesce((public._econ('attacks') ->> 'per_day')::integer, 3);
  v_left  integer;
begin
  select * into t from public.players where id = p_target;
  if not found or (t.is_bot and not public.is_admin()) then
    return jsonb_build_object('code', 'not_found', 'reason', 'Village not found.');
  end if;
  if t.id = me.id then
    return jsonb_build_object('code', 'own_village', 'reason', 'You cannot attack your own village.');
  end if;
  if not t.is_bot then
    -- Phase 3C adds shields and the 12-hour cooldown here
    return jsonb_build_object('code', 'friends_later',
      'reason', 'Raiding friends opens in the next update. Practise on a test bot for now.');
  end if;

  select * into v_open from public.battles
   where attacker_id = me.id and status = 'active'
   order by created_at desc limit 1;
  if found then
    return jsonb_build_object('code', 'battle_in_progress',
      'reason', 'You already have a battle in progress (another tab or device). It closes as a loss in '
                || greatest(1, ceil(extract(epoch from public._battle_deadline(v_open.created_at) - now()) / 60))::integer
                || ' min, or ask Hemanshu to reset attacks.',
      'until', public._battle_deadline(v_open.created_at));
  end if;

  v_left := v_per - public._attacks_used(me.id);
  if v_left <= 0 then
    return jsonb_build_object('code', 'no_attacks_left',
      'reason', 'All ' || v_per || ' attacks used today. New attacks at midnight (IST).',
      'until', ((public._ist_today() + 1)::timestamp at time zone 'Asia/Kolkata'));
  end if;
  return null;
end $$;

-- -----------------------------------------------------------------------------
-- 3. What the Attack button shows
-- -----------------------------------------------------------------------------
create function public.attack_status(p_target uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me      public.players := public._me();
  v_block jsonb;
  v_per   integer := coalesce((public._econ('attacks') ->> 'per_day')::integer, 3);
begin
  perform public._require_linked(me);
  perform public._close_stale_battles(me.id);
  v_block := public._attack_block(me, p_target);
  return jsonb_build_object(
    'ok', v_block is null,
    'code', v_block ->> 'code',
    'reason', v_block ->> 'reason',
    'until', v_block -> 'until',
    'attacks_per_day', v_per,
    'attacks_left', greatest(0, v_per - public._attacks_used(me.id)),
    'max_heroes', coalesce((public._econ('attacks') ->> 'max_heroes')::integer, 6));
end $$;

-- -----------------------------------------------------------------------------
-- 4. Start / finish / leave a battle
-- -----------------------------------------------------------------------------
create or replace function public.start_battle(p_target uuid, p_heroes text[] default '{}')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me       public.players := public._me();
  t        public.players;
  v_heroes text[] := coalesce(p_heroes, '{}');
  v_max    integer := coalesce((public._econ('attacks') ->> 'max_heroes')::integer, 6);
  v_seed   bigint := floor(random() * 2147483647)::bigint;
  v_block  jsonb;
  v_id     uuid;
  v_snap   jsonb;
begin
  perform public._require_linked(me);
  perform public._close_stale_battles(me.id);
  v_block := public._attack_block(me, p_target);
  if v_block is not null then
    raise exception '%', v_block ->> 'reason';
  end if;
  select * into t from public.players where id = p_target;

  if cardinality(v_heroes) > v_max then
    raise exception 'Take at most % heroes.', v_max;
  end if;
  if cardinality(v_heroes) <> (select count(distinct h) from unnest(v_heroes) h) then
    raise exception 'Pick each hero once.';
  end if;
  if exists (select 1 from unnest(v_heroes) h
              where not exists (select 1 from public.player_heroes ph
                                 where ph.player_id = me.id and ph.character_id = h)) then
    raise exception 'You can only take heroes you have unlocked.';
  end if;

  perform public._finish_due(me.id);
  perform public._finish_due(t.id);

  if public._army_used(me.id) = 0 and cardinality(v_heroes) = 0 then
    raise exception 'Your army is empty: train troops at the Barracks or pick a hero.';
  end if;

  v_snap := public._battle_snapshot(me.id, t.id, v_heroes, v_seed);
  insert into public.battles (attacker_id, defender_id, seed, heroes, snapshot)
  values (me.id, t.id, v_seed, v_heroes, v_snap)
  returning id into v_id;

  return jsonb_build_object(
    'battle_id', v_id,
    'seed', v_seed,
    'snapshot', v_snap,
    'rewards', public._raid_preview(me.id, t.id));
end $$;

create or replace function public.finish_battle(p_battle uuid, p_inputs jsonb, p_result jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me       public.players := public._me();
  b        public.battles;
  att      public.players;
  def      public.players;
  v_loot   jsonb := public._econ('raid_loot');
  v_tr     jsonb := public._econ('trophies');
  v_pct    integer := least(100, greatest(0, coalesce((p_result ->> 'pct')::integer, 0)));
  v_th     boolean := coalesce((p_result ->> 'thDestroyed')::boolean, false);
  v_stars  integer;
  v_heist  integer := least(70, greatest(0, coalesce((p_result ->> 'lootBonusPct')::integer, 0)));
  v_cap    integer;
  v_steal  bigint := 0;
  v_bonus  bigint := 0;
  v_room   bigint;
  v_troph  integer;
  v_dtroph integer;
  v_used   jsonb;
begin
  perform public._require_linked(me);
  select * into b from public.battles where id = p_battle for update;
  if not found or b.attacker_id <> me.id then
    raise exception 'Battle not found.';
  end if;
  if b.status <> 'active' then
    raise exception 'This battle is already over.';
  end if;
  if now() > public._battle_deadline(b.created_at) then
    -- too late (tab left in the background, lost connection): closed as a loss
    return public._close_battle_as_loss(b.id, p_result -> 'used', 'late');
  end if;

  select * into att from public.players where id = b.attacker_id for update;
  select * into def from public.players where id = b.defender_id for update;

  -- stars from the result, recomputed here (3C: from the verified re-run)
  v_stars := (case when v_pct >= 50 then 1 else 0 end) + (case when v_th then 1 else 0 end)
           + (case when v_pct >= 100 then 1 else 0 end);

  v_used := public._spend_battle_troops(b.id, p_result -> 'used');

  -- Gold Heist only counts if Subhash was in the battle
  if not ('subhash' = any (b.heroes)) then v_heist := 0; end if;

  if v_stars > 0 then
    v_cap   := coalesce((v_loot -> 'cap_by_attacker_th' ->> att.town_hall_level::text)::integer, 300);
    v_steal := def.gold * (100 - public._protected_pct(def.id)) / 100
               * coalesce((v_loot -> 'steal_pct_by_stars' ->> v_stars::text)::integer, 0) / 100;
    v_steal := v_steal * (100 + v_heist) / 100;
    v_steal := least(v_steal, v_cap * (100 + v_heist) / 100, def.gold);
    v_bonus := coalesce((v_loot -> 'win_bonus_by_stars' ->> v_stars::text)::integer, 0);
    -- storage room limits what the attacker can carry home
    v_room  := greatest(0, public._gold_capacity(att.id) - att.gold);
    v_steal := least(v_steal, v_room);
    v_bonus := least(v_bonus, v_room - v_steal);
    v_troph := coalesce((v_tr -> 'win_by_stars' ->> v_stars::text)::integer, 0);
  else
    v_troph := -coalesce((v_tr ->> 'lose')::integer, 0);
  end if;

  if v_steal > 0 then
    perform public._apply_gold(def.id, -v_steal, 'raided', b.id,
                               jsonb_build_object('by', att.id, 'stars', v_stars));
    perform public._apply_gold(att.id, v_steal, 'raid_loot', b.id,
                               jsonb_build_object('from', def.id, 'stars', v_stars));
  end if;
  if v_bonus > 0 then
    perform public._apply_gold(att.id, v_bonus, 'raid_bonus', b.id, jsonb_build_object('stars', v_stars));
  end if;

  -- trophies (never below 0); the defender gets the mirror change
  v_troph  := greatest(v_troph, -att.trophies);
  v_dtroph := case when v_troph > 0 then -least(v_troph, def.trophies) else -v_troph end;
  update public.players
     set trophies = trophies + v_troph,
         weekly_trophies = greatest(0, weekly_trophies + v_troph)
   where id = att.id;
  update public.players
     set trophies = trophies + v_dtroph,
         weekly_trophies = greatest(0, weekly_trophies + v_dtroph)
   where id = def.id;

  update public.battles
     set status = 'done', finished_at = now(), inputs = coalesce(p_inputs, '[]'::jsonb),
         result = p_result || jsonb_build_object('used', v_used),
         stars = v_stars, pct = v_pct, loot = v_steal, bonus = v_bonus, trophies = v_troph
   where id = b.id;

  return jsonb_build_object(
    'stars', v_stars, 'pct', v_pct, 'loot', v_steal, 'bonus', v_bonus,
    'trophies', v_troph, 'used', v_used,
    'gold', (select gold from public.players where id = att.id),
    'heist_pct', v_heist);
end $$;

/** The player left a battle (navigated away, closed the result early): closed as a loss. */
create function public.abandon_battle(p_battle uuid, p_used jsonb default '{}')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me public.players := public._me();
begin
  perform public._require_linked(me);
  if not exists (select 1 from public.battles where id = p_battle and attacker_id = me.id) then
    raise exception 'Battle not found.';
  end if;
  return public._close_battle_as_loss(p_battle, p_used, 'left');   -- null if already closed
end $$;

-- -----------------------------------------------------------------------------
-- 5. Dev tools: Reset attacks
-- -----------------------------------------------------------------------------
create function public.admin_reset_attacks()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_open integer;
begin
  perform public._require_admin();
  -- open battles are dropped without a penalty
  update public.battles set status = 'abandoned', finished_at = now() where status = 'active';
  get diagnostics v_open = row_count;
  update public.players set attacks_reset_at = now() where true;
  return jsonb_build_object('closed_battles', v_open);
end $$;

-- -----------------------------------------------------------------------------
-- 6. Grants
-- -----------------------------------------------------------------------------
revoke all on function public._battle_deadline(timestamptz) from public, anon, authenticated;
revoke all on function public._attacks_used(uuid) from public, anon, authenticated;
revoke all on function public._spend_battle_troops(uuid, jsonb) from public, anon, authenticated;
revoke all on function public._close_battle_as_loss(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public._close_stale_battles(uuid) from public, anon, authenticated;
revoke all on function public._attack_block(public.players, uuid) from public, anon, authenticated;

revoke all on function public.attack_status(uuid) from public, anon;
grant execute on function public.attack_status(uuid) to authenticated;
revoke all on function public.abandon_battle(uuid, jsonb) from public, anon;
grant execute on function public.abandon_battle(uuid, jsonb) to authenticated;
revoke all on function public.admin_reset_attacks() from public, anon;
grant execute on function public.admin_reset_attacks() to authenticated;

commit;
