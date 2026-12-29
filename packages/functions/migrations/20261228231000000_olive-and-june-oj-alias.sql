-- Up Migration

-- 20261228231000000_olive-and-june-oj-alias.sql
-- Olive & June's store lists one of its polishes ("100% CHANCE") with the vendor "O&J", so the
-- catalog got a brand of that name. The alias makes the next import of the store move the polish to
-- Olive & June (src/lib/brand-store-correction.ts). Idempotent; an alias already there is kept.
-- Keep in sync with docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source
SET metadata = jsonb_set(
      metadata,
      '{vendorAliases}',
      '{"O&J": "Olive & June"}'::jsonb || (metadata -> 'vendorAliases')
    )
WHERE name = 'OliveAndJuneShopify'
  AND jsonb_typeof(metadata -> 'vendorAliases') = 'object';

COMMIT;

-- Down Migration
BEGIN;

UPDATE data_source
SET metadata = metadata #- '{vendorAliases,O&J}'
WHERE name = 'OliveAndJuneShopify';

COMMIT;
