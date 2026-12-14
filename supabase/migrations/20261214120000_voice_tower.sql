-- =============================================================================
-- Gang Clash — migration 19: the Voice Tower in every village
--
-- The Voice Studio building becomes the Voice Tower (same type id `voice_studio`, so
-- battles, upgrades and the engine are unchanged): a tower with a big loudspeaker and a
-- microphone in the village colour. Tapping it opens the Voice Tower screen (every hero's
-- voice pack). It now stands in EVERY village from the start:
--   - its slot opens at Town Hall 1 (was 2) and level 1 needs Town Hall 1;
--   - every village gets it at level 1 right away (no empty plot to build first);
--   - a trigger keeps it at level ≥ 1 for new players, LAUNCH RESET and "reset my progress".
-- Its level still unlocks voice slots / effects (Phase 4 recording).
--
-- Run after migration 18.
-- =============================================================================

do $$
begin
  if to_regprocedure('public.game_boot()') is null then
    raise exception 'Run migration 18 (20261214100000_live_updates_no_shield.sql) first.';
  end if;
end $$;

update public.village_slots set unlock_th = 1 where building_type = 'voice_studio';
update public.building_defs set required_th = 1 where type = 'voice_studio' and level = 1;

-- never an empty plot: the tower is always built
create or replace function public._voice_tower_built()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.type = 'voice_studio' and new.level < 1 and new.upgrade_ends_at is null then
    new.level := 1;
  end if;
  return new;
end $$;

drop trigger if exists voice_tower_built on public.buildings;
create trigger voice_tower_built
  before insert or update of level on public.buildings
  for each row execute function public._voice_tower_built();

-- every existing village: open the slot and build the tower
do $$
declare p record;
begin
  for p in select id from public.players loop
    perform public._sync_slots(p.id);
  end loop;
end $$;

update public.buildings set level = 1
 where type = 'voice_studio' and level < 1 and upgrade_ends_at is null;
