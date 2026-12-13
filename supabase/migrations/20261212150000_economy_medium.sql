-- =============================================================================
-- Gang Clash: MEDIUM economy (rewarding, not grindy)
--
-- Run AFTER 20261212140000_hero_progression.sql.
--
-- Target: a casual player (3–4 short visits a day) unlocks about one hero a day,
-- upgrades something every visit, and reaches Town Hall 8 in about 7–10 days.
--
--   * economy_config (new): starting gold, daily login bonus, builders, raid loot
--   * building_defs: new costs, times (nothing over 4 h), mine output (fills in 3 h), storage
--   * hero_level_defs: cost 100 × level, time 5 min × level
--   * character_unlock_tiers: cheaper unlocks
--   * 2 builders from the start
--   * daily login bonus (200 gold, once per IST day)
--   * running timers longer than their new duration are shortened
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.hero_progression_config') is null then
    raise exception 'Run 20261212140000_hero_progression.sql first.';
  end if;
  if to_regclass('public.economy_config') is not null then
    raise exception 'public.economy_config already exists: this migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. economy_config
-- -----------------------------------------------------------------------------
create table public.economy_config (
  key         text primary key,
  value       jsonb not null check (jsonb_typeof(value) = 'object'),
  note        text not null default '',
  updated_at  timestamptz not null default now()
);

insert into public.economy_config (key, value, note) values
('start',       '{"gold": 1000}',
 'Gold every new player starts with.'),
('daily_bonus', '{"gold": 200}',
 'Gold for the first visit of each day (IST).'),
('builders',    '{"base": 2, "extra_at_th": {}}',
 'Builders everyone has. extra_at_th adds builders from a Town Hall level, e.g. {"5": 1}.'),
('raid_loot',   '{"steal_pct_by_stars": {"1": 10, "2": 20, "3": 30},
                  "cap_by_attacker_th": {"1": 300, "2": 400, "3": 500, "4": 600, "5": 700, "6": 800, "7": 900, "8": 1000},
                  "win_bonus_by_stars": {"1": 100, "2": 250, "3": 400}}',
 'Phase 3. Stolen = % of the defender''s unprotected gold (by stars), capped by the attacker''s Town Hall. Plus a win bonus paid by the game (not taken from the defender).');

create function public._econ(p_key text)
returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce((select value from public.economy_config where key = p_key), '{}'::jsonb) $$;

-- -----------------------------------------------------------------------------
-- 2. Building numbers
--    Times: Lv2 1 min · Lv3 5 min · Lv4 15 min · Lv5 30 min · Lv6 1 h · Lv7 2 h · Lv8+ 4 h
-- -----------------------------------------------------------------------------
update public.building_defs d
   set build_seconds = v.secs
  from (values (2, 60), (3, 300), (4, 900), (5, 1800), (6, 3600), (7, 7200),
               (8, 14400), (9, 14400), (10, 14400)) as v(level, secs)
 where d.level = v.level;

-- Town Hall: cost to reach the level, and the gold it stores
update public.building_defs d
   set cost = v.cost, storage_cap = v.store
  from (values (1, 0, 1500), (2, 1000, 2500), (3, 2000, 3500), (4, 3000, 5000),
               (5, 4000, 6500), (6, 4250, 8000), (7, 5500, 10000), (8, 6800, 12000)) as v(level, cost, store)
 where d.type = 'town_hall' and d.level = v.level;

-- Gold Mine: gold per hour; holds 3 hours of output
update public.building_defs d
   set cost = v.cost, gold_per_hour = v.gph, mine_cap = v.gph * 3
  from (values (1, 150, 200), (2, 400, 300), (3, 600, 400), (4, 800, 550),
               (5, 1000, 700), (6, 1400, 900), (7, 1700, 1100), (8, 2100, 1400)) as v(level, cost, gph)
 where d.type = 'gold_mine' and d.level = v.level;

-- Gold Vault: extra storage (raid protection % unchanged)
update public.building_defs d
   set cost = v.cost, storage_cap = v.store
  from (values (1, 300, 1000), (2, 400, 1500), (3, 600, 2000), (4, 800, 3000),
               (5, 1000, 4000), (6, 1400, 5000), (7, 1700, 6500), (8, 2100, 8000)) as v(level, cost, store)
 where d.type = 'gold_vault' and d.level = v.level;

