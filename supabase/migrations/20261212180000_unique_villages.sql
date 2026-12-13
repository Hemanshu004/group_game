-- =============================================================================
-- Gang Clash: unique villages
--
-- Run AFTER 20261212170000_starter_hero_rule.sql.
--
--   * 4 village layout templates: different building positions, wall shapes
--     (square, long rectangle, L-shaped corner castle, round stepped fort)
--     and path networks. Each player gets one, picked from their player id;
--     the admin can change it in Dev tools (admin_set_layout).
--   * Buildings keep their slot (and level); only where the slot sits changes.
--   * Walls are rectilinear outlines (corner points), every tile on the
--     outline is a segment. Same unlock rules: ring 1 at TH2, ring 2 at TH5.
--   * The village JSON now carries the whole layout (all slot footprints,
--     wall outlines, paths), so the client can place scenery and heroes
--     around future buildings too.
--   * Colour themes and seeded scenery are drawn by the client (no data).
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
  if to_regclass('public.village_layouts') is not null then
    raise exception 'public.village_layouts already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Layout templates
-- -----------------------------------------------------------------------------
create table public.village_layouts (
  id     smallint primary key,
  name   text not null,
  paths  jsonb not null default '[]'::jsonb   -- polylines of [x, y] tile points (2 tiles wide)
);

create table public.layout_slots (
  layout_id  smallint not null references public.village_layouts(id) on delete cascade,
  slot       smallint not null references public.village_slots(slot) on delete cascade,
  grid_x     smallint not null,
  grid_y     smallint not null,
  size       smallint not null,
  primary key (layout_id, slot)
);

create table public.layout_walls (
  layout_id  smallint not null references public.village_layouts(id) on delete cascade,
  ring       smallint not null,
  unlock_th  smallint not null,
  points     jsonb not null check (jsonb_typeof(points) = 'array'),  -- closed outline, axis-aligned
  primary key (layout_id, ring)
);

insert into public.village_layouts (id, name, paths) values
  (1, 'Square Keep', '[[[9, 24], [9, 18], [18, 18]], [[18, 18], [18, 10]]]'),
  (2, 'Long Fort', '[[[13, 24], [13, 16]], [[19, 13], [24, 13]], [[8, 12], [8, 14], [12, 14]]]'),
  (3, 'Corner Castle', '[[[15, 24], [15, 18]], [[24, 12], [18, 12]], [[12, 18], [18, 18]]]'),
  (4, 'Round Fort', '[[[10, 24], [10, 17]], [[-4, 9], [2, 9]]]');

insert into public.layout_slots (layout_id, slot, grid_x, grid_y, size) values
  (1,  1,  8,  8, 4),
  (1,  2,  4,  0, 3),
  (1,  3,  9,  4, 3),
  (1,  4,  4,  9, 3),
  (1,  5,  0, 16, 3),
  (1,  6,  0,  4, 3),
  (1,  7,  0,  8, 3),
  (1,  9,  4,  4, 3),
  (1, 10, 16,  0, 3),
  (1, 11,  8,  0, 3),
  (1, 12,  4, 14, 3),
  (1, 13,  0, 12, 3),
  (1, 14,  9, 14, 3),
  (1, 15, 14,  9, 3),
  (1, 16, 12,  0, 3),
  (1, 17, 14, 14, 3),
  (1, 18, 14,  4, 3),
  (1,  8,  3,  3, 15),
  (2,  1, 12,  7, 4),
  (2,  2,  2,  0, 3),
  (2,  3,  2,  5, 3),
  (2,  4,  2,  8, 3),
  (2,  5, 15, 16, 3),
  (2,  6,  1, 16, 3),
  (2,  7,  5, 16, 3),
  (2,  9,  5,  5, 3),
  (2, 10, 15,  0, 3),
  (2, 11,  6,  0, 3),
  (2, 12,  2, 11, 3),
  (2, 13,  9, 16, 3),
  (2, 14,  8,  8, 3),
  (2, 15,  5,  8, 3),
  (2, 16, 10,  0, 3),
  (2, 17,  5, 11, 3),
  (2, 18,  8,  5, 3),
  (2,  8,  1,  4, 18),
  (3,  1,  5,  5, 4),
  (3,  2,  3,  0, 3),
  (3,  3, 11,  4, 3),
  (3,  4, 11,  8, 3),
  (3,  5,  0, 15, 3),
  (3,  6,  0,  4, 3),
  (3,  7,  0,  8, 3),
  (3,  9, 14,  4, 3),
  (3, 10, 15,  0, 3),
  (3, 11,  7,  0, 3),
  (3, 12,  4, 14, 3),
  (3, 13, 14, 14, 3),
  (3, 14,  8, 11, 3),
  (3, 15,  4, 11, 3),
  (3, 16, 11,  0, 3),
  (3, 17,  8, 14, 3),
  (3, 18, 14,  8, 3),
  (3,  8,  3,  3, 15),
  (4,  1,  8,  8, 4),
  (4,  2,  3,  0, 3),
  (4,  3, 10,  4, 3),
  (4,  4,  4,  7, 3),
  (4,  5,  1, 17, 3),
  (4,  6, 17,  5, 3),
  (4,  7, 17,  9, 3),
  (4,  9,  7,  4, 3),
  (4, 10, 17,  0, 3),
  (4, 11,  8,  0, 3),
  (4, 12,  4, 10, 3),
  (4, 13, 17, 13, 3),
  (4, 14,  7, 13, 3),
  (4, 15, 13,  7, 3),
  (4, 16, 13,  0, 3),
  (4, 17, 10, 13, 3),
  (4, 18, 13, 10, 3),
  (4,  8,  3,  3, 14);

