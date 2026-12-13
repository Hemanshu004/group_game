-- =============================================================================
-- Gang Clash: Phase 3A — short timers, troops, instant training
--
-- Run AFTER 20261212190000_one_village_layout.sql.
--
--   * TIMERS: every building and hero upgrade takes 1–5 minutes, scaling with
--     level (lowest level 1 min → highest 5 min, in 15 s steps). Upgrades that
--     are running longer than their new time are shortened.
--   * PACING: with short timers, gold is the limit. Pacing sim (casual player,
--     4 visits/day, no raids): max Town Hall in ~5.3 days with the old costs;
--     building + hero-level costs go up 40% (rounded to 50) → ~6.5 days, the
--     same pace as before (6.9). Hero unlock prices are unchanged.
--   * TROOPS (troop_defs): Brawler, Archer (4 tiles), Bomber (explodes on walls,
--     dies doing it), Giant (defenses only). New column `explodes`.
--   * TRAINING IS INSTANT: tap = pay gold, the troop joins your Army Camps.
--     No timer, no queue: troop_training, cancel_training and train_seconds
--     are removed (any queued troops are finished now, nothing is lost).
--     Troops used in a battle are removed by the battle (Phase 3B).
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.village_colors') is null then
    raise exception 'Run 20261212190000_one_village_layout.sql first.';
  end if;
  if to_regclass('public.troop_training') is null then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Timers: 60 s at the lowest level → 300 s at the highest, per type
--    (Town Hall and Hero Hall start at level 1 for free, so their scale starts at 2)
-- -----------------------------------------------------------------------------
update public.building_defs d
   set build_seconds = case
         when d.level < m.lo then 0
         else 60 + (round(240.0 * (d.level - m.lo) / greatest(1, m.max_level - m.lo) / 15) * 15)::integer
       end
  from (select type, max(level) as max_level,
               case when type in ('town_hall', 'hero_hall') then 2 else 1 end as lo
          from public.building_defs group by type) m
 where m.type = d.type;

update public.hero_level_defs
   set build_seconds = case when level < 2 then 0
                            else 60 + (round(240.0 * (level - 2) / 8 / 15) * 15)::integer end;

-- Upgrades already running longer than the new time are shortened
update public.buildings b
   set upgrade_ends_at = b.upgrade_started_at + make_interval(secs => d.build_seconds)
  from public.building_defs d
 where d.type = b.type and d.level = b.level + 1
   and b.upgrade_ends_at is not null
   and b.upgrade_ends_at > b.upgrade_started_at + make_interval(secs => d.build_seconds);

update public.player_heroes h
   set upgrade_ends_at = h.upgrade_started_at + make_interval(secs => l.build_seconds)
  from public.hero_level_defs l
 where l.level = h.level + 1
   and h.upgrade_ends_at is not null
   and h.upgrade_ends_at > h.upgrade_started_at + make_interval(secs => l.build_seconds);

-- -----------------------------------------------------------------------------
-- 2. Costs +40% (gold is now the main limit; keeps medium pacing)
-- -----------------------------------------------------------------------------
update public.building_defs
   set cost = (round(cost * 1.4 / 50) * 50)::integer
 where cost > 0;
update public.hero_level_defs
   set cost = (round(cost * 1.4 / 50) * 50)::integer
 where cost > 0;

-- -----------------------------------------------------------------------------
-- 3. Troops
-- -----------------------------------------------------------------------------
alter table public.troop_defs add column explodes boolean not null default false;  -- dies when it attacks
comment on column public.troop_defs.dps is
  'Damage per second; for troops that explode (Bomber) the one-time blast damage (× wall_damage_x on walls).';

update public.troop_defs t
   set description = v.description, housing = v.housing, hp = v.hp, dps = v.dps,
       range_tiles = v.range_tiles, splash_tiles = v.splash_tiles, wall_damage_x = v.wall_x,
       speed = v.speed, target_pref = v.target, cost = v.cost, barracks_level = v.bar, explodes = v.boom
  from (values
    ('brawler', 'Cheap melee fighter. Runs at the nearest building.',
       1, 120,  22, 0.0, 0.0,  1, 'medium', 'nearest',  15, 1, false),
    ('archer',  'Shoots from 4 tiles away. Low HP: keep them behind the brawlers.',
       1,  55,  18, 4.0, 0.0,  1, 'medium', 'nearest',  25, 2, false),
    ('bomber',  'Runs at the walls and explodes: huge wall damage (10x), but the bomber is gone.',
       2,  45, 300, 0.0, 1.0, 10, 'fast',   'walls',    50, 3, true),
    ('giant',   'Slow, with lots of HP. Only targets defenses.',
       5, 900,  20, 0.0, 0.0,  1, 'slow',   'defenses', 150, 4, false)
  ) as v(id, description, housing, hp, dps, range_tiles, splash_tiles, wall_x, speed, target, cost, bar, boom)
 where t.id = v.id;