-- Cannon
update public.building_defs d
   set cost = v.cost
  from (values (1, 250), (2, 400), (3, 600), (4, 800), (5, 1000), (6, 1400), (7, 1700), (8, 2100)) as v(level, cost)
 where d.type = 'cannon' and d.level = v.level;

-- Hero Hall (level = max hero level; still capped at Town Hall + 2)
update public.building_defs d
   set cost = v.cost
  from (values (1, 0), (2, 400), (3, 500), (4, 600), (5, 800), (6, 1000), (7, 1400),
               (8, 1700), (9, 2100), (10, 2500)) as v(level, cost)
 where d.type = 'hero_hall' and d.level = v.level;

-- Hero levels: cost 100 × level, time 5 min × level (max 1 h)
update public.hero_level_defs
   set cost = case when level = 1 then 0 else 100 * level end,
       build_seconds = case when level = 1 then 0 else least(3600, 300 * level) end;

-- Character unlocks (friend still gets 20%)
update public.character_unlock_tiers t
   set gold = v.gold, required_th = v.th
  from (values (2, 300, 2), (3, 700, 2), (4, 1200, 3), (5, 2000, 3), (6, 3000, 4)) as v(nth, gold, th)
 where t.nth = v.nth;

-- -----------------------------------------------------------------------------
-- 3. Builders and starting gold come from economy_config
-- -----------------------------------------------------------------------------
create or replace function public._builders_total(p_th integer)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce((public._econ('builders') ->> 'base')::integer, 2)
       + coalesce((select sum(v::integer) from jsonb_each_text(public._econ('builders') -> 'extra_at_th') t(k, v)
                    where p_th >= k::integer), 0)::integer
$$;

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

  return p_id;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Daily login bonus
-- -----------------------------------------------------------------------------
alter table public.players add column daily_bonus_on date;   -- last bonus (IST date)

/** First call each IST day pays the daily bonus; later calls pay nothing. */
create function public.claim_daily_bonus()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p      public.players;
  v_gold bigint := coalesce((public._econ('daily_bonus') ->> 'gold')::bigint, 0);
begin
  p := public._me();
  perform public._require_linked(p);
  select * into p from public.players where id = p.id for update;
  if p.daily_bonus_on is not null and p.daily_bonus_on >= public._ist_today() then
    return jsonb_build_object('granted', false, 'gold', 0);
  end if;
  update public.players set daily_bonus_on = public._ist_today() where id = p.id;
  if v_gold > 0 then
    perform public._apply_gold(p.id, v_gold, 'daily_bonus');
  end if;
  return jsonb_build_object('granted', v_gold > 0, 'gold', v_gold);
end $$;

-- -----------------------------------------------------------------------------
-- 5. Running timers: nothing waits longer than its new duration
-- -----------------------------------------------------------------------------
update public.buildings b
   set upgrade_ends_at = b.upgrade_started_at + make_interval(secs => d.build_seconds)
  from public.building_defs d
 where b.upgrade_ends_at is not null
   and d.type = b.type and d.level = b.level + 1
   and b.upgrade_ends_at > b.upgrade_started_at + make_interval(secs => d.build_seconds);

update public.player_heroes h
   set upgrade_ends_at = h.upgrade_started_at + make_interval(secs => l.build_seconds)
  from public.hero_level_defs l
 where h.upgrade_ends_at is not null
   and l.level = h.level + 1
   and h.upgrade_ends_at > h.upgrade_started_at + make_interval(secs => l.build_seconds);

-- -----------------------------------------------------------------------------
-- 6. Admin: edit economy_config from Dev tools
-- -----------------------------------------------------------------------------
create function public.admin_set_economy(p_key text, p_value jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'The value must be a JSON object.';
  end if;
  update public.economy_config set value = p_value, updated_at = now() where key = p_key;
  if not found then raise exception 'Unknown economy key %.', p_key; end if;
end $$;

-- -----------------------------------------------------------------------------
-- 7. Security
-- -----------------------------------------------------------------------------
alter table public.economy_config enable row level security;
create policy "members read economy config" on public.economy_config
  for select to authenticated using (public.is_allowed());
revoke all on public.economy_config from anon;
revoke insert, update, delete, truncate on public.economy_config from authenticated;
grant select on public.economy_config to authenticated;

revoke all on function public._econ(text) from public, anon, authenticated;
revoke all on function public.claim_daily_bonus(), public.admin_set_economy(text, jsonb) from public, anon;
grant execute on function public.claim_daily_bonus(), public.admin_set_economy(text, jsonb) to authenticated;

commit;
