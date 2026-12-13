-- =============================================================================
-- Gang Clash: Phase 3C — raids on friends.
--
-- Run AFTER 20261212260000_launch_reset_admin_log.sql.
--
--   * RAIDS ON FRIENDS: the Attack button works on real players' villages.
--     Rules (economy_config.attacks): no daily limit; after being raided with
--     ≥ 1★ a player gets a 5-minute shield (attacking removes your own shield);
--     5-minute cooldown before attacking the same player again, except once
--     via Revenge from the battle log; a village already being raided can't be
--     attacked by a second player at the same time.
--   * VERIFIED RESULTS: the browser sends the battle's deploy inputs to the
--     Edge Function `verify-battle`, which re-runs the shared engine from the
--     frozen snapshot and settles the battle with settle_verified_battle()
--     (service role only). finish_battle() (the browser's own result) is now
--     only accepted for test bots (practice), never for raids on friends.
--   * THE SNAPSHOT is frozen at the start and holds everything the re-run
--     needs: base, army, the raider's heroes, the DEFENDER'S HEROES, the
--     character_defs rows and hero_progression_config (so replays and the
--     re-run never change when the admin edits numbers later).
--   * DEFENDING HEROES: every hero the defender has unlocked guards the
--     village at economy_config.attacks.defender_hero_pct (70%) strength and
--     casts its ability by itself (balance sim, see CLAUDE.md).
--   * UNFINISHED BATTLES: the browser reports its inputs while the battle runs
--     (battle_progress); a battle nobody finished within 3 min + 1 min grace
--     is closed as a loss and every troop it dropped is used up. Closed the
--     next time anybody looks (attack check, battle log) and by pg_cron every
--     minute if the pg_cron extension is enabled.
--   * HERO REWARDS on a won raid: 2–5 shards for each hero used, 1 gear chest
--     for 3★, +1 bond raid for each friend's hero used and that friend earns 5%
--     of the loot (hero_progression_config: shard_sources, chests, bond).
--   * BATTLE LOG: get_battle_log() (defenses + my attacks, revenge, replays),
--     get_battle_replay(), mark_battle_log_seen().
--   * WEB PUSH: push_subscriptions + take_raid_push() (max 3 a day per player,
--     economy_config.attacks.push_per_day); the Edge Function sends them.
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.admin_log') is null then
    raise exception 'Run 20261212260000_launch_reset_admin_log.sql first.';
  end if;
  if to_regclass('public.push_subscriptions') is not null then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Config + columns + tables
-- -----------------------------------------------------------------------------
update public.economy_config
   set value = value || '{"defender_hero_pct": 70, "push_per_day": 3}',
       note  = 'battle_seconds + grace_seconds: an unfinished battle is closed as a loss after that; max_heroes per attack; '
            || 'shield_minutes after being raided with ≥1★; same_target_cooldown_minutes before raiding the same player again '
            || '(Revenge skips it once); defender_hero_pct: defending heroes fight at this % of HP / damage / healing / ability power; '
            || 'push_per_day: raid notifications per player per day. No daily attack limit.',
       updated_at = now()
 where key = 'attacks';

alter table public.players
  add column shield_until        timestamptz,            -- raided with ≥1★: nobody may attack until then
  add column battle_log_seen_at  timestamptz,            -- new defenses badge
  add column push_day            date,                   -- web push quota (IST day)
  add column push_count          smallint not null default 0;

alter table public.battles
  add column revenge_of    uuid references public.battles(id) on delete set null,
  add column revenge_used  boolean not null default false,  -- the defender used Revenge for this battle
  add column def_trophies  integer not null default 0,      -- the defender's trophy change
  add column pushed        boolean not null default false;  -- raid notification sent
create index battles_active_idx on public.battles (created_at) where status = 'active';

create table public.push_subscriptions (
  endpoint    text primary key check (char_length(endpoint) between 10 and 1000),
  player_id   uuid not null references public.players(id) on delete cascade,
  p256dh      text not null check (char_length(p256dh) between 10 and 200),
  auth        text not null check (char_length(auth) between 8 and 100),
  created_at  timestamptz not null default now()
);
create index push_subscriptions_player_idx on public.push_subscriptions (player_id);

alter table public.push_subscriptions enable row level security;
create policy "read own push subscriptions" on public.push_subscriptions
  for select to authenticated using (player_id = auth.uid());
revoke all on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------
/** A player's name as the group knows it (their character's name). */
create function public._pname(p_player uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(c.name, p.display_name)
    from public.players p left join public.character_defs c on c.id = p.character_id
   where p.id = p_player
$$;

/** Troops dropped according to the recorded inputs (never more than the battle had). */
create function public._used_from_inputs(p_snapshot jsonb, p_inputs jsonb)
returns jsonb
language sql stable set search_path = ''
as $$
  with dropped as (
    select i ->> 'id' as id, count(*)::integer as n
      from jsonb_array_elements(case when jsonb_typeof(p_inputs) = 'array' then p_inputs else '[]'::jsonb end) i
     where i ->> 'a' = 'deploy' and i ->> 'kind' = 'troop'
     group by 1
  ), had as (
    select t ->> 'id' as id, (t ->> 'count')::integer as n
      from jsonb_array_elements(coalesce(p_snapshot -> 'troops', '[]'::jsonb)) t
  )
  select coalesce(jsonb_object_agg(d.id, least(d.n, h.n)), '{}'::jsonb)
    from dropped d join had h on h.id = d.id
   where least(d.n, h.n) > 0
$$;

/** Per troop, the larger of two "used" maps. */
create function public._merge_used(a jsonb, b jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, n), '{}'::jsonb)
    from (
      select k, max(n) as n
        from (
          select key as k, case when value ~ '^\d{1,6}$' then value::integer else 0 end as n
            from jsonb_each_text(case when jsonb_typeof(a) = 'object' then a else '{}'::jsonb end)
          union all
          select key, case when value ~ '^\d{1,6}$' then value::integer else 0 end
            from jsonb_each_text(case when jsonb_typeof(b) = 'object' then b else '{}'::jsonb end)
        ) u
       group by k
    ) m
   where n > 0
$$;

/**
 * Close an open battle as a loss: 0★, the attacker loses trophies (the defender
 * gets the mirror change), every troop it dropped is used up (from the inputs the
 * browser reported, or what it says it used, whichever is more).
 */
create or replace function public._close_battle_as_loss(p_battle uuid, p_used jsonb, p_reason text)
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

  v_used   := public._spend_battle_troops(b.id, public._merge_used(p_used, public._used_from_inputs(b.snapshot, b.inputs)));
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
         stars = 0, pct = 0, loot = 0, bonus = 0, trophies = v_troph, def_trophies = v_dtroph
   where id = b.id;

  return jsonb_build_object(
    'stars', 0, 'pct', 0, 'loot', 0, 'bonus', 0, 'trophies', v_troph, 'used', v_used,
    'gold', att.gold, 'heist_pct', 0, 'closed', p_reason);
end $$;

/** Close every open battle whose time is up (closed tab, crash, lost connection). */
create function public._close_all_stale_battles()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in select id from public.battles
            where status = 'active' and now() > public._battle_deadline(created_at)
            order by created_at
  loop
    perform public._close_battle_as_loss(r.id, '{}'::jsonb, 'timeout');
    n := n + 1;
  end loop;
  return n;
end $$;

-- the old per-attacker version now closes everybody's stale battles
create or replace function public._close_stale_battles(p_player uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._close_all_stale_battles();
end $$;

-- -----------------------------------------------------------------------------
-- 3. The frozen battle snapshot (+ defending heroes, hero defs and config)
-- -----------------------------------------------------------------------------
create or replace function public._battle_snapshot(p_attacker uuid, p_defender uuid, p_heroes text[], p_seed bigint)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'seed', p_seed,
    'grid', 24,
    'defender', jsonb_build_object(
      'id', dp.id, 'name', dp.display_name, 'character_id', dp.character_id,
      'town_hall_level', dp.town_hall_level, 'gold', dp.gold, 'trophies', dp.trophies),
    'buildings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'slot', b.slot, 'type', b.type, 'level', b.level,
        'x', s.grid_x, 'y', s.grid_y, 'size', s.size,
        'hp', d.hp, 'damage', d.damage, 'range_tiles', d.range_tiles, 'splash_tiles', d.splash_tiles)
        order by b.slot)
        from public.buildings b
        join public.village_slots s on s.slot = b.slot
        join public.building_defs d on d.type = b.type and d.level = b.level
       where b.player_id = dp.id and b.level > 0 and b.type <> 'walls'), '[]'::jsonb),
    'walls', (
      select jsonb_build_object(
        'level', coalesce(max(b.level), 0),
        'hp', coalesce(max(d.hp), 0),
        'rings', coalesce((select jsonb_agg(jsonb_build_object('ring', w.ring, 'points', w.points) order by w.ring)
                             from public.wall_rings w where w.unlock_th <= dp.town_hall_level), '[]'::jsonb))
        from public.buildings b
        left join public.building_defs d on d.type = b.type and d.level = b.level
       where b.player_id = dp.id and b.type = 'walls' and b.level > 0),
    'troops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'count', pt.count, 'hp', t.hp, 'dps', t.dps,
        'range_tiles', t.range_tiles, 'splash_tiles', t.splash_tiles,
        'wall_damage_x', t.wall_damage_x, 'speed', t.speed, 'target_pref', t.target_pref,
        'explodes', t.explodes, 'housing', t.housing)
        order by t.sort)
        from public.player_troops pt
        join public.troop_defs t on t.id = pt.troop_id
       where pt.player_id = p_attacker and pt.count > 0), '[]'::jsonb),
    -- the raider's heroes, in the order they were picked
    'heroes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', h.character_id, 'level', h.level, 'stars', h.stars,
        'bond_level', case when h.character_id = ap.character_id then null
                           else public._bond_level(h.bond_raids) end,
        'gear', coalesce((select jsonb_agg(jsonb_build_object('slot', g.slot, 'rarity', g.rarity, 'level', g.level)
                                           order by g.slot)
                            from public.player_gear g
                           where g.player_id = p_attacker and g.equipped_on = h.character_id), '[]'::jsonb))
        order by array_position(p_heroes, h.character_id))
        from public.player_heroes h
       where h.player_id = p_attacker and h.character_id = any (p_heroes)), '[]'::jsonb),
    -- every hero the defender has unlocked guards the village
    'def_heroes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', h.character_id, 'level', h.level, 'stars', h.stars,
        'bond_level', case when h.character_id = dp.character_id then null
                           else public._bond_level(h.bond_raids) end,
        'gear', coalesce((select jsonb_agg(jsonb_build_object('slot', g.slot, 'rarity', g.rarity, 'level', g.level)
                                           order by g.slot)
                            from public.player_gear g
                           where g.player_id = p_defender and g.equipped_on = h.character_id), '[]'::jsonb))
        order by c.sort)
        from public.player_heroes h
        join public.character_defs c on c.id = h.character_id
       where h.player_id = p_defender), '[]'::jsonb),
    'def_hero_pct', coalesce((public._econ('attacks') ->> 'defender_hero_pct')::integer, 70),
    'hero_defs', (
      select jsonb_object_agg(c.id, jsonb_build_object(
        'id', c.id, 'role', c.role, 'hp', c.hp, 'dps', c.dps, 'heal_per_sec', c.heal_per_sec,
        'heal_range_tiles', c.heal_range_tiles, 'range_tiles', c.range_tiles, 'splash_tiles', c.splash_tiles,
        'speed', c.speed, 'target_pref', c.target_pref, 'ability', c.ability,
        'ability_cooldown_seconds', c.ability_cooldown_seconds, 'ability_first_seconds', c.ability_first_seconds,
        'growth_pct', c.growth_pct))
        from public.character_defs c),
    'hero_cfg', jsonb_build_object(
      'levels', public._cfg('levels'), 'passives', public._cfg('passives'),
      'star_abilities', public._cfg('star_abilities'), 'gear', public._cfg('gear'), 'bond', public._cfg('bond'))
  )
  from public.players dp, public.players ap
  where dp.id = p_defender and ap.id = p_attacker