insert into public.layout_walls (layout_id, ring, unlock_th, points) values
  (1, 1, 2, '[[3, 3], [17, 3], [17, 17], [3, 17]]'),
  (1, 2, 5, '[[7, 7], [13, 7], [13, 13], [7, 13]]'),
  (2, 1, 2, '[[1, 4], [18, 4], [18, 15], [1, 15]]'),
  (2, 2, 5, '[[11, 6], [17, 6], [17, 12], [11, 12]]'),
  (3, 1, 2, '[[3, 3], [17, 3], [17, 11], [11, 11], [11, 17], [3, 17]]'),
  (3, 2, 5, '[[4, 4], [10, 4], [10, 10], [4, 10]]'),
  (4, 1, 2, '[[6, 3], [13, 3], [13, 4], [14, 4], [14, 5], [15, 5], [15, 6], [16, 6], [16, 13], [15, 13], [15, 14], [14, 14], [14, 15], [13, 15], [13, 16], [6, 16], [6, 15], [5, 15], [5, 14], [4, 14], [4, 13], [3, 13], [3, 6], [4, 6], [4, 5], [5, 5], [5, 4], [6, 4]]'),
  (4, 2, 5, '[[7, 7], [12, 7], [12, 12], [7, 12]]');

-- Positions and wall rings now come from the layout
alter table public.village_slots drop column grid_x, drop column grid_y, drop column size;
drop table public.wall_rings;

-- -----------------------------------------------------------------------------
-- 2. Each player has a layout (seeded by player id; admin can change it)
-- -----------------------------------------------------------------------------
alter table public.players add column layout_id smallint references public.village_layouts(id);

create function public._default_layout(p_player uuid)
returns smallint
language sql stable security definer set search_path = ''
as $$
  select l.id from public.village_layouts l
   order by l.id
  offset (abs(hashtext(p_player::text)) % (select count(*) from public.village_layouts))
   limit 1
$$;

update public.players set layout_id = public._default_layout(id);
alter table public.players alter column layout_id set not null;

create function public._players_pick_layout()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.layout_id is null then
    new.layout_id := public._default_layout(new.id);
  end if;
  return new;
end $$;

create trigger players_pick_layout
  before insert on public.players
  for each row execute function public._players_pick_layout();

-- -----------------------------------------------------------------------------
-- 3. Village JSON: positions from the player's layout + the whole layout
-- -----------------------------------------------------------------------------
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
      join public.layout_slots s on s.layout_id = p.layout_id and s.slot = b.slot
      where b.player_id = p.id
    ), '[]'::jsonb),
    'wall_rings', coalesce((select jsonb_agg(jsonb_build_object(
                              'ring', w.ring, 'unlock_th', w.unlock_th, 'points', w.points) order by w.ring)
                              from public.layout_walls w
                             where w.layout_id = p.layout_id and w.unlock_th <= p.town_hall_level), '[]'::jsonb),
    'layout', (select jsonb_build_object(
        'id', l.id, 'name', l.name, 'paths', l.paths,
        'slots', (select jsonb_agg(jsonb_build_object(
                    'slot', s.slot, 'type', vs.building_type, 'unlock_th', vs.unlock_th,
                    'x', s.grid_x, 'y', s.grid_y, 'size', s.size) order by s.slot)
                    from public.layout_slots s join public.village_slots vs on vs.slot = s.slot
                   where s.layout_id = l.id),
        'walls', (select jsonb_agg(jsonb_build_object(
                    'ring', w.ring, 'unlock_th', w.unlock_th, 'points', w.points) order by w.ring)
                    from public.layout_walls w where w.layout_id = l.id))
      from public.village_layouts l where l.id = p.layout_id),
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

-- -----------------------------------------------------------------------------
-- 4. Dev tools: change a player's layout
-- -----------------------------------------------------------------------------
create function public.admin_set_layout(p_player uuid, p_layout smallint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if not exists (select 1 from public.village_layouts where id = p_layout) then
    raise exception 'Unknown layout.';
  end if;
  update public.players set layout_id = p_layout where id = p_player;
  if not found then raise exception 'Player not found.'; end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Security
-- -----------------------------------------------------------------------------
alter table public.village_layouts enable row level security;
alter table public.layout_slots    enable row level security;
alter table public.layout_walls    enable row level security;

create policy "members read layouts" on public.village_layouts
  for select to authenticated using (public.is_allowed());
create policy "members read layout slots" on public.layout_slots
  for select to authenticated using (public.is_allowed());
create policy "members read layout walls" on public.layout_walls
  for select to authenticated using (public.is_allowed());

revoke all on public.village_layouts, public.layout_slots, public.layout_walls from anon;
revoke insert, update, delete, truncate
  on public.village_layouts, public.layout_slots, public.layout_walls from authenticated;
grant select on public.village_layouts, public.layout_slots, public.layout_walls to authenticated;

revoke all on function public._default_layout(uuid), public._players_pick_layout() from public, anon, authenticated;
revoke all on function public.admin_set_layout(uuid, smallint) from public, anon;
grant execute on function public.admin_set_layout(uuid, smallint) to authenticated;

commit;
