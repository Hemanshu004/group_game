-- =============================================================================
-- Gang Clash: Phase 2 (full village)
--
-- Run AFTER 20261212150000_economy_medium.sql.
--
--   * New buildings: Barracks, Army Camp, Voice Studio, Archer Tower, Bomb Tower, Walls
--   * More slots open with the Town Hall: 3 Gold Mines, 3 Cannons, 2 Vaults,
--     2 Archer Towers, 2 Army Camps (18 slots on a 20×20 grid)
--   * Walls: two fixed rings (outer at TH2, inner at TH5), one level for all segments
--   * Troops: Brawler, Archer, Bomber, Giant (unlocked by Barracks level),
--     trained with gold + time, housed in Army Camps
--   * Visit a friend's village (read-only)
--   * Existing villages move to the new layout automatically
--
-- All numbers live in building_defs / troop_defs / wall_rings / village_slots.
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.economy_config') is null then
    raise exception 'Run 20261212150000_economy_medium.sql first.';
  end if;
  if to_regclass('public.troop_defs') is not null then
    raise exception 'public.troop_defs already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Building stats for the new buildings
-- -----------------------------------------------------------------------------
alter table public.building_defs
  add column capacity     integer      not null default 0,   -- Army Camp: troop housing space
  add column splash_tiles numeric(3,1) not null default 0;   -- Bomb Tower: splash radius

-- Cannons reach 6 tiles (tuned again with the Phase 3 battle engine)
update public.building_defs set range_tiles = 6 where type = 'cannon';

insert into public.building_defs
  (type, level, cost, build_seconds, required_th, hp, damage, range_tiles, capacity, splash_tiles)
values
  -- Barracks: its level unlocks troops (1 Brawler, 2 Archer, 3 Bomber, 4 Giant)
  ('barracks', 1,  200,    10, 1, 500, 0, 0, 0, 0),
  ('barracks', 2,  400,    60, 1, 560, 0, 0, 0, 0),
  ('barracks', 3,  600,   300, 2, 620, 0, 0, 0, 0),
  ('barracks', 4,  800,   900, 3, 700, 0, 0, 0, 0),
  -- Army Camp: capacity = housing space
  ('army_camp', 1,  200,    10, 1, 400, 0, 0, 15, 0),
  ('army_camp', 2,  400,    60, 1, 440, 0, 0, 20, 0),
  ('army_camp', 3,  600,   300, 2, 480, 0, 0, 25, 0),
  ('army_camp', 4,  800,   900, 3, 520, 0, 0, 30, 0),
  ('army_camp', 5, 1000,  1800, 4, 560, 0, 0, 35, 0),
  ('army_camp', 6, 1400,  3600, 5, 600, 0, 0, 40, 0),
  ('army_camp', 7, 1700,  7200, 6, 650, 0, 0, 45, 0),
  ('army_camp', 8, 2100, 14400, 7, 700, 0, 0, 50, 0),
  -- Voice Studio: voice slots + effects (Phase 4)
  ('voice_studio', 1,  300,   10, 2, 450, 0, 0, 0, 0),
  ('voice_studio', 2,  600,   60, 3, 500, 0, 0, 0, 0),
  ('voice_studio', 3,  800,  300, 4, 550, 0, 0, 0, 0),
  ('voice_studio', 4, 1000,  900, 5, 600, 0, 0, 0, 0),
  ('voice_studio', 5, 1400, 1800, 6, 650, 0, 0, 0, 0),
  -- Archer Tower: ranged defense (damage = per second)
  ('archer_tower', 1,  300,    10, 2, 380, 14, 7, 0, 0),
  ('archer_tower', 2,  400,    60, 2, 420, 17, 7, 0, 0),
  ('archer_tower', 3,  600,   300, 2, 460, 21, 7, 0, 0),
  ('archer_tower', 4,  800,   900, 3, 500, 26, 7, 0, 0),
  ('archer_tower', 5, 1000,  1800, 4, 550, 32, 7, 0, 0),
  ('archer_tower', 6, 1400,  3600, 5, 600, 39, 7, 0, 0),
  ('archer_tower', 7, 1700,  7200, 6, 660, 47, 7, 0, 0),
  ('archer_tower', 8, 2100, 14400, 7, 720, 56, 7, 0, 0),
  -- Bomb Tower: splash defense (unlocks at Town Hall 4)
  ('bomb_tower', 1,  600,   10, 4, 600, 20, 4, 0, 1.5),
  ('bomb_tower', 2, 1000,   60, 4, 650, 26, 4, 0, 1.5),
  ('bomb_tower', 3, 1400,  300, 5, 700, 33, 4, 0, 1.5),
  ('bomb_tower', 4, 1700,  900, 6, 760, 41, 4, 0, 1.5),
  ('bomb_tower', 5, 2100, 1800, 7, 820, 50, 4, 0, 1.5),
  -- Walls: one level for every segment; hp = per segment
  ('walls', 1,  300,    10, 2,  300, 0, 0, 0, 0),
  ('walls', 2,  600,    60, 2,  500, 0, 0, 0, 0),
  ('walls', 3,  900,   300, 2,  800, 0, 0, 0, 0),
  ('walls', 4, 1200,   900, 3, 1200, 0, 0, 0, 0),
  ('walls', 5, 1500,  1800, 4, 1700, 0, 0, 0, 0),
  ('walls', 6, 2100,  3600, 5, 2300, 0, 0, 0, 0),
  ('walls', 7, 2550,  7200, 6, 3000, 0, 0, 0, 0),
  ('walls', 8, 3150, 14400, 7, 3800, 0, 0, 0, 0);

