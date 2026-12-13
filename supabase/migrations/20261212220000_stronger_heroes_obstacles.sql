-- =============================================================================
-- Gang Clash: stronger heroes + clearable obstacles (visual polish update)
--
-- Run AFTER 20261212210000_phase3b_battles.sql.
--
--   * HEROES STRONGER: hero HP about 2–3× a Giant's (900), damage about 3× a
--     Brawler's (22) or more; every ability ~60% stronger (damage, healing,
--     duration), including the 3★ / 5★ upgrades. Balance sim re-run: one
--     hero + half an army still wins (1★+) against TH1–3 test bots.
--   * OBSTACLES: a fixed set of rocks, bushes, trees, dead trees, mushrooms
--     and flower patches round every village (game_settings.village_obstacles,
--     same spots for everyone). Tap one to clear it for a small gold reward
--     (economy_config.obstacles); it grows back after a while.
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.battles') is null then
    raise exception 'Run 20261212210000_phase3b_battles.sql first.';
  end if;
  if to_regclass('public.player_obstacles') is not null then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Stronger heroes
-- -----------------------------------------------------------------------------
update public.character_defs set hp = 2200, dps = 90,
  ability = '{"damage": 960, "buff_pct": 30, "buff_seconds": 8, "buff_radius_tiles": 3}',
  ability_desc = '960 damage to one target, and all allies within 3 tiles deal +30% damage for 8s.'
 where id = 'hemanshu';
update public.character_defs set hp = 3000, dps = 45,
  ability = '{"seconds": 10, "taunt_radius_tiles": 6, "damage_reduction_pct": 50}',
  ability_desc = 'All defenses within 6 tiles must target him for 10s, and he takes 50% less damage.'
 where id = 'shailendra';
update public.character_defs set hp = 1600, dps = 70,
  ability = '{"damage": 400, "max_targets": 5, "radius_tiles": 6}',
  ability_desc = '400 damage to up to 5 buildings within 6 tiles.'
 where id = 'aarya';
update public.character_defs set hp = 1800, dps = 75,
  ability = '{"loot_bonus_pct": 20, "untargetable_seconds": 5}',
  ability_desc = 'Dashes to the nearest gold building, is untargetable for 5s, and that building drops +20% loot.'
 where id = 'subhash';
update public.character_defs set hp = 1800, dps = 66,
  ability = '{"damage": 720, "radius_tiles": 2, "delay_seconds": 1}',
  ability_desc = 'After a 1s warning circle, 720 splash damage in a 2-tile radius.'
 where id = 'nirmal';
update public.character_defs set hp = 2000, heal_per_sec = 70,
  ability = '{"seconds": 5, "heal_total": 1280, "radius_tiles": 4}',
  ability_desc = 'Heals all allies within 4 tiles for a total of 1,280 HP over 5s.'
 where id = 'kanishka';

update public.hero_progression_config
   set value = '{
     "hemanshu":   {"3": {"label": "Rage Slash hits 2 targets", "ability": {"targets": 2}},
                    "5": {"label": "Rage buff lasts 13s", "ability": {"buff_seconds": 13}}},
     "shailendra": {"3": {"label": "Iron Wall lasts 14s", "ability": {"seconds": 14}},
                    "5": {"label": "Iron Wall reflects 20% damage", "ability": {"reflect_pct": 20}}},
     "aarya":      {"3": {"label": "Arrow Rain hits 7 buildings", "ability": {"max_targets": 7}},
                    "5": {"label": "Arrow Rain also slows defenses (−30% fire rate, 6s)", "ability": {"slow_pct": 30, "slow_seconds": 6}}},
     "subhash":    {"3": {"label": "Gold Heist +35% loot", "ability": {"loot_bonus_pct": 35}},
                    "5": {"label": "Gold Heist steals from 2 buildings", "ability": {"targets": 2}}},
     "nirmal":     {"3": {"label": "Meteor hits twice", "ability": {"hits": 2}},
                    "5": {"label": "Meteor leaves burning ground (64/s, 6s)", "ability": {"burn_dps": 64, "burn_seconds": 6}}},
     "kanishka":   {"3": {"label": "Healing Bloom adds a 320 HP shield (8s)", "ability": {"shield_hp": 320, "shield_seconds": 8}},
                    "5": {"label": "Healing Bloom revives one fallen troop", "ability": {"revives": 1}}}
   }'::jsonb
 where key = 'star_abilities';

-- -----------------------------------------------------------------------------
-- 2. Obstacles (same spots in every village, outside the walls)
-- -----------------------------------------------------------------------------
alter table public.game_settings add column village_obstacles jsonb not null default '[]'::jsonb;
update public.game_settings set village_obstacles = '[
  {"id": 1,  "kind": "rock",      "x": -2, "y": 8},
  {"id": 2,  "kind": "tree",      "x": -3, "y": 13},
  {"id": 3,  "kind": "bush",      "x": -1, "y": 16},
  {"id": 4,  "kind": "mushroom",  "x": 3,  "y": 22},
  {"id": 5,  "kind": "dead_tree", "x": 5,  "y": 24},
  {"id": 6,  "kind": "rock",      "x": 17, "y": 23},
  {"id": 7,  "kind": "bush",      "x": 18, "y": 25},
  {"id": 8,  "kind": "tree",      "x": 22, "y": 18},
  {"id": 9,  "kind": "mushroom",  "x": 25, "y": 11},
  {"id": 10, "kind": "rock",      "x": 25, "y": 6},
  {"id": 11, "kind": "dead_tree", "x": 24, "y": 1},
  {"id": 12, "kind": "bush",      "x": 8,  "y": -2},
  {"id": 13, "kind": "tree",      "x": 13, "y": -3},
  {"id": 14, "kind": "mushroom",  "x": 2,  "y": -2},
  {"id": 15, "kind": "rock",      "x": 22, "y": 25},
  {"id": 16, "kind": "bush",      "x": 26, "y": 15},
  {"id": 17, "kind": "flowers",   "x": 6,  "y": -3},
  {"id": 18, "kind": "flowers",   "x": -3, "y": 2}
]'::jsonb;