$$;

-- -----------------------------------------------------------------------------
-- 4. Who may attack whom
-- -----------------------------------------------------------------------------
drop function public.attack_status(uuid);
drop function public.start_battle(uuid, text[]);
drop function public._attack_block(public.players, uuid);

/**
 * Why `me` may not attack `p_target` right now, or null if they may.
 * p_revenge: one of my defenses by this player whose Revenge is unused (skips the cooldown).
 */
create function public._attack_block(me public.players, p_target uuid, p_revenge uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t       public.players;
  v_open  public.battles;
  v_last  timestamptz;
  v_cool  integer := coalesce((public._econ('attacks') ->> 'same_target_cooldown_minutes')::integer, 5);
  v_name  text;
begin
  select * into t from public.players where id = p_target;
  if not found or (t.is_bot and not public.is_admin()) then
    return jsonb_build_object('code', 'not_found', 'reason', 'Village not found.');
  end if;
  if t.id = me.id then
    return jsonb_build_object('code', 'own_village', 'reason', 'You cannot attack your own village.');
  end if;
  v_name := public._pname(t.id);

  select * into v_open from public.battles
   where attacker_id = me.id and status = 'active'
   order by created_at desc limit 1;
  if found then
    return jsonb_build_object('code', 'battle_in_progress',
      'reason', 'You already have a battle in progress (another tab or device). It closes as a loss in '
                || greatest(1, ceil(extract(epoch from public._battle_deadline(v_open.created_at) - now()) / 60))::integer
                || ' min.',
      'until', public._battle_deadline(v_open.created_at));
  end if;

  if not t.is_bot then
    if t.shield_until > now() then
      return jsonb_build_object('code', 'shielded',
        'reason', v_name || ' has a shield 🛡️ for ' || public._mins_left(t.shield_until) || ' after being raided.',
        'until', t.shield_until);
    end if;

    select * into v_open from public.battles
     where defender_id = t.id and status = 'active' and attacker_id <> me.id
     order by created_at desc limit 1;
    if found then
      return jsonb_build_object('code', 'under_attack',
        'reason', v_name || ' is being raided right now. Try again in a few minutes.',
        'until', public._battle_deadline(v_open.created_at));
    end if;

    if not public._revenge_ok(me.id, t.id, p_revenge) then
      select max(created_at) into v_last from public.battles
       where attacker_id = me.id and defender_id = t.id;
      if v_last > now() - make_interval(mins => v_cool) then
        return jsonb_build_object('code', 'cooldown',
          'reason', 'You raided ' || v_name || ' a moment ago. Attack again in '
                    || public._mins_left(v_last + make_interval(mins => v_cool)) || ' (or take Revenge from your battle log).',
          'until', v_last + make_interval(mins => v_cool));
      end if;
    end if;
  end if;
  return null;
end $$;

/** "4 min" / "1 min" (rounded up). */
create function public._mins_left(p_until timestamptz)
returns text
language sql stable set search_path = ''
as $$ select greatest(1, ceil(extract(epoch from p_until - now()) / 60))::integer || ' min' $$;

/** Is p_revenge one of my defenses against p_target whose Revenge is still unused? */
create function public._revenge_ok(p_me uuid, p_target uuid, p_revenge uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_revenge is not null and exists (
    select 1 from public.battles
     where id = p_revenge and defender_id = p_me and attacker_id = p_target
       and status = 'done' and not revenge_used)
$$;

create function public.attack_status(p_target uuid, p_revenge uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me      public.players := public._me();
  v_block jsonb;
begin
  perform public._require_linked(me);
  perform public._close_all_stale_battles();
  v_block := public._attack_block(me, p_target, p_revenge);
  return jsonb_build_object(
    'ok', v_block is null,
    'code', v_block ->> 'code',
    'reason', v_block ->> 'reason',
    'until', v_block -> 'until',
    'revenge', public._revenge_ok(me.id, p_target, p_revenge),
    'max_heroes', coalesce((public._econ('attacks') ->> 'max_heroes')::integer, 6));
end $$;

-- -----------------------------------------------------------------------------
-- 5. Start a battle / report progress / leave
-- -----------------------------------------------------------------------------
create function public.start_battle(p_target uuid, p_heroes text[] default '{}', p_revenge uuid default null)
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
  v_rev    boolean;
  v_id     uuid;
  v_snap   jsonb;
begin
  perform public._require_linked(me);
  perform public._close_all_stale_battles();
  v_block := public._attack_block(me, p_target, p_revenge);
  if v_block is not null then
    raise exception '%', v_block ->> 'reason';
  end if;
  select * into t from public.players where id = p_target for update;
  v_rev := public._revenge_ok(me.id, t.id, p_revenge);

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

  -- attacking drops your own shield
  update public.players set shield_until = null where id = me.id and shield_until is not null;
  if v_rev then
    update public.battles set revenge_used = true where id = p_revenge;
  end if;

  v_snap := public._battle_snapshot(me.id, t.id, v_heroes, v_seed);
  insert into public.battles (attacker_id, defender_id, seed, heroes, snapshot, revenge_of)
  values (me.id, t.id, v_seed, v_heroes, v_snap, case when v_rev then p_revenge end)
  returning id into v_id;

  return jsonb_build_object(
    'battle_id', v_id,
    'seed', v_seed,
    'snapshot', v_snap,
    'revenge', v_rev,
    'rewards', public._raid_preview(me.id, t.id));
end $$;

/** Valid-looking inputs only: a JSON array of at most 4,000 small objects. */
create function public._clean_inputs(p_inputs jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select case
    when jsonb_typeof(p_inputs) <> 'array' or jsonb_array_length(p_inputs) > 4000 then '[]'::jsonb
    else coalesce((select jsonb_agg(i order by o)
                     from jsonb_array_elements(p_inputs) with ordinality e(i, o)
                    where jsonb_typeof(i) = 'object' and i ->> 'a' in ('deploy', 'ability', 'end')
                      and (i ->> 't') ~ '^\d{1,5}$'), '[]'::jsonb)
  end
$$;

/** While a battle runs the browser reports its inputs, so a closed tab still uses up the dropped troops. */
create function public.battle_progress(p_battle uuid, p_inputs jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me public.players := public._me();
begin
  update public.battles
     set inputs = public._clean_inputs(p_inputs)
   where id = p_battle and attacker_id = me.id and status = 'active';
end $$;

drop function public.abandon_battle(uuid, jsonb);
/** The player left a battle (navigated away, closed the tab): closed as a loss. */
create function public.abandon_battle(p_battle uuid, p_used jsonb default '{}', p_inputs jsonb default null)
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
  if p_inputs is not null then
    update public.battles set inputs = public._clean_inputs(p_inputs) where id = p_battle and status = 'active';
  end if;
  return public._close_battle_as_loss(p_battle, p_used, 'left');   -- null if already closed
end $$;

-- -----------------------------------------------------------------------------
-- 6. Settling a battle: loot, trophies, shield, hero rewards, feed
-- -----------------------------------------------------------------------------
/**
 * Pay out a finished battle. p_result is the engine's result (from the Edge
 * Function's re-run when p_verified; from the browser for test-bot practice).
 * Caller has checked the battle is the attacker's, open and in time.
 */
create function public._settle_battle(p_battle uuid, p_inputs jsonb, p_result jsonb, p_verified boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  b        public.battles;
  att      public.players;
  def      public.players;
  owner    public.players;
  v_loot   jsonb := public._econ('raid_loot');
  v_tr     jsonb := public._econ('trophies');
  v_att    jsonb := public._econ('attacks');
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
  v_heroes text[];
  v_src    jsonb := public._cfg('shard_sources') -> 'raid_win';
  v_bond   jsonb := public._cfg('bond');
  v_shards jsonb := '{}';
  v_roys   jsonb := '[]';
  v_chests integer := 0;
  v_n      integer;
  v_roy    bigint;
  v_text   text;
  h        text;
begin
  select * into b from public.battles where id = p_battle for update;
  select * into att from public.players where id = b.attacker_id for update;
  select * into def from public.players where id = b.defender_id for update;

  -- stars from % and the Town Hall
  v_stars := (case when v_pct >= 50 then 1 else 0 end) + (case when v_th then 1 else 0 end)
           + (case when v_pct >= 100 then 1 else 0 end);

  v_used := public._spend_battle_troops(b.id, p_result -> 'used');
  -- heroes actually dropped (and brought to this battle)
  v_heroes := array(select x from jsonb_array_elements_text(
                      case when jsonb_typeof(p_result -> 'heroesUsed') = 'array' then p_result -> 'heroesUsed' else '[]'::jsonb end) x
                     where x = any (b.heroes));

  -- Gold Heist only counts if Subhash was in the battle
  if not ('subhash' = any (v_heroes)) then v_heist := 0; end if;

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

  -- raided with ≥ 1★: a short shield (real players only; test bots stay open for practice)
  if v_stars > 0 and not def.is_bot then
    update public.players
       set shield_until = now() + make_interval(mins => coalesce((v_att ->> 'shield_minutes')::integer, 5))
     where id = def.id;
  end if;

  -- hero rewards for a won raid
  if v_stars > 0 then
    foreach h in array v_heroes loop
      -- shards for each hero used
      v_n := coalesce((v_src ->> 'min')::integer, 2)
           + floor(random() * (coalesce((v_src ->> 'max')::integer, 5) - coalesce((v_src ->> 'min')::integer, 2) + 1))::integer;
      update public.player_heroes set shards = shards + v_n
       where player_id = att.id and character_id = h;
      if found then v_shards := v_shards || jsonb_build_object(h, v_n); end if;

      -- a friend's hero: +1 bond raid, and that friend earns a share of the loot
      if h is distinct from att.character_id then
        update public.player_heroes set bond_raids = bond_raids + 1
         where player_id = att.id and character_id = h;
        select * into owner from public.players where character_id = h and id <> att.id for update;
        if found and v_steal > 0 then
          v_roy := v_steal * coalesce((v_bond ->> 'friend_loot_pct')::integer, 5) / 100;
          v_roy := least(v_roy, greatest(0, public._gold_capacity(owner.id) - owner.gold));
          if v_roy > 0 then
            perform public._apply_gold(owner.id, v_roy, 'hero_loot_share', b.id,
                                       jsonb_build_object('by', att.id, 'character', h));
            v_roys := v_roys || jsonb_build_array(jsonb_build_object('player', owner.id, 'character', h, 'gold', v_roy));
          end if;
        end if;
      end if;
    end loop;

    if v_stars = 3 then
      v_chests := coalesce((public._cfg('chests') -> 'raid' ->> 'per_three_star_raid')::integer, 1);
      insert into public.player_chests (player_id, kind, source)
      select att.id, 'raid', 'raid' from generate_series(1, v_chests);
    end if;
  end if;

  update public.battles
     set status = 'done', finished_at = now(), inputs = public._clean_inputs(p_inputs),
         result = p_result || jsonb_build_object('used', v_used, 'heroesUsed', to_jsonb(v_heroes), 'verified', p_verified,
                                                 'shards', v_shards, 'chests', v_chests, 'royalties', v_roys),
         stars = v_stars, pct = v_pct, loot = v_steal, bonus = v_bonus, trophies = v_troph, def_trophies = v_dtroph,
         verified = p_verified
   where id = b.id;

  -- group feed
  if v_stars > 0 then
    v_text := '⚔️ ' || public._pname(att.id) || ' raided ' || public._pname(def.id) || ' — ' || v_stars || '★'
              || case when v_steal > 0 then ', stole ' || v_steal || ' gold' else '' end;
  else
    v_text := '🛡️ ' || public._pname(def.id) || '''s village held off ' || public._pname(att.id) || ' (' || v_pct || '%)';
  end if;
  insert into public.feed (kind, actor_id, subject_id, text, involves_bot, meta)
  values ('raid', att.id, def.id, v_text, att.is_bot or def.is_bot,
          jsonb_build_object('battle', b.id, 'stars', v_stars, 'loot', v_steal, 'pct', v_pct));
  if jsonb_array_length(v_roys) > 0 then
    insert into public.feed (kind, actor_id, subject_id, text, involves_bot, meta)
    select 'hero_share', (r ->> 'player')::uuid, att.id,
           '💚 ' || public._pname((r ->> 'player')::uuid) || ' earned ' || (r ->> 'gold') || ' gold — '
             || public._pname(att.id) || ' raided with the ' || c.name || ' hero',
           att.is_bot or def.is_bot,
           jsonb_build_object('battle', b.id, 'gold', (r ->> 'gold')::integer, 'character', r ->> 'character')
      from jsonb_array_elements(v_roys) r
      join public.character_defs c on c.id = r ->> 'character';
  end if;

  return jsonb_build_object(
    'stars', v_stars, 'pct', v_pct, 'loot', v_steal, 'bonus', v_bonus,
    'trophies', v_troph, 'used', v_used,
    'gold', (select gold from public.players where id = att.id),
    'heist_pct', v_heist, 'verified', p_verified,
    'shards', v_shards, 'chests', v_chests, 'royalties', v_roys);
end $$;

/** Test bots only: the browser's own result (practice raids still work without the Edge Function). */
create or replace function public.finish_battle(p_battle uuid, p_inputs jsonb, p_result jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me public.players := public._me();
  b  public.battles;
begin
  perform public._require_linked(me);
  select * into b from public.battles where id = p_battle for update;
  if not found or b.attacker_id <> me.id then
    raise exception 'Battle not found.';
  end if;
  if b.status <> 'active' then
    raise exception 'This battle is already over.';
  end if;
  if not exists (select 1 from public.players where id = b.defender_id and is_bot) then
    raise exception 'Raids on friends are checked by the server (Edge Function verify-battle).';
  end if;
  if now() > public._battle_deadline(b.created_at) then
    update public.battles set inputs = public._clean_inputs(p_inputs) where id = b.id;
    return public._close_battle_as_loss(b.id, p_result -> 'used', 'late');
  end if;
  return public._settle_battle(b.id, p_inputs, p_result, false);
end $$;

/**
 * The Edge Function's verified result (service role only). Idempotent: a retry
 * after success returns the stored result.
 */
create function public.settle_verified_battle(p_battle uuid, p_attacker uuid, p_inputs jsonb, p_result jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  b public.battles;
begin
  select * into b from public.battles where id = p_battle for update;
  if not found or b.attacker_id <> p_attacker then
    raise exception 'Battle not found.';
  end if;
  if b.status <> 'active' then
    return jsonb_build_object(
      'stars', b.stars, 'pct', b.pct, 'loot', b.loot, 'bonus', b.bonus, 'trophies', b.trophies,
      'used', coalesce(b.result -> 'used', '{}'::jsonb),
      'gold', (select gold from public.players where id = b.attacker_id),
      'heist_pct', 0, 'verified', b.verified, 'closed', b.result ->> 'closed', 'already', true,
      'shards', coalesce(b.result -> 'shards', '{}'::jsonb), 'chests', coalesce((b.result ->> 'chests')::integer, 0),
      'royalties', coalesce(b.result -> 'royalties', '[]'::jsonb));
  end if;
  if now() > public._battle_deadline(b.created_at) then
    update public.battles set inputs = public._clean_inputs(p_inputs) where id = b.id;
    return public._close_battle_as_loss(b.id, p_result -> 'used', 'late');
  end if;
  return public._settle_battle(b.id, p_inputs, p_result, true);
end $$;

/** What the Edge Function needs to re-run a battle (service role only). */
create function public.battle_for_verify(p_battle uuid, p_attacker uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', b.id, 'status', b.status, 'snapshot', b.snapshot, 'heroes', to_jsonb(b.heroes))
    from public.battles b
   where b.id = p_battle and b.attacker_id = p_attacker
$$;

-- -----------------------------------------------------------------------------
-- 7. Battle log + replays
-- -----------------------------------------------------------------------------
create function public.get_battle_log()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me public.players := public._me();
  v_admin boolean := public.is_admin();
begin
  perform public._require_linked(me);
  perform public._close_all_stale_battles();
  return jsonb_build_object(
    'defenses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'other', b.attacker_id, 'name', public._pname(b.attacker_id),
        'character_id', a.character_id, 'is_bot', a.is_bot,
        'stars', b.stars, 'pct', b.pct, 'loot', b.loot, 'trophies', b.def_trophies,
        'closed', b.result ->> 'closed', 'at', coalesce(b.finished_at, b.created_at),
        'replay', b.inputs is not null and b.snapshot ? 'hero_defs',
        'revenge', not b.revenge_used and (not a.is_bot or v_admin),
        'new', coalesce(b.finished_at, b.created_at) > coalesce(me.battle_log_seen_at, '-infinity'::timestamptz))
        order by b.created_at desc)
        from (select * from public.battles
               where defender_id = me.id and status = 'done'
               order by created_at desc limit 30) b
        join public.players a on a.id = b.attacker_id
       where not a.is_bot or v_admin), '[]'::jsonb),
    'attacks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'other', b.defender_id, 'name', public._pname(b.defender_id),
        'character_id', d.character_id, 'is_bot', d.is_bot,
        'stars', b.stars, 'pct', b.pct, 'loot', b.loot + b.bonus, 'trophies', b.trophies,
        'closed', b.result ->> 'closed', 'at', coalesce(b.finished_at, b.created_at),
        'replay', b.inputs is not null and b.snapshot ? 'hero_defs', 'revenge', false, 'new', false)
        order by b.created_at desc)
        from (select * from public.battles
               where attacker_id = me.id and status = 'done'
               order by created_at desc limit 30) b
        join public.players d on d.id = b.defender_id), '[]'::jsonb),
    'unseen', (select count(*) from public.battles b join public.players a on a.id = b.attacker_id
                where b.defender_id = me.id and b.status = 'done' and (not a.is_bot or v_admin)
                  and coalesce(b.finished_at, b.created_at) > coalesce(me.battle_log_seen_at, '-infinity'::timestamptz)),
    'shield_until', me.shield_until);
end $$;

create function public.mark_battle_log_seen()
returns void
language plpgsql security definer set search_path = ''
as $$
declare me public.players := public._me();
begin
  update public.players set battle_log_seen_at = now() where id = me.id;
end $$;

/** Everything a replay needs (attacker, defender or admin). */
create function public.get_battle_replay(p_battle uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me public.players := public._me();
  b  public.battles;
begin
  perform public._require_linked(me);
  select * into b from public.battles where id = p_battle;
  if not found or b.status <> 'done' or not (b.attacker_id = me.id or b.defender_id = me.id or public.is_admin()) then
    raise exception 'Replay not found.';
  end if;
  if b.inputs is null or not (b.snapshot ? 'hero_defs') then
    raise exception 'This battle has no replay (it is from before replays existed).';
  end if;
  return jsonb_build_object(
    'id', b.id, 'snapshot', b.snapshot, 'inputs', b.inputs, 'result', b.result,
    'stars', b.stars, 'pct', b.pct, 'loot', b.loot, 'bonus', b.bonus,
    'trophies', b.trophies, 'def_trophies', b.def_trophies, 'verified', b.verified,
    'closed', b.result ->> 'closed', 'at', coalesce(b.finished_at, b.created_at),
    'attacker', jsonb_build_object('id', b.attacker_id, 'name', public._pname(b.attacker_id),
                                   'character_id', (select character_id from public.players where id = b.attacker_id)),
    'defender', jsonb_build_object('id', b.defender_id, 'name', public._pname(b.defender_id),
                                   'character_id', (select character_id from public.players where id = b.defender_id)));
end $$;

-- -----------------------------------------------------------------------------
-- 8. Web push
-- -----------------------------------------------------------------------------
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me public.players := public._me();
begin
  perform public._require_linked(me);
  if p_endpoint !~ '^https://' then
    raise exception 'Not a push endpoint.';
  end if;
  insert into public.push_subscriptions (endpoint, player_id, p256dh, auth)
  values (p_endpoint, me.id, p_p256dh, p_auth)
  on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth,
                                       created_at = now();
  -- at most 5 devices per player
  delete from public.push_subscriptions
   where player_id = me.id
     and endpoint not in (select endpoint from public.push_subscriptions
                           where player_id = me.id order by created_at desc limit 5);
end $$;

create function public.delete_push_subscription(p_endpoint text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me public.players := public._me();
begin
  delete from public.push_subscriptions where endpoint = p_endpoint and player_id = me.id;
end $$;

/**
 * The raid notification for a settled battle, or null (bot, no devices, already
 * sent, or the defender's 3 a day are used). Service role only (Edge Function).
 */
create function public.take_raid_push(p_battle uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  b      public.battles;
  def    public.players;
  v_max  integer := coalesce((public._econ('attacks') ->> 'push_per_day')::integer, 3);
  v_subs jsonb;
  v_name text;
begin
  select * into b from public.battles where id = p_battle for update;
  if not found or b.status <> 'done' or b.pushed then return null; end if;
  select * into def from public.players where id = b.defender_id for update;
  if def.is_bot or b.result ? 'closed' then return null; end if;
  if def.push_day = public._ist_today() and def.push_count >= v_max then return null; end if;
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth))
    into v_subs from public.push_subscriptions where player_id = def.id;
  if v_subs is null then return null; end if;

  update public.battles set pushed = true where id = b.id;
  update public.players
     set push_count = case when push_day = public._ist_today() then push_count + 1 else 1 end,
         push_day = public._ist_today()
   where id = def.id;

  v_name := public._pname(b.attacker_id);
  return jsonb_build_object(
    'title', case when b.stars > 0 then '⚔️ ' || v_name || ' raided you!' else '🛡️ ' || v_name || ' attacked you!' end,
    'body', case when b.stars > 0
                 then b.stars || '★, stole ' || b.loot || ' gold. Tap for the replay and Revenge.'
                 else 'Your village held (' || b.pct || '%). Tap for the replay.' end,
    'url', '/village?log=1',
    'subscriptions', v_subs);
end $$;

/** Forget a device the push service says is gone (service role only). */
create function public.drop_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$ delete from public.push_subscriptions where endpoint = p_endpoint $$;

-- -----------------------------------------------------------------------------
-- 9. LAUNCH RESET also clears shields, push counters and the log badge
-- -----------------------------------------------------------------------------
create or replace function public.admin_launch_reset(p_confirm text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_start  bigint := coalesce((public._econ('start') ->> 'gold')::bigint, 1000);
  v_bots   integer;
  v_bat    integer;
  v_feed   integer;
  v_tx     integer;
  v_n      integer := 0;
  p        record;
begin
  perform public._require_admin();
  if p_confirm is distinct from 'RESET' then
    raise exception 'Type RESET to confirm.';
  end if;

  delete from public.players where is_bot;
  get diagnostics v_bots = row_count;

  delete from public.battles;
  get diagnostics v_bat = row_count;
  delete from public.feed;
  get diagnostics v_feed = row_count;
  delete from public.transactions;
  get diagnostics v_tx = row_count;
  update public.game_settings set champion_player_id = null, champion_until = null;

  for p in select id from public.players where not is_bot order by map_spot for update loop
    delete from public.player_troops    where player_id = p.id;
    delete from public.player_chests    where player_id = p.id;
    delete from public.player_gear      where player_id = p.id;
    delete from public.player_heroes    where player_id = p.id;
    delete from public.player_obstacles where player_id = p.id;
    delete from public.buildings        where player_id = p.id;

    update public.players
       set town_hall_level = 1, trophies = 0, weekly_trophies = 0, gold = 0,
           daily_bonus_on = null, daily_chest_on = null,
           shield_until = null, battle_log_seen_at = null, push_day = null, push_count = 0
     where id = p.id;
    perform public._sync_slots(p.id);
    update public.buildings set level = 1, last_collected_at = now() where player_id = p.id;
    perform public._grant_starter_hero(p.id);
    perform public._apply_gold(p.id, v_start, 'launch_reset', null, '{}'::jsonb);
    v_n := v_n + 1;
  end loop;

  perform public._admin_log('launch_reset', jsonb_build_object(
    'bots_deleted', v_bots, 'battles_deleted', v_bat, 'feed_deleted', v_feed,
    'transactions_deleted', v_tx, 'players_reset', v_n, 'start_gold', v_start));

  return jsonb_build_object('bots_deleted', v_bots, 'battles_deleted', v_bat, 'feed_deleted', v_feed,
                            'players_reset', v_n, 'start_gold', v_start);
end $$;

-- -----------------------------------------------------------------------------
-- 10. pg_cron: close stale battles every minute (if the extension is enabled)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'gang-clash-close-stale-battles';
    perform cron.schedule('gang-clash-close-stale-battles', '* * * * *', 'select public._close_all_stale_battles()');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 11. Grants
-- -----------------------------------------------------------------------------
revoke all on function public._pname(uuid) from public, anon, authenticated;
revoke all on function public._used_from_inputs(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public._merge_used(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public._close_all_stale_battles() from public, anon, authenticated;
revoke all on function public._attack_block(public.players, uuid, uuid) from public, anon, authenticated;
revoke all on function public._mins_left(timestamptz) from public, anon, authenticated;
revoke all on function public._revenge_ok(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public._clean_inputs(jsonb) from public, anon, authenticated;
revoke all on function public._settle_battle(uuid, jsonb, jsonb, boolean) from public, anon, authenticated;

-- browser
revoke all on function public.attack_status(uuid, uuid) from public, anon;
grant execute on function public.attack_status(uuid, uuid) to authenticated;
revoke all on function public.start_battle(uuid, text[], uuid) from public, anon;
grant execute on function public.start_battle(uuid, text[], uuid) to authenticated;
revoke all on function public.battle_progress(uuid, jsonb) from public, anon;
grant execute on function public.battle_progress(uuid, jsonb) to authenticated;
revoke all on function public.abandon_battle(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.abandon_battle(uuid, jsonb, jsonb) to authenticated;
revoke all on function public.get_battle_log() from public, anon;
grant execute on function public.get_battle_log() to authenticated;
revoke all on function public.mark_battle_log_seen() from public, anon;
grant execute on function public.mark_battle_log_seen() to authenticated;
revoke all on function public.get_battle_replay(uuid) from public, anon;
grant execute on function public.get_battle_replay(uuid) to authenticated;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- Edge Function only (service role key, never in the browser)
revoke all on function public.settle_verified_battle(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.settle_verified_battle(uuid, uuid, jsonb, jsonb) to service_role;
revoke all on function public.battle_for_verify(uuid, uuid) from public, anon, authenticated;
grant execute on function public.battle_for_verify(uuid, uuid) to service_role;
revoke all on function public.take_raid_push(uuid) from public, anon, authenticated;
grant execute on function public.take_raid_push(uuid) to service_role;
revoke all on function public.drop_push_subscription(text) from public, anon, authenticated;
grant execute on function public.drop_push_subscription(text) to service_role;

commit;
