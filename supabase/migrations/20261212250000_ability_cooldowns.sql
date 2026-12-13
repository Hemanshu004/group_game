-- =============================================================================
-- Gang Clash: hero abilities on a cooldown instead of once per battle.
--
-- Run AFTER 20261212240000_no_attack_limit_no_hero_th_no_shop.sql.
--
--   * character_defs.ability_cooldown_seconds (default 40) — per hero, tune freely.
--     character_defs.ability_first_seconds (default 5) — first use after the drop.
--     The shared battle engine counts both in ticks (10/s), so it stays deterministic.
--   * Abilities now fire ~3–4 times a battle, so each use is weaker. Balance sim
--     (6 heroes + full army and Hemanshu + Kanishka, TH4–8, 4 sides, heroes
--     casting whenever ready) back to the once-per-battle results:
--       damage ×0.5, healing / shields ×0.4, durations ×0.7.
--     Healing Bloom every 40 s does not make heroes unkillable (heroes alive at
--     the end: about the same as before).
--   * Gold Heist's loot bonus no longer stacks across uses (the best heist counts).
--
-- One transaction: if anything fails, nothing changes.
-- =============================================================================

begin;

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'character_unlock_tiers' and column_name = 'required_th') then
    raise exception 'Run 20261212240000_no_attack_limit_no_hero_th_no_shop.sql first.';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'character_defs' and column_name = 'ability_cooldown_seconds') then
    raise exception 'This migration has already been run.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Cooldown per hero
-- -----------------------------------------------------------------------------
alter table public.character_defs
  add column ability_cooldown_seconds smallint not null default 40
    check (ability_cooldown_seconds between 5 and 180),
  add column ability_first_seconds smallint not null default 5
    check (ability_first_seconds between 0 and 60);

-- -----------------------------------------------------------------------------
-- 2. Weaker per use (damage ×0.5, healing / shields ×0.4, durations ×0.7)
-- -----------------------------------------------------------------------------
update public.character_defs set
  ability = '{"damage": 480, "buff_pct": 30, "buff_seconds": 6, "buff_radius_tiles": 3}',
  ability_desc = '480 damage to one target, and all allies within 3 tiles deal +30% damage for 6s. Every 40s.'
 where id = 'hemanshu';
update public.character_defs set
  ability = '{"seconds": 7, "taunt_radius_tiles": 6, "damage_reduction_pct": 50}',
  ability_desc = 'All defenses within 6 tiles must target him for 7s, and he takes 50% less damage. Every 40s.'
 where id = 'shailendra';
update public.character_defs set
  ability = '{"damage": 200, "max_targets": 5, "radius_tiles": 6}',
  ability_desc = '200 damage to up to 5 buildings within 6 tiles. Every 40s.'
 where id = 'aarya';
update public.character_defs set
  ability = '{"loot_bonus_pct": 20, "untargetable_seconds": 4}',
  ability_desc = 'Dashes to the nearest gold building, is untargetable for 4s, and that building drops +20% loot. Every 40s.'
 where id = 'subhash';
update public.character_defs set
  ability = '{"damage": 360, "radius_tiles": 2, "delay_seconds": 1}',
  ability_desc = 'After a 1s warning circle, 360 splash damage in a 2-tile radius. Every 40s.'
 where id = 'nirmal';
update public.character_defs set
  ability = '{"seconds": 4, "heal_total": 512, "radius_tiles": 4}',
  ability_desc = 'Heals all allies within 4 tiles for a total of 512 HP over 4s. Every 40s.'
 where id = 'kanishka';

update public.hero_progression_config set
  value = '{
     "hemanshu":   {"3": {"label": "Rage Slash hits 2 targets", "ability": {"targets": 2}},
                    "5": {"label": "Rage buff lasts 9s", "ability": {"buff_seconds": 9}}},
     "shailendra": {"3": {"label": "Iron Wall lasts 10s", "ability": {"seconds": 10}},
                    "5": {"label": "Iron Wall reflects 20% damage", "ability": {"reflect_pct": 20}}},
     "aarya":      {"3": {"label": "Arrow Rain hits 7 buildings", "ability": {"max_targets": 7}},
                    "5": {"label": "Arrow Rain also slows defenses (−30% fire rate, 4s)", "ability": {"slow_pct": 30, "slow_seconds": 4}}},
     "subhash":    {"3": {"label": "Gold Heist +35% loot", "ability": {"loot_bonus_pct": 35}},
                    "5": {"label": "Gold Heist steals from 2 buildings", "ability": {"targets": 2}}},
     "nirmal":     {"3": {"label": "Meteor hits twice", "ability": {"hits": 2}},
                    "5": {"label": "Meteor leaves burning ground (32/s, 6s)", "ability": {"burn_dps": 32, "burn_seconds": 6}}},
     "kanishka":   {"3": {"label": "Healing Bloom adds a 128 HP shield (8s)", "ability": {"shield_hp": 128, "shield_seconds": 8}},
                    "5": {"label": "Healing Bloom revives one fallen troop", "ability": {"revives": 1}}}
   }'::jsonb
 where key = 'star_abilities';

commit;
