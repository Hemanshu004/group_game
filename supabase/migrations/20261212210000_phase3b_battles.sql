-- =============================================================================
-- Gang Clash: Phase 3B — battles (playable against test bots)
--
-- Run AFTER 20261212200000_phase3a_timers_troops.sql.
--
--   * BATTLES table: one row per raid (seed, snapshot of the defender's base,
--     the attacker's army + heroes, inputs, result). The browser plays the
--     battle with the shared engine (/shared/battle); 3C will re-run it in an
--     Edge Function and set `verified`.
--   * start_battle(target, heroes): snapshot + seed. In 3B only test bots can
--     be attacked (admin only); raiding friends opens with verification in 3C.
--   * finish_battle(battle, inputs, result): stars recomputed from % and the
--     Town Hall, used troops removed from the army, loot + win bonus +
--     trophies, every gold change in `transactions`.
--   * BALANCE (headless engine sim, TH1–5 bots, full armies): buildings were
--     far too weak for the engine (a full army lost 0–4 troops). Building HP
--     × (150 + 30·level)%, Cannon / Archer Tower damage × (200 + 40·level)%,
--     Bomb Tower × (120 + 24·level)% (splash hits clumps hard). Result: full
--     army + hero 3★ at TH1–3, ~2★ (75–85%) at TH4–5; half an army 0–1★.
--     Troops cheaper so a raid pays about what the army costs:
--     Brawler 8, Archer 12, Bomber 25, Giant 50 gold.
--   * TROPHIES: economy_config.trophies (win +10/+20/+30 by stars, 0★ −10).
--   * TEST BOTS: buildings at the top level for their Town Hall and full Army
--     Camps (existing bots too).
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.troop_training') is not null then
    raise exception 'Run 20261212200000_phase3a_timers_troops.sql first.';
  end if;
  if to_regclass('public.battles') is not null then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Balance
-- -----------------------------------------------------------------------------
update public.building_defs
   set hp = round(hp * (150 + 30 * level) / 1000.0) * 10
 where type <> 'walls';

update public.building_defs
   set damage = round(damage * (200 + 40 * level) / 100.0)
 where type in ('cannon', 'archer_tower');

update public.building_defs
   set damage = round(damage * (120 + 24 * level) / 100.0)
 where type = 'bomb_tower';

update public.troop_defs set cost = 8  where id = 'brawler';
update public.troop_defs set cost = 12 where id = 'archer';
update public.troop_defs set cost = 25 where id = 'bomber';
update public.troop_defs set cost = 50 where id = 'giant';

insert into public.economy_config (key, value)
values ('trophies', '{"win_by_stars": {"1": 10, "2": 20, "3": 30}, "lose": 10}')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Battles
-- -----------------------------------------------------------------------------
create table public.battles (
  id           uuid primary key default gen_random_uuid(),
  attacker_id  uuid not null references public.players(id) on delete cascade,
  defender_id  uuid not null references public.players(id) on delete cascade,
  seed         bigint not null,
  heroes       text[] not null default '{}',
  snapshot     jsonb not null,
  status       text not null default 'active' check (status in ('active', 'done', 'abandoned')),
  inputs       jsonb,
  result       jsonb,
  stars        smallint not null default 0,
  pct          smallint not null default 0,
  loot         integer not null default 0,
  bonus        integer not null default 0,
  trophies     integer not null default 0,     -- attacker's change
  verified     boolean not null default false, -- Phase 3C
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index battles_attacker_idx on public.battles (attacker_id, created_at desc);
create index battles_defender_idx on public.battles (defender_id, created_at desc);

alter table public.battles enable row level security;
create policy "attacker or defender reads battles" on public.battles
  for select to authenticated
  using (public.is_allowed() and (public.is_admin() or attacker_id = auth.uid() or defender_id = auth.uid()));
-- no insert / update / delete policies: only the functions below write battles

-- -----------------------------------------------------------------------------
-- 3. Helpers
-- -----------------------------------------------------------------------------

/** The share of a player's gold their best vault protects (%). */
create function public._protected_pct(p_player uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(max(d.protect_pct), 0)::integer
    from public.buildings b
    join public.building_defs d on d.type = b.type and d.level = b.level
   where b.player_id = p_player and b.type = 'gold_vault' and b.level > 0
$$;

/** Gold the attacker would get for 1/2/3 stars (before storage room) and the trophies. */
create function public._raid_preview(p_attacker uuid, p_defender uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_loot  jsonb := public._econ('raid_loot');
  v_tr    jsonb := public._econ('trophies');
  v_th    integer;
  v_gold  bigint;
  v_cap   integer;
  v_open  bigint;
  v_out   jsonb := '{}';
  s       integer;
begin
  select town_hall_level into v_th from public.players where id = p_attacker;
  select gold into v_gold from public.players where id = p_defender;
  v_cap  := coalesce((v_loot -> 'cap_by_attacker_th' ->> v_th::text)::integer, 300);
  v_open := v_gold * (100 - public._protected_pct(p_defender)) / 100;
  for s in 1..3 loop
    v_out := v_out || jsonb_build_object(s::text, jsonb_build_object(
      'loot',  least(v_cap, v_open * coalesce((v_loot -> 'steal_pct_by_stars' ->> s::text)::integer, 0) / 100),
      'bonus', coalesce((v_loot -> 'win_bonus_by_stars' ->> s::text)::integer, 0),
      'trophies', coalesce((v_tr -> 'win_by_stars' ->> s::text)::integer, 0)));
  end loop;
  return jsonb_build_object(
    'by_stars', v_out,
    'cap', v_cap,
    'lose_trophies', coalesce((v_tr ->> 'lose')::integer, 0),
    'max_heist_pct', 70);
end $$;

/** The defender's base + the attacker's army and heroes, frozen for the battle. */
create function public._battle_snapshot(p_attacker uuid, p_defender uuid, p_heroes text[], p_seed bigint)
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
       where h.player_id = p_attacker and h.character_id = any (p_heroes)), '[]'::jsonb)
  )
  from public.players dp, public.players ap
  where dp.id = p_defender and ap.id = p_attacker
$$;

/** Fill a bot's Army Camps with a mix of the troops its Barracks allows. */
create function public._fill_bot_army(p_bot uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_cap  integer := public._army_capacity(p_bot);
  v_bl   integer := coalesce((select max(level) from public.buildings
                               where player_id = p_bot and type = 'barracks'), 0);
  v_left integer;
  v_g    integer := 0;
  v_b    integer := 0;
  v_a    integer := 0;
begin
  delete from public.player_troops where player_id = p_bot;
  if v_bl < 1 or v_cap < 1 then return; end if;
  v_left := v_cap;
  if v_bl >= 4 then v_g := (v_cap / 5) / 5; v_left := v_left - v_g * 5; end if;   -- ~20% giants
  if v_bl >= 3 then v_b := least(2, v_left / 2); v_left := v_left - v_b * 2; end if;
  if v_bl >= 2 then v_a := v_left * 2 / 5; v_left := v_left - v_a; end if;
  insert into public.player_troops (player_id, troop_id, count)
  select p_bot, x.id, x.n
    from (values ('giant', v_g), ('bomber', v_b), ('archer', v_a), ('brawler', v_left)) as x(id, n)
   where x.n > 0;
end $$;

/** Bots: every building at the top level its Town Hall allows, full army. */
create function public._max_bot_base(p_bot uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_th integer;
begin
  select town_hall_level into v_th from public.players where id = p_bot and is_bot;
  if v_th is null then return; end if;
  perform public._sync_slots(p_bot);
  update public.buildings b
     set level = case when b.type = 'town_hall' then v_th
                      else greatest(1, coalesce((select max(d.level) from public.building_defs d
                                                  where d.type = b.type and d.required_th <= v_th), 1)) end,
         upgrade_started_at = null,
         upgrade_ends_at = null
   where b.player_id = p_bot;
  perform public._fill_bot_army(p_bot);
end $$;

-- -----------------------------------------------------------------------------
-- 4. Test bots: strongest base for their Town Hall + a full army
-- -----------------------------------------------------------------------------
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
  perform public._max_bot_base(v_id);
  update public.buildings set last_collected_at = now() - interval '2 hours' where player_id = v_id;

  perform public._set_player_character(v_id, v_char);
  update public.player_heroes
     set level = greatest(1, least(public._hero_hall_level(v_id), 1 + floor(random() * 3)::integer))
   where player_id = v_id;

  -- bots get spare gold so they can unlock characters in tests (and be raided)
  perform public._apply_gold(v_id, 20000, 'admin_grant', null, jsonb_build_object('bot', true));
  return v_id;
end $$;

do $$
declare r record;
begin
  for r in select id from public.players where is_bot loop
    perform public._max_bot_base(r.id);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Start / finish a battle
-- -----------------------------------------------------------------------------
create function public.start_battle(p_target uuid, p_heroes text[] default '{}')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me       public.players := public._me();
  t        public.players;
  v_heroes text[] := coalesce(p_heroes, '{}');
  v_seed   bigint := floor(random() * 2147483647)::bigint;
  v_id     uuid;
  v_snap   jsonb;
begin
  perform public._require_linked(me);
  select * into t from public.players where id = p_target;
  if not found or (t.is_bot and not public.is_admin()) then
    raise exception 'Village not found.';
  end if;
  if t.id = me.id then
    raise exception 'You cannot attack your own village.';
  end if;
  if not t.is_bot then
    raise exception 'Raiding friends opens in the next update. Practise on a test bot for now.';
  end if;
  if cardinality(v_heroes) > 2 then
    raise exception 'Take at most 2 heroes.';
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
    raise exception 'Train some troops or take a hero first.';
  end if;

  -- an unfinished battle (closed tab) is dropped: nothing gained, nothing lost
  update public.battles set status = 'abandoned', finished_at = now()
   where attacker_id = me.id and status = 'active';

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

create function public.finish_battle(p_battle uuid, p_inputs jsonb, p_result jsonb)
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
  v_used   jsonb := '{}';
  r        record;
  n        integer;
begin
  perform public._require_linked(me);
  select * into b from public.battles where id = p_battle for update;
  if not found or b.attacker_id <> me.id then
    raise exception 'Battle not found.';
  end if;
  if b.status <> 'active' then
    raise exception 'This battle is already over.';
  end if;
  if now() > b.created_at + interval '15 minutes' then
    update public.battles set status = 'abandoned', finished_at = now() where id = b.id;
    raise exception 'This battle took too long and was dropped.';
  end if;

  select * into att from public.players where id = b.attacker_id for update;
  select * into def from public.players where id = b.defender_id for update;

  -- stars from the result, recomputed here (3C: from the verified re-run)
  v_stars := (case when v_pct >= 50 then 1 else 0 end) + (case when v_th then 1 else 0 end)
           + (case when v_pct >= 100 then 1 else 0 end);

  -- troops used are gone (never more than the battle had or the army still has)
  for r in select x.key as id, x.value as cnt
             from jsonb_each_text(coalesce(p_result -> 'used', '{}'::jsonb)) x
  loop
    n := least(
      greatest(0, coalesce(r.cnt::integer, 0)),
      coalesce((select (t ->> 'count')::integer from jsonb_array_elements(b.snapshot -> 'troops') t
                 where t ->> 'id' = r.id), 0),
      coalesce((select pt.count from public.player_troops pt
                 where pt.player_id = att.id and pt.troop_id = r.id), 0));
    if n > 0 then
      update public.player_troops set count = count - n
       where player_id = att.id and troop_id = r.id;
      v_used := v_used || jsonb_build_object(r.id, n);
    end if;
  end loop;
  delete from public.player_troops where player_id = att.id and count <= 0;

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

-- -----------------------------------------------------------------------------
-- 6. Grants
-- -----------------------------------------------------------------------------
revoke all on function public._protected_pct(uuid) from public, anon, authenticated;
revoke all on function public._raid_preview(uuid, uuid) from public, anon, authenticated;
revoke all on function public._battle_snapshot(uuid, uuid, text[], bigint) from public, anon, authenticated;
revoke all on function public._fill_bot_army(uuid) from public, anon, authenticated;
revoke all on function public._max_bot_base(uuid) from public, anon, authenticated;

revoke all on function public.start_battle(uuid, text[]) from public, anon;
grant execute on function public.start_battle(uuid, text[]) to authenticated;
revoke all on function public.finish_battle(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.finish_battle(uuid, jsonb, jsonb) to authenticated;
revoke all on function public.admin_add_test_bot() from public, anon;
grant execute on function public.admin_add_test_bot() to authenticated;

grant select on public.battles to authenticated;

commit;
