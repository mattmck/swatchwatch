-- Up Migration

-- 20261230033000000_dnd-gel-alias.sql
-- DND's own store names itself "DND Gel" as the vendor of most products, regular polish included, while
-- retailers' listings are filed under "DND". The alias makes the next import of the store move its
-- polishes to DND (src/lib/brand-store-correction.ts). Idempotent; an alias already there is kept.
-- Keep in sync with docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source
SET metadata = jsonb_set(
      metadata,
      '{vendorAliases}',
      '{"DND Gel": "DND"}'::jsonb || COALESCE(metadata -> 'vendorAliases', '{}'::jsonb)
    )
WHERE name = 'DndShopify'
  AND jsonb_typeof(metadata) = 'object'
  AND COALESCE(jsonb_typeof(metadata -> 'vendorAliases'), 'object') = 'object';

COMMIT;

-- Down Migration
BEGIN;

UPDATE data_source
SET metadata = metadata #- '{vendorAliases,DND Gel}'
WHERE name = 'DndShopify';

COMMIT;
