-- =============================================================================
-- Gang Clash: launch prep — LAUNCH RESET + admin action log.
--
-- Run AFTER 20261212250000_ability_cooldowns.sql.
--
--   * admin_log: every admin "give gold", "finish all timers" and "launch reset"
--     is written here (who, what, when). Only the admin can read it.
--   * admin_launch_reset('RESET'): one click before launch (typed confirmation).
--       - deletes all test bots (their villages, battles, feed lines cascade),
--       - deletes ALL battles, feed lines and gold transactions (test history),
--       - resets EVERY real player (admin too) to the same start: starting gold,
--         Town Hall 1, all buildings Lv 1, empty army, only the starter hero
--         (Hemanshu Lv 1), 0 trophies (all-time and weekly), no stars / shards /
--         gear / chests, obstacles back, daily bonus + daily chest claimable,
--         no weekly champion.
--       - keeps: allowlist, email ↔ character links, birthdays, village colours,
--         all config tables, voice files (they are files, not in the database).
--   * Tidy-up: battles / player_obstacles had leftover write grants (RLS already
--     blocked them; now revoked too).
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'character_defs' and column_name = 'ability_cooldown_seconds') then
    raise exception 'Run 20261212250000_ability_cooldowns.sql first.';
  end if;
  if to_regclass('public.admin_log') is not null then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Admin log
-- -----------------------------------------------------------------------------
create table public.admin_log (
  id          bigint generated always as identity primary key,
  admin_id    uuid,                      -- auth user id (kept even if the player row goes)
  action      text not null,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index admin_log_created_idx on public.admin_log (created_at desc);

alter table public.admin_log enable row level security;
create policy "admin reads admin log" on public.admin_log
  for select to authenticated using (public.is_admin());
revoke all on public.admin_log from anon, authenticated;
grant select on public.admin_log to authenticated;

create function public._admin_log(p_action text, p_details jsonb default '{}')
returns void
language sql security definer set search_path = ''
as $$
  insert into public.admin_log (admin_id, action, details) values (auth.uid(), p_action, coalesce(p_details, '{}'))
$$;

-- -----------------------------------------------------------------------------
-- 2. Give gold / finish timers: admin-only (as before) and now logged
-- -----------------------------------------------------------------------------
create or replace function public.admin_give_gold(p_player uuid, p_amount integer)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare v_gold bigint;
begin
  perform public._require_admin();
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then
    raise exception 'Amount must be between 1 and 1,000,000.';
  end if;
  v_gold := public._apply_gold(p_player, p_amount, 'admin_grant', null,
                               jsonb_build_object('by', auth.uid()));
  perform public._admin_log('give_gold', jsonb_build_object(
    'player', p_player,
    'name', (select display_name from public.players where id = p_player),
    'amount', p_amount, 'gold_after', v_gold));
  return v_gold;
end $$;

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
  perform public._admin_log('finish_all_timers', jsonb_build_object('players', n));
  return n;
end $$;

-- -----------------------------------------------------------------------------
-- 3. LAUNCH RESET
-- -----------------------------------------------------------------------------
create function public.admin_launch_reset(p_confirm text)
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

  -- test bots and everything of theirs (villages, heroes, battles, feed lines cascade)
  delete from public.players where is_bot;
  get diagnostics v_bots = row_count;

  -- test history
  delete from public.battles;
  get diagnostics v_bat = row_count;
  delete from public.feed;
  get diagnostics v_feed = row_count;
  delete from public.transactions;
  get diagnostics v_tx = row_count;
  update public.game_settings set champion_player_id = null, champion_until = null;

  -- every real player back to the same start
  for p in select id from public.players where not is_bot order by map_spot for update loop
    delete from public.player_troops    where player_id = p.id;
    delete from public.player_chests    where player_id = p.id;
    delete from public.player_gear      where player_id = p.id;   -- before heroes (gear points at them)
    delete from public.player_heroes    where player_id = p.id;
    delete from public.player_obstacles where player_id = p.id;
    delete from public.buildings        where player_id = p.id;

    update public.players
       set town_hall_level = 1, trophies = 0, weekly_trophies = 0, gold = 0,
           daily_bonus_on = null, daily_chest_on = null
     where id = p.id;
    perform public._sync_slots(p.id);
    update public.buildings set level = 1, last_collected_at = now() where player_id = p.id;
    perform public._grant_starter_hero(p.id);
    -- starting gold, as the first row of the fresh ledger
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
-- 4. Grants + tidy-up
-- -----------------------------------------------------------------------------
revoke all on function public._admin_log(text, jsonb) from public, anon, authenticated;
revoke all on function public.admin_launch_reset(text) from public, anon;
grant execute on function public.admin_launch_reset(text) to authenticated;

revoke insert, update, delete, truncate on public.battles from anon, authenticated;
revoke insert, update, delete, truncate on public.player_obstacles from anon, authenticated;

commit;