-- -----------------------------------------------------------------------------
-- 4. Instant training: finish every queued troop now, then drop the queue
-- -----------------------------------------------------------------------------
insert into public.player_troops (player_id, troop_id, count)
select player_id, troop_id, sum(count - done)
  from public.troop_training
 where count > done
 group by player_id, troop_id
on conflict (player_id, troop_id) do update set count = public.player_troops.count + excluded.count;

drop function public.cancel_training(bigint);
drop function public._resequence_training(uuid);
drop function public._finish_training(uuid);
drop table public.troop_training;
alter table public.troop_defs drop column train_seconds;

create or replace function public._army_used(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(pt.count * td.housing), 0)::integer
    from public.player_troops pt
    join public.troop_defs td on td.id = pt.troop_id
   where pt.player_id = p_player
$$;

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

-- Tap a troop card: pay and the troop joins the army right away
drop function public.train_troops(text, integer);
create function public.train_troops(p_troop text, p_count integer default 1)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p      public.players;
  td     public.troop_defs;
  v_bar  integer;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id for update;

  select * into td from public.troop_defs where id = p_troop;
  if not found then raise exception 'Unknown troop.'; end if;
  if p_count is null or p_count < 1 or p_count > 50 then
    raise exception 'Train between 1 and 50 at a time.';
  end if;
  v_bar := coalesce((select max(level) from public.buildings
                      where player_id = p.id and type = 'barracks'), 0);
  if v_bar < td.barracks_level then
    raise exception 'Needs Barracks level %.', td.barracks_level;
  end if;
  if public._army_used(p.id) + p_count * td.housing > public._army_capacity(p.id) then
    raise exception 'Not enough room in your Army Camps.';
  end if;

  perform public._apply_gold(p.id, -(td.cost * p_count)::bigint, 'train_troops', null,
                             jsonb_build_object('troop', td.id, 'count', p_count));
  insert into public.player_troops (player_id, troop_id, count)
  values (p.id, td.id, p_count)
  on conflict (player_id, troop_id) do update set count = public.player_troops.count + excluded.count;

  return public._village_json(p.id);
end $$;

create or replace function public._village_json(p_player uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'server_now',    now(),
    'player',        to_jsonb(p),
    'player_level',  public._player_level(p.id),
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
    ), '[]'::jsonb),
    'wall_rings', coalesce((select jsonb_agg(to_jsonb(w) order by w.ring)
                              from public.wall_rings w where w.unlock_th <= p.town_hall_level), '[]'::jsonb),
    -- the whole (shared) layout, so scenery and heroes keep clear of future buildings
    'layout', jsonb_build_object(
      'paths', (select g.village_paths from public.game_settings g limit 1),
      'slots', (select jsonb_agg(jsonb_build_object(
                  'slot', s.slot, 'type', s.building_type, 'unlock_th', s.unlock_th,
                  'x', s.grid_x, 'y', s.grid_y, 'size', s.size) order by s.slot)
                  from public.village_slots s),
      'walls', (select jsonb_agg(to_jsonb(w) order by w.ring) from public.wall_rings w)),
    'army', jsonb_build_object(
      'capacity', public._army_capacity(p.id),
      'used',     public._army_used(p.id),
      'troops',   coalesce((select jsonb_object_agg(pt.troop_id, pt.count)
                              from public.player_troops pt where pt.player_id = p.id and pt.count > 0), '{}'::jsonb))
  )
  from public.players p
  where p.id = p_player
$$;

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

create or replace function public.admin_reset_my_progress()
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
-- 5. Security
-- -----------------------------------------------------------------------------
revoke all on function public.train_troops(text, integer) from public, anon;
grant execute on function public.train_troops(text, integer) to authenticated;

commit;
