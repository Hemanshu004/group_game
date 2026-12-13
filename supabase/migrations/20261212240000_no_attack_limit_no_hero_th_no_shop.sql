-- =============================================================================
-- Gang Clash: three simplifications.
--
-- Run AFTER 20261212230000_battle_rules_all_heroes.sql.
--
--   * NO DAILY ATTACK LIMIT: attack as often as you like. The per-day counter,
--     players.attacks_reset_at and admin_reset_attacks() are removed.
--     (An open battle still blocks a second one until it closes — at most
--     3 min + 1 min grace.) Raiding friends (Phase 3C) will use a 5-minute
--     shield after being raided and a 5-minute same-target cooldown:
--     economy_config.attacks.shield_minutes / same_target_cooldown_minutes.
--   * NO TOWN HALL NEEDED FOR HEROES: unlocks cost gold only (2nd 300 · 3rd 700 ·
--     4th 1,200 · 5th 2,000 · 6th 3,000; the friend still earns 20%).
--     character_unlock_tiers.required_th is dropped.
--   * NO SHOP: hero_progression_config.shop is removed (shards come from raids
--     and the daily chest, gear from 3-star raid chests).
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'players' and column_name = 'attacks_reset_at') then
    raise exception 'Run 20261212230000_battle_rules_all_heroes.sql first (or this migration has already been run).';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. No daily attack limit
-- -----------------------------------------------------------------------------
update public.economy_config
   set value = (value - 'per_day') || '{"shield_minutes": 5, "same_target_cooldown_minutes": 5}',
       note  = 'A battle not finished within battle_seconds + grace_seconds is closed as a loss; heroes per attack; '
            || 'raids on friends (Phase 3C): shield after being raided and same-target cooldown, in minutes. No daily limit.',
       updated_at = now()
 where key = 'attacks';

create or replace function public._attack_block(me public.players, p_target uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t       public.players;
  v_open  public.battles;
begin
  select * into t from public.players where id = p_target;
  if not found or (t.is_bot and not public.is_admin()) then
    return jsonb_build_object('code', 'not_found', 'reason', 'Village not found.');
  end if;
  if t.id = me.id then
    return jsonb_build_object('code', 'own_village', 'reason', 'You cannot attack your own village.');
  end if;
  if not t.is_bot then
    -- Phase 3C adds the 5-minute shield and same-target cooldown here
    return jsonb_build_object('code', 'friends_later',
      'reason', 'Raiding friends opens in the next update. Practise on a test bot for now.');
  end if;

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
  return null;
end $$;

create or replace function public.attack_status(p_target uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me      public.players := public._me();
  v_block jsonb;
begin
  perform public._require_linked(me);
  perform public._close_stale_battles(me.id);
  v_block := public._attack_block(me, p_target);
  return jsonb_build_object(
    'ok', v_block is null,
    'code', v_block ->> 'code',
    'reason', v_block ->> 'reason',
    'until', v_block -> 'until',
    'max_heroes', coalesce((public._econ('attacks') ->> 'max_heroes')::integer, 6));
end $$;

drop function public.admin_reset_attacks();
drop function public._attacks_used(uuid);
alter table public.players drop column attacks_reset_at;

-- -----------------------------------------------------------------------------
-- 2. Heroes: gold only, no Town Hall requirement
-- -----------------------------------------------------------------------------
create or replace function public._unlock_character(p_player uuid, p_character text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p       public.players;
  c       public.character_defs;
  t       public.character_unlock_tiers;
  owner   public.players;
  v_nth   integer;
  v_roy   integer := 0;
  v_actor text;
  v_text  text;
begin
  select * into p from public.players where id = p_player for update;
  select * into c from public.character_defs where id = p_character;
  if not found then raise exception 'Unknown character.'; end if;
  if exists (select 1 from public.player_heroes where player_id = p.id and character_id = c.id) then
    raise exception 'You already have %.', c.name;
  end if;

  -- the starter hero counts as the 1st, so the first purchase is the "2nd" tier
  v_nth := (select count(*) from public.player_heroes where player_id = p.id) + 1;
  select * into t from public.character_unlock_tiers where nth = v_nth;
  if not found then raise exception 'Nothing left to unlock.'; end if;

  perform public._apply_gold(p.id, -t.gold, 'character_unlock', null,
                             jsonb_build_object('character', c.id, 'nth', v_nth));

  -- the friend whose character it is earns the royalty (never the buyer)
  select * into owner from public.players where character_id = c.id and id <> p.id;
  if found then
    v_roy := (t.gold * t.royalty_pct / 100)::integer;
    if v_roy > 0 then
      perform public._apply_gold(owner.id, v_roy, 'unlock_royalty', null,
                                 jsonb_build_object('character', c.id, 'by', p.id));
    end if;
  end if;

  insert into public.player_heroes (player_id, character_id, level, source)
  values (p.id, c.id, 1, 'unlock');

  v_actor := coalesce((select name from public.character_defs where id = p.character_id), p.display_name);
  if c.id = p.character_id then
    v_text := v_actor || ' unlocked their own hero! 🎉';
  else
    v_text := v_actor || ' unlocked ' || c.name || '!';
  end if;
  if owner.id is not null and v_roy > 0 then
    v_text := v_text || ' ' || c.name || ' earned ' || v_roy || ' gold 💚';
  end if;
  insert into public.feed (kind, actor_id, subject_id, text, involves_bot, meta)
  values ('unlock', p.id, owner.id, v_text,
          p.is_bot or coalesce(owner.is_bot, false),
          jsonb_build_object('character', c.id, 'gold', t.gold, 'royalty', v_roy));

  return jsonb_build_object('character', c.id, 'paid', t.gold, 'royalty', v_roy,
                            'owner_paid', owner.id is not null and v_roy > 0, 'text', v_text);
end $$;

alter table public.character_unlock_tiers drop column required_th;

-- prices stay: 2nd 300 · 3rd 700 · 4th 1,200 · 5th 2,000 · 6th 3,000 (20% to the friend)
update public.character_unlock_tiers t
   set gold = v.gold
  from (values (2, 300), (3, 700), (4, 1200), (5, 2000), (6, 3000)) as v(nth, gold)
 where t.nth = v.nth;

-- -----------------------------------------------------------------------------
-- 3. No shop
-- -----------------------------------------------------------------------------
delete from public.hero_progression_config where key = 'shop';

commit;
