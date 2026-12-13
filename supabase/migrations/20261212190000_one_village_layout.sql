-- =============================================================================
-- Gang Clash: one village layout for everyone + village colours
--
-- Run AFTER 20261212170000_starter_hero_rule.sql. Works whether or not
-- 20261212180000_unique_villages.sql was run (if it was, its layout templates
-- are removed again; if it wasn't, you may skip that file).
--
--   * Every village uses the same compact layout: a tight outer wall round the
--     town, an inner ring round the Town Hall (TH5), the army buildings and the
--     Hero Hall just outside the wall. Grid is now 24×24 (decorations outside).
--   * Positions live on village_slots again; wall rings are outlines (points).
--   * village_colors: one colour pair per character (roofs/banners/wall trim
--     + flags), editable by the admin in Dev tools.
--   * Player level (shown in the top bar) = 1 + every upgrade done
--     (building levels above 1, hero levels above 1, heroes unlocked).
--   * my_status(): gold storage, builders and player level for the top bar.
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'admin_reset_my_progress'
                   and pronamespace = 'public'::regnamespace) then
    raise exception 'Run 20261212170000_starter_hero_rule.sql first.';
  end if;
  if to_regclass('public.village_colors') is not null then
    raise exception 'public.village_colors already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Remove the per-player layout templates (only there if 20261212180000 ran)
-- -----------------------------------------------------------------------------
drop trigger  if exists players_pick_layout on public.players;
drop function if exists public.admin_set_layout(uuid, smallint);
drop function if exists public._players_pick_layout();
drop function if exists public._default_layout(uuid);
alter table public.players drop column if exists layout_id;
drop table if exists public.layout_walls, public.layout_slots, public.village_layouts;

-- -----------------------------------------------------------------------------
-- 2. The one layout (24×24). Buildings keep their slot and level.
--    Inside the outer wall (1,1)-(18,18): Town Hall in the middle with a 1-tile
--    yard, then a ring of 3×3 buildings. Outside: barracks + army camps (east),
--    Hero Hall (south, facing the road).
-- -----------------------------------------------------------------------------
alter table public.village_slots
  add column if not exists grid_x smallint,
  add column if not exists grid_y smallint,
  add column if not exists size   smallint;

update public.village_slots s
   set grid_x = v.x, grid_y = v.y, size = v.size
  from (values
    ( 1,  8,  8,  4),   -- Town Hall
    ( 2,  2,  2,  3),   -- Gold Mine 1
    ( 3,  2, 11,  3),   -- Cannon 1
    ( 4,  2,  6,  3),   -- Gold Vault 1
    ( 5,  9, 21,  3),   -- Hero Hall (outside, by the road)
    ( 6, 21,  3,  3),   -- Barracks (outside)
    ( 7, 21,  8,  3),   -- Army Camp 1 (outside)
    ( 8,  1,  1, 18),   -- Walls: the outer ring's bounding box
    ( 9,  6,  2,  3),   -- Archer Tower 1
    (10,  2, 15,  3),   -- Voice Studio
    (11, 15,  2,  3),   -- Gold Mine 2 (TH6)
    (12, 15,  6,  3),   -- Cannon 2 (TH3)
    (13, 21, 13,  3),   -- Army Camp 2 (TH4, outside)
    (14,  6, 15,  3),   -- Bomb Tower (TH4)
    (15, 15, 11,  3),   -- Gold Vault 2 (TH5)
    (16, 15, 15,  3),   -- Gold Mine 3 (TH8)
    (17, 11, 15,  3),   -- Archer Tower 2 (TH6)
    (18, 11,  2,  3)    -- Cannon 3 (TH7)
  ) as v(slot, x, y, size)
 where s.slot = v.slot;

do $$
begin
  if exists (select 1 from public.village_slots where grid_x is null) then
    raise exception 'A village slot has no position: unexpected slot rows.';
  end if;
end $$;

alter table public.village_slots
  alter column grid_x set not null,
  alter column grid_y set not null,
  alter column size   set not null;

-- Wall rings: closed outlines of axis-aligned corner points
drop table if exists public.wall_rings;
create table public.wall_rings (
  ring       smallint primary key,
  unlock_th  smallint not null,
  points     jsonb not null check (jsonb_typeof(points) = 'array')
);
insert into public.wall_rings (ring, unlock_th, points) values
  (1, 2, '[[1, 1], [18, 1], [18, 18], [1, 18]]'),   -- outer ring round the town (68 segments)
  (2, 5, '[[6, 6], [13, 6], [13, 13], [6, 13]]');   -- inner ring round the Town Hall (28 segments)