-- -----------------------------------------------------------------------------
-- 2. The 20×20 layout. Existing slots 1–5 move; buildings follow their slot.
--    Inner wall ring hugs the Town Hall; defenses + vaults sit between the rings;
--    economy and army buildings sit outside the outer ring.
-- -----------------------------------------------------------------------------
update public.village_slots s
   set grid_x = v.x, grid_y = v.y, size = v.size
  from (values (1, 8, 8, 4),      -- Town Hall
               (2, 4, 0, 3),      -- Gold Mine 1
               (3, 13, 4, 3),     -- Cannon 1
               (4, 4, 8, 3),      -- Gold Vault 1
               (5, 4, 17, 3))     -- Hero Hall
       as v(slot, x, y, size)
 where s.slot = v.slot;

insert into public.village_slots (slot, building_type, unlock_th, grid_x, grid_y, size) values
  ( 6, 'barracks',     1, 17,  4, 3),
  ( 7, 'army_camp',    1, 17,  8, 3),
  ( 8, 'walls',        2,  3,  3, 14),   -- the outer ring's bounding box
  ( 9, 'archer_tower', 2,  4,  4, 3),
  (10, 'voice_studio', 2,  0,  0, 3),
  (11, 'gold_mine',    6,  8,  0, 3),   -- extra mines open late: keeps max TH at ~7-10 days
  (12, 'cannon',       3,  4, 13, 3),
  (13, 'army_camp',    4, 17, 12, 3),
  (14, 'bomb_tower',   4,  8, 13, 3),
  (15, 'gold_vault',   5, 13,  8, 3),
  (16, 'gold_mine',    8, 12,  0, 3),
  (17, 'archer_tower', 6, 13, 13, 3),
  (18, 'cannon',       7,  8,  4, 3);

-- Wall rings: square outlines (x0,y0)–(x1,y1); every tile on the outline is a segment
create table public.wall_rings (
  ring       smallint primary key,
  unlock_th  smallint not null,
  x0 smallint not null, y0 smallint not null,
  x1 smallint not null, y1 smallint not null
);
insert into public.wall_rings (ring, unlock_th, x0, y0, x1, y1) values
  (1, 2, 3, 3, 16, 16),     -- outer ring (52 segments)
  (2, 5, 7, 7, 12, 12);     -- inner ring around the Town Hall (20 segments)

-- -----------------------------------------------------------------------------
-- 3. Troops
-- -----------------------------------------------------------------------------
create table public.troop_defs (
  id              text primary key,
  name            text not null,
  sort            smallint not null,
  color           text not null,
  description     text not null,
  housing         smallint not null,               -- Army Camp space per troop
  hp              integer not null,
  dps             integer not null,
  range_tiles     numeric(3,1) not null default 0, -- 0 = melee
  splash_tiles    numeric(3,1) not null default 0,
  wall_damage_x   smallint not null default 1,     -- damage multiplier against walls
  speed           text not null check (speed in ('slow', 'medium', 'fast')),
  target_pref     text not null check (target_pref in ('nearest', 'defenses', 'walls')),
  cost            integer not null,                -- gold per troop
  train_seconds   integer not null,
  barracks_level  smallint not null                -- Barracks level that unlocks it
);
insert into public.troop_defs
  (id, name, sort, color, description, housing, hp, dps, range_tiles, splash_tiles, wall_damage_x,
   speed, target_pref, cost, train_seconds, barracks_level)
values
  ('brawler', 'Brawler', 1, '#ea580c', 'Tough melee fighter. Hits the nearest building.',
   1, 120, 22, 0,   0, 1, 'medium', 'nearest',   5, 15, 1),
  ('archer',  'Archer',  2, '#db2777', 'Shoots from 3.5 tiles. Fragile, so keep them behind the brawlers.',
   1,  55, 18, 3.5, 0, 1, 'medium', 'nearest',   8, 20, 2),
  ('bomber',  'Bomber',  3, '#4b5563', 'Runs at walls and blows them open (10× damage to walls).',
   2,  45, 40, 0,   1, 10, 'fast',  'walls',    15, 30, 3),
  ('giant',   'Giant',   4, '#b45309', 'Huge and slow. Walks straight to the defenses and soaks up fire.',
   5, 900, 20, 0,   0, 1, 'slow',   'defenses', 40, 60, 4);