insert into public.economy_config (key, value)
values ('obstacles', '{"respawn_hours": 8,
  "reward": {"mushroom": 5, "flowers": 5, "bush": 8, "rock": 12, "tree": 15, "dead_tree": 20}}')
on conflict (key) do nothing;

create table public.player_obstacles (
  player_id   uuid not null references public.players(id) on delete cascade,
  obstacle_id integer not null,
  cleared_at  timestamptz not null default now(),
  primary key (player_id, obstacle_id)
);
alter table public.player_obstacles enable row level security;
create policy "own cleared obstacles" on public.player_obstacles
  for select to authenticated
  using (public.is_allowed() and (player_id = auth.uid() or public.is_admin()));

/** Obstacles cleared and not grown back yet: {"<id>": "<grows back at>"} */
create function public._cleared_obstacles(p_player uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(o.obstacle_id::text,
           o.cleared_at + make_interval(hours => coalesce((public._econ('obstacles') ->> 'respawn_hours')::integer, 8))),
         '{}'::jsonb)
    from public.player_obstacles o
   where o.player_id = p_player
     and o.cleared_at + make_interval(hours => coalesce((public._econ('obstacles') ->> 'respawn_hours')::integer, 8)) > now()
$$;

create function public.clear_obstacle(p_obstacle integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me       public.players := public._me();
  v_kind   text;
  v_cfg    jsonb := public._econ('obstacles');
  v_hours  integer := coalesce((v_cfg ->> 'respawn_hours')::integer, 8);
  v_reward bigint;
  v_room   bigint;
begin
  perform public._require_linked(me);
  select o ->> 'kind' into v_kind
    from public.game_settings g, jsonb_array_elements(g.village_obstacles) o
   where (o ->> 'id')::integer = p_obstacle
   limit 1;
  if v_kind is null then
    raise exception 'Nothing to clear there.';
  end if;
  if exists (select 1 from public.player_obstacles
              where player_id = me.id and obstacle_id = p_obstacle
                and cleared_at + make_interval(hours => v_hours) > now()) then
    raise exception 'Already cleared. It grows back later.';
  end if;

  insert into public.player_obstacles (player_id, obstacle_id, cleared_at)
  values (me.id, p_obstacle, now())
  on conflict (player_id, obstacle_id) do update set cleared_at = now();

  v_room   := greatest(0, public._gold_capacity(me.id) - me.gold);
  v_reward := least(coalesce((v_cfg -> 'reward' ->> v_kind)::bigint, 5), v_room);
  if v_reward > 0 then
    perform public._apply_gold(me.id, v_reward, 'obstacle', null,
                               jsonb_build_object('obstacle', p_obstacle, 'kind', v_kind));
  end if;
  return jsonb_build_object('reward', v_reward, 'kind', v_kind,
                            'gold', (select gold from public.players where id = me.id),
                            'cleared', public._cleared_obstacles(me.id));
end $$;

-- the village JSON carries the obstacle spots (layout) and which are cleared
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
    'hero_upgrades', (select count(*) from public.player_heroes h
                       where h.player_id = p.id and h.upgrade_ends_at is not null),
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
    'layout', jsonb_build_object(
      'paths', (select g.village_paths from public.game_settings g limit 1),
      'obstacles', (select g.village_obstacles from public.game_settings g limit 1),
      'slots', (select jsonb_agg(jsonb_build_object(
                  'slot', s.slot, 'type', s.building_type, 'unlock_th', s.unlock_th,
                  'x', s.grid_x, 'y', s.grid_y, 'size', s.size) order by s.slot)
                  from public.village_slots s),
      'walls', (select jsonb_agg(to_jsonb(w) order by w.ring) from public.wall_rings w)),
    'cleared_obstacles', public._cleared_obstacles(p.id),
    'obstacle_rewards', public._econ('obstacles') -> 'reward',
    'army', jsonb_build_object(
      'capacity', public._army_capacity(p.id),
      'used',     public._army_used(p.id),
      'troops',   coalesce((select jsonb_object_agg(pt.troop_id, pt.count)
                              from public.player_troops pt where pt.player_id = p.id and pt.count > 0), '{}'::jsonb))
  )
  from public.players p
  where p.id = p_player
$$;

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

  delete from public.player_troops    where player_id = p.id;
  delete from public.player_chests    where player_id = p.id;
  delete from public.player_gear      where player_id = p.id;
  delete from public.player_heroes    where player_id = p.id;
  delete from public.player_obstacles where player_id = p.id;
  delete from public.buildings        where player_id = p.id;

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

revoke all on function public._cleared_obstacles(uuid) from public, anon, authenticated;
revoke all on function public._village_json(uuid) from public, anon, authenticated;
revoke all on function public.clear_obstacle(integer) from public, anon;
grant execute on function public.clear_obstacle(integer) to authenticated;
revoke all on function public.admin_reset_my_progress() from public, anon;
grant execute on function public.admin_reset_my_progress() to authenticated;
grant select on public.player_obstacles to authenticated;

commit;