-- Paths (2 tiles wide): a road round the two front sides of the wall
alter table public.game_settings
  add column village_paths jsonb not null default '[[[19, -4], [19, 19], [-4, 19]], [[14, 19], [14, 27]]]'::jsonb;

-- -----------------------------------------------------------------------------
-- 3. Village colours per character (roofs, banners, wall trim; flags)
-- -----------------------------------------------------------------------------
create table public.village_colors (
  character_id  text primary key references public.character_defs(id) on delete cascade,
  roof          text not null check (roof ~ '^#[0-9a-fA-F]{6}$'),
  flag          text not null check (flag ~ '^#[0-9a-fA-F]{6}$'),
  updated_at    timestamptz not null default now()
);

insert into public.village_colors (character_id, roof, flag)
select c.id, v.roof, v.flag
  from (values
    ('hemanshu',   '#2563eb', '#60a5fa'),   -- blue
    ('shailendra', '#7c3aed', '#a78bfa'),   -- purple
    ('kanishka',   '#16a34a', '#4ade80'),   -- green
    ('aarya',      '#db2777', '#f472b6'),   -- pink
    ('nirmal',     '#ea580c', '#fb923c'),   -- orange
    ('subhash',    '#dc2626', '#f87171')    -- red
  ) as v(id, roof, flag)
  join public.character_defs c on c.id = v.id;

create function public.admin_set_village_color(p_character text, p_roof text, p_flag text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_roof !~ '^#[0-9a-fA-F]{6}$' or p_flag !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Colours must look like #1a2b3c.';
  end if;
  insert into public.village_colors (character_id, roof, flag)
  values (p_character, lower(p_roof), lower(p_flag))
  on conflict (character_id) do update
     set roof = excluded.roof, flag = excluded.flag, updated_at = now();
end $$;

-- -----------------------------------------------------------------------------
-- 4. Player level + village JSON + top-bar status
-- -----------------------------------------------------------------------------
create function public._player_level(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select 1
       + coalesce((select sum(greatest(b.level - 1, 0)) from public.buildings b where b.player_id = p_player), 0)::int
       + coalesce((select sum(h.level - 1) + count(*) - 1 from public.player_heroes h where h.player_id = p_player), 0)::int
$$;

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
                              from public.player_troops pt where pt.player_id = p.id and pt.count > 0), '{}'::jsonb),
      'training', coalesce((select jsonb_agg(jsonb_build_object(
                              'id', t.id, 'troop', t.troop_id, 'count', t.count, 'done', t.done,
                              'started_at', t.started_at, 'seconds_each', t.seconds_each,
                              'cost_each', t.cost_each) order by t.id)
                              from public.troop_training t where t.player_id = p.id), '[]'::jsonb))
  )
  from public.players p
  where p.id = p_player
$$;

-- Top bar: storage, builders and level for the signed-in player
create function public.my_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare p public.players;
begin
  p := public._me();
  return jsonb_build_object(
    'capacity',      public._gold_capacity(p.id),
    'builders',      public._builders_total(p.town_hall_level),
    'busy_builders', public._busy_builders(p.id),
    'player_level',  public._player_level(p.id));
end $$;

-- -----------------------------------------------------------------------------
-- 5. Security
-- -----------------------------------------------------------------------------
alter table public.wall_rings     enable row level security;
alter table public.village_colors enable row level security;

create policy "members read wall rings" on public.wall_rings
  for select to authenticated using (public.is_allowed());
create policy "members read village colours" on public.village_colors
  for select to authenticated using (public.is_allowed());

revoke all on public.wall_rings, public.village_colors from anon;
revoke insert, update, delete, truncate on public.wall_rings, public.village_colors from authenticated;
grant select on public.wall_rings, public.village_colors to authenticated;

revoke all on function public._player_level(uuid) from public, anon, authenticated;
revoke all on function public.admin_set_village_color(text, text, text), public.my_status() from public, anon;
grant execute on function public.admin_set_village_color(text, text, text), public.my_status() to authenticated;

commit;