create table public.player_troops (
  player_id  uuid not null references public.players(id) on delete cascade,
  troop_id   text not null references public.troop_defs(id),
  count      integer not null default 0 check (count >= 0),
  primary key (player_id, troop_id)
);

-- Training queue: batches run one after another. A batch's troops finish
-- one by one, every seconds_each, starting at started_at.
create table public.troop_training (
  id            bigint generated always as identity primary key,
  player_id     uuid not null references public.players(id) on delete cascade,
  troop_id      text not null references public.troop_defs(id),
  count         integer not null check (count > 0),
  done          integer not null default 0 check (done >= 0),
  seconds_each  integer not null,
  cost_each     integer not null,
  started_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  check (done <= count)
);
create index troop_training_player_idx on public.troop_training (player_id, id);

-- -----------------------------------------------------------------------------
-- 4. Army helpers
-- -----------------------------------------------------------------------------
create function public._army_capacity(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(d.capacity), 0)::integer
    from public.buildings b
    join public.building_defs d on d.type = b.type and d.level = b.level
   where b.player_id = p_player and b.type = 'army_camp' and b.level >= 1
$$;

/** Housing used by trained troops + troops still in the queue. */
create function public._army_used(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select (coalesce((select sum(pt.count * td.housing) from public.player_troops pt
                      join public.troop_defs td on td.id = pt.troop_id
                     where pt.player_id = p_player), 0)
        + coalesce((select sum((tt.count - tt.done) * td.housing) from public.troop_training tt
                      join public.troop_defs td on td.id = tt.troop_id
                     where tt.player_id = p_player), 0))::integer
$$;

/** Move finished troops from the queue into the Army Camps. */
create function public._finish_training(p_player uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare r record; v_n integer; moved integer := 0;
begin
  for r in
    select * from public.troop_training where player_id = p_player order by id for update
  loop
    v_n := least(r.count, greatest(0,
             floor(extract(epoch from (now() - r.started_at)) / r.seconds_each)::integer));
    if v_n > r.done then
      insert into public.player_troops (player_id, troop_id, count)
      values (p_player, r.troop_id, v_n - r.done)
      on conflict (player_id, troop_id) do update set count = public.player_troops.count + excluded.count;
      moved := moved + (v_n - r.done);
      if v_n >= r.count then
        delete from public.troop_training where id = r.id;
      else
        update public.troop_training set done = v_n where id = r.id;
      end if;
    end if;
  end loop;
  return moved;
end $$;

/** Re-chain the queue after a cancel: each batch starts when the one before it ends. */
create function public._resequence_training(p_player uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r record; v_prev_end timestamptz; v_start timestamptz;
begin
  for r in
    select * from public.troop_training where player_id = p_player order by id for update
  loop
    v_start := case when v_prev_end is null then least(r.started_at, now()) else v_prev_end end;
    update public.troop_training set started_at = v_start where id = r.id;
    v_prev_end := v_start + make_interval(secs => r.count * r.seconds_each);
  end loop;
end $$;

-- Timers now finish troop training too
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

  perform public._finish_training(p_player);
  perform public._sync_slots(p_player);
  return n;
end $$;

-- Village JSON now includes the army and the visible wall rings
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
    ), '[]'::jsonb),
    'wall_rings', coalesce((select jsonb_agg(to_jsonb(w) order by w.ring)
                              from public.wall_rings w where w.unlock_th <= p.town_hall_level), '[]'::jsonb),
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
-- 5. Troop RPCs
-- -----------------------------------------------------------------------------
create function public.train_troops(p_troop text, p_count integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p        public.players;
  td       public.troop_defs;
  v_bar    integer;
  v_start  timestamptz;
  v_last   public.troop_training;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into p from public.players where id = p.id for update;

  select * into td from public.troop_defs where id = p_troop;
  if not found then raise exception 'Unknown troop.'; end if;
  if p_count is null or p_count < 1 or p_count > 200 then
    raise exception 'Train between 1 and 200 at a time.';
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

  select * into v_last from public.troop_training where player_id = p.id order by id desc limit 1;
  if found and v_last.troop_id = td.id and v_last.seconds_each = td.train_seconds
     and v_last.cost_each = td.cost then
    -- same troop as the last batch: just make that batch bigger
    update public.troop_training set count = count + p_count where id = v_last.id;
  else
    v_start := greatest(now(), coalesce(
      (select max(t.started_at + make_interval(secs => t.count * t.seconds_each))
         from public.troop_training t where t.player_id = p.id), now()));
    insert into public.troop_training (player_id, troop_id, count, seconds_each, cost_each, started_at)
    values (p.id, td.id, p_count, td.train_seconds, td.cost, v_start);
  end if;

  return public._village_json(p.id);
end $$;

/** Cancel the unfinished part of a batch; its gold comes back. */
create function public.cancel_training(p_batch bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players; t public.troop_training; v_left integer;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select * into t from public.troop_training where id = p_batch and player_id = p.id for update;
  if not found then raise exception 'That training batch is already done.'; end if;
  v_left := t.count - t.done;
  delete from public.troop_training where id = t.id;
  if v_left > 0 then
    perform public._apply_gold(p.id, (v_left * t.cost_each)::bigint, 'train_refund', null,
                               jsonb_build_object('troop', t.troop_id, 'count', v_left));
  end if;
  perform public._resequence_training(p.id);
  return public._village_json(p.id);
end $$;

/** Send troops home to free Army Camp space (no refund). */
create function public.dismiss_troops(p_troop text, p_count integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players; v_have integer;
begin
  p := public._me();
  perform public._require_linked(p);
  perform public._finish_due(p.id);
  select count into v_have from public.player_troops
   where player_id = p.id and troop_id = p_troop for update;
  if coalesce(v_have, 0) < 1 then raise exception 'You have none of those troops.'; end if;
  if p_count is null or p_count < 1 then raise exception 'Pick how many to dismiss.'; end if;
  update public.player_troops set count = greatest(0, count - p_count)
   where player_id = p.id and troop_id = p_troop;
  delete from public.player_troops where player_id = p.id and count = 0;
  return public._village_json(p.id);
end $$;

-- -----------------------------------------------------------------------------
-- 6. Visit a friend's village (read-only)
-- -----------------------------------------------------------------------------
create function public.get_village(p_player uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare p public.players; t public.players;
begin
  p := public._me();
  perform public._require_linked(p);
  select * into t from public.players where id = p_player;
  if not found or (t.is_bot and not public.is_admin()) then
    raise exception 'Player not found.';
  end if;
  perform public._finish_due(t.id);
  -- their army and training queue stay private
  return (public._village_json(t.id) - 'army') || jsonb_build_object('visit', true);
end $$;

-- -----------------------------------------------------------------------------
-- 7. Dev tools: "Finish all timers" also finishes troop training
-- -----------------------------------------------------------------------------
create or replace function public.admin_finish_all_timers()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare r record; n integer := 0;
begin
  perform public._require_admin();
  update public.buildings      set upgrade_ends_at = now() where upgrade_ends_at > now();
  update public.player_heroes  set upgrade_ends_at = now() where upgrade_ends_at > now();
  update public.troop_training set started_at = now() - make_interval(secs => count * seconds_each);
  for r in
    select player_id from public.buildings where upgrade_ends_at is not null
    union
    select player_id from public.player_heroes where upgrade_ends_at is not null
    union
    select player_id from public.troop_training
  loop
    perform public._finish_due(r.player_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- -----------------------------------------------------------------------------
-- 8. Give every existing village its new slots
-- -----------------------------------------------------------------------------
select public._sync_slots(id) from public.players;

-- -----------------------------------------------------------------------------
-- 9. Security
-- -----------------------------------------------------------------------------
alter table public.wall_rings      enable row level security;
alter table public.troop_defs      enable row level security;
alter table public.player_troops   enable row level security;
alter table public.troop_training  enable row level security;

create policy "members read wall rings" on public.wall_rings
  for select to authenticated using (public.is_allowed());
create policy "members read troops" on public.troop_defs
  for select to authenticated using (public.is_allowed());
create policy "read own army" on public.player_troops
  for select to authenticated using (public.is_allowed() and (player_id = auth.uid() or public.is_admin()));
create policy "read own training" on public.troop_training
  for select to authenticated using (public.is_allowed() and (player_id = auth.uid() or public.is_admin()));

revoke all on public.wall_rings, public.troop_defs, public.player_troops, public.troop_training from anon;
revoke insert, update, delete, truncate
  on public.wall_rings, public.troop_defs, public.player_troops, public.troop_training from authenticated;
grant select on public.wall_rings, public.troop_defs, public.player_troops, public.troop_training to authenticated;

revoke all on function
  public._army_capacity(uuid),
  public._army_used(uuid),
  public._finish_training(uuid),
  public._resequence_training(uuid)
from public, anon, authenticated;

revoke all on function
  public.train_troops(text, integer),
  public.cancel_training(bigint),
  public.dismiss_troops(text, integer),
  public.get_village(uuid)
from public, anon;
grant execute on function
  public.train_troops(text, integer),
  public.cancel_training(bigint),
  public.dismiss_troops(text, integer),
  public.get_village(uuid)
to authenticated;

commit;
