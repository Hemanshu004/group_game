-- =============================================================================
-- Gang Clash — migration 17: raid win bonus scaled by the attacker's Town Hall
--
-- User decision (2026-12-13): a decent raid (2★) must never lose gold at any Town Hall.
-- The 2★ bonus at each Town Hall is at least the most a full army can cost there
-- (camp space × 12.5 gold, the priciest troop per housing): TH1 240 · TH2 312 · TH3 375 ·
-- TH4 875 · TH5 1000 · TH6 1125 · TH7–8 1250. So even with 0 loot, 2★ pays the army back.
-- 1★ ≈ 40% and 3★ ≈ 160% of the 2★ bonus (same shape as the old 100 / 250 / 400).
-- Still limited by the attacker's free storage, like loot.
-- Pacing sim (1 raid per visit, full army): Town Hall 8 in 6.5 days (was 6.9), max in 12 (was 13).
-- Heroes still take no camp space (no hero limit): unchanged.
--
-- Only adds a key to economy_config.raid_loot (editable in Dev tools) and replaces _settle_battle
-- with the one-line bonus change. Run after migration 16.
-- =============================================================================

do $$
begin
  if to_regclass('public.push_subscriptions') is null then
    raise exception 'Run migration 16 (20261212270000_phase3c_raids.sql) first.';
  end if;
end $$;

update public.economy_config
   set value = value || jsonb_build_object('win_bonus_by_th', '{
         "1": {"1": 100, "2": 250,  "3": 400},
         "2": {"1": 150, "2": 350,  "3": 550},
         "3": {"1": 150, "2": 400,  "3": 650},
         "4": {"1": 350, "2": 900,  "3": 1450},
         "5": {"1": 400, "2": 1000, "3": 1600},
         "6": {"1": 450, "2": 1150, "3": 1850},
         "7": {"1": 500, "2": 1250, "3": 2000},
         "8": {"1": 500, "2": 1250, "3": 2000}}'::jsonb),
       note = 'Stolen = % of the defender''s unprotected gold (by stars), capped by the attacker''s Town Hall. '
              || 'Plus a win bonus paid by the game (win_bonus_by_th: attacker Town Hall → stars; '
              || 'win_bonus_by_stars is the fallback). A 2★ bonus covers a full army at that Town Hall.'
 where key = 'raid_loot';

