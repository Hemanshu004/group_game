-- =============================================================================
-- Gang Clash — migration 18: live updates, one start-up call, no shield / cooldown
--
-- 1. Supabase Realtime: the app subscribes to its own player's rows (gold, buildings, heroes,
--    army, chests, gear), battles and the group feed, so screens update without a refresh.
--    Realtime respects RLS: everyone still only receives rows they may read.
-- 2. game_boot(): everything the app needs when it opens (player, admin flag, group name,
--    characters, hero config, troops, village colours, skins, top-bar status) in ONE call
--    instead of nine.
-- 3. User decision (2026-12-14): no shield after being raided and no same-target cooldown —
--    anyone can attack anyone again at once. Both stay in economy_config.attacks
--    (shield_minutes / same_target_cooldown_minutes = 0 = off) so Dev tools can turn them back
--    on. "Someone else is raiding them right now" still blocks (two battles on one village at
--    the same time can't both be settled fairly). The 3-minute battle timer stays.
--
-- Run after migration 17.
-- =============================================================================

do $$
begin
  if to_regclass('public.push_subscriptions') is null then
    raise exception 'Run migration 16 (20261212270000_phase3c_raids.sql) first.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Realtime
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['players', 'buildings', 'player_heroes', 'player_troops', 'player_chests',
                           'player_gear', 'battles', 'feed'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 2. One start-up call (runs as the caller: RLS applies as for the separate reads)
-- -----------------------------------------------------------------------------
create or replace function public.game_boot()
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  p public.players;
  v_linked boolean;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  select * into p from public.players where id = auth.uid();
  if not found then
    return jsonb_build_object('player', null);
  end if;
  v_linked := p.character_id is not null;
  return jsonb_build_object(
    'player',     to_jsonb(p),
    'is_admin',   public.is_admin(),
    'group_name', (select group_name from public.game_settings limit 1),
    'characters', coalesce((select jsonb_agg(to_jsonb(c) order by c.sort) from public.character_defs c), '[]'),
    'config',     coalesce((select jsonb_object_agg(key, value) from public.hero_progression_config), '{}'),
    'troops',     coalesce((select jsonb_agg(to_jsonb(t) order by t.sort) from public.troop_defs t), '[]'),
    'colors',     case when v_linked then coalesce((select jsonb_agg(jsonb_build_object(
                    'character_id', v.character_id, 'roof', v.roof, 'flag', v.flag)) from public.village_colors v), '[]') end,
    'skins',      case when v_linked then public.hero_skins() end,
    'status',     case when v_linked then public.my_status() end,
    'bonus_due',  v_linked and (p.daily_bonus_on is null or p.daily_bonus_on < (now() at time zone 'Asia/Kolkata')::date));
end $$;

revoke all on function public.game_boot() from public, anon;
grant execute on function public.game_boot() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. No shield, no same-target cooldown (0 = off)
-- -----------------------------------------------------------------------------
update public.economy_config
   set value = value || '{"shield_minutes": 0, "same_target_cooldown_minutes": 0}'::jsonb
 where key = 'attacks';

update public.players set shield_until = null where shield_until is not null;