create or replace function public._settle_battle(p_battle uuid, p_inputs jsonb, p_result jsonb, p_verified boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  b        public.battles;
  att      public.players;
  def      public.players;
  owner    public.players;
  v_loot   jsonb := public._econ('raid_loot');
  v_tr     jsonb := public._econ('trophies');
  v_att    jsonb := public._econ('attacks');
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
  v_used   jsonb;
  v_heroes text[];
  v_src    jsonb := public._cfg('shard_sources') -> 'raid_win';
  v_bond   jsonb := public._cfg('bond');
  v_shards jsonb := '{}';
  v_roys   jsonb := '[]';
  v_chests integer := 0;
  v_n      integer;
  v_roy    bigint;
  v_text   text;
  h        text;
begin
  select * into b from public.battles where id = p_battle for update;
  select * into att from public.players where id = b.attacker_id for update;
  select * into def from public.players where id = b.defender_id for update;

  -- stars from % and the Town Hall
  v_stars := (case when v_pct >= 50 then 1 else 0 end) + (case when v_th then 1 else 0 end)
           + (case when v_pct >= 100 then 1 else 0 end);

  v_used := public._spend_battle_troops(b.id, p_result -> 'used');
  -- heroes actually dropped (and brought to this battle)
  v_heroes := array(select x from jsonb_array_elements_text(
                      case when jsonb_typeof(p_result -> 'heroesUsed') = 'array' then p_result -> 'heroesUsed' else '[]'::jsonb end) x
                     where x = any (b.heroes));

  -- Gold Heist only counts if Subhash was in the battle
  if not ('subhash' = any (v_heroes)) then v_heist := 0; end if;

  if v_stars > 0 then
    v_cap   := coalesce((v_loot -> 'cap_by_attacker_th' ->> att.town_hall_level::text)::integer, 300);
    v_steal := def.gold * (100 - public._protected_pct(def.id)) / 100
               * coalesce((v_loot -> 'steal_pct_by_stars' ->> v_stars::text)::integer, 0) / 100;
    v_steal := v_steal * (100 + v_heist) / 100;
    v_steal := least(v_steal, v_cap * (100 + v_heist) / 100, def.gold);
    -- win bonus by the attacker's Town Hall (a 2★ raid always pays back a full army); old flat table as fallback
    v_bonus := coalesce((v_loot -> 'win_bonus_by_th' -> att.town_hall_level::text ->> v_stars::text)::integer,
                        (v_loot -> 'win_bonus_by_stars' ->> v_stars::text)::integer, 0);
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

  -- raided with ≥ 1★: a short shield (real players only; test bots stay open for practice)
  if v_stars > 0 and not def.is_bot then
    update public.players
       set shield_until = now() + make_interval(mins => coalesce((v_att ->> 'shield_minutes')::integer, 5))
     where id = def.id;
  end if;

  -- hero rewards for a won raid
  if v_stars > 0 then
    foreach h in array v_heroes loop
      -- shards for each hero used
      v_n := coalesce((v_src ->> 'min')::integer, 2)
           + floor(random() * (coalesce((v_src ->> 'max')::integer, 5) - coalesce((v_src ->> 'min')::integer, 2) + 1))::integer;
      update public.player_heroes set shards = shards + v_n
       where player_id = att.id and character_id = h;
      if found then v_shards := v_shards || jsonb_build_object(h, v_n); end if;

      -- a friend's hero: +1 bond raid, and that friend earns a share of the loot
      if h is distinct from att.character_id then
        update public.player_heroes set bond_raids = bond_raids + 1
         where player_id = att.id and character_id = h;
        select * into owner from public.players where character_id = h and id <> att.id for update;
        if found and v_steal > 0 then
          v_roy := v_steal * coalesce((v_bond ->> 'friend_loot_pct')::integer, 5) / 100;
          v_roy := least(v_roy, greatest(0, public._gold_capacity(owner.id) - owner.gold));
          if v_roy > 0 then
            perform public._apply_gold(owner.id, v_roy, 'hero_loot_share', b.id,
                                       jsonb_build_object('by', att.id, 'character', h));
            v_roys := v_roys || jsonb_build_array(jsonb_build_object('player', owner.id, 'character', h, 'gold', v_roy));
          end if;
        end if;
      end if;
    end loop;

    if v_stars = 3 then
      v_chests := coalesce((public._cfg('chests') -> 'raid' ->> 'per_three_star_raid')::integer, 1);
      insert into public.player_chests (player_id, kind, source)
      select att.id, 'raid', 'raid' from generate_series(1, v_chests);
    end if;
  end if;

  update public.battles
     set status = 'done', finished_at = now(), inputs = public._clean_inputs(p_inputs),
         result = p_result || jsonb_build_object('used', v_used, 'heroesUsed', to_jsonb(v_heroes), 'verified', p_verified,
                                                 'shards', v_shards, 'chests', v_chests, 'royalties', v_roys),
         stars = v_stars, pct = v_pct, loot = v_steal, bonus = v_bonus, trophies = v_troph, def_trophies = v_dtroph,
         verified = p_verified
   where id = b.id;

  -- group feed
  if v_stars > 0 then
    v_text := '⚔️ ' || public._pname(att.id) || ' raided ' || public._pname(def.id) || ' — ' || v_stars || '★'
              || case when v_steal > 0 then ', stole ' || v_steal || ' gold' else '' end;
  else
    v_text := '🛡️ ' || public._pname(def.id) || '''s village held off ' || public._pname(att.id) || ' (' || v_pct || '%)';
  end if;
  insert into public.feed (kind, actor_id, subject_id, text, involves_bot, meta)
  values ('raid', att.id, def.id, v_text, att.is_bot or def.is_bot,
          jsonb_build_object('battle', b.id, 'stars', v_stars, 'loot', v_steal, 'pct', v_pct));
  if jsonb_array_length(v_roys) > 0 then
    insert into public.feed (kind, actor_id, subject_id, text, involves_bot, meta)
    select 'hero_share', (r ->> 'player')::uuid, att.id,
           '💚 ' || public._pname((r ->> 'player')::uuid) || ' earned ' || (r ->> 'gold') || ' gold — '
             || public._pname(att.id) || ' raided with the ' || c.name || ' hero',
           att.is_bot or def.is_bot,
           jsonb_build_object('battle', b.id, 'gold', (r ->> 'gold')::integer, 'character', r ->> 'character')
      from jsonb_array_elements(v_roys) r
      join public.character_defs c on c.id = r ->> 'character';
  end if;

  return jsonb_build_object(
    'stars', v_stars, 'pct', v_pct, 'loot', v_steal, 'bonus', v_bonus,
    'trophies', v_troph, 'used', v_used,
    'gold', (select gold from public.players where id = att.id),
    'heist_pct', v_heist, 'verified', p_verified,
    'shards', v_shards, 'chests', v_chests, 'royalties', v_roys);
end $$;

revoke all on function public._settle_battle(uuid, jsonb, jsonb, boolean) from public, anon, authenticated;
