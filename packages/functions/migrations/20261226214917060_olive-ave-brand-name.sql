-- Up Migration

-- 20261226214917060_olive-ave-brand-name.sql
-- Olive Ave Polish's own store lists most products under vendor "Oliveavepolish" and a few under
-- "Olive Ave Polish", so the catalog got a brand named "Oliveavepolish". This gives it its real name.
-- * The brand row is renamed and keeps its shades; the old spelling stays as an alias, which is how
--   ingestion resolves the vendor afterwards. When both rows exist, nothing is renamed if the
--   properly named one holds data (NOTICE; an admin merges by hand), else the empty one goes.
-- * The store gets a vendor alias, so a database without the brand never creates the old spelling.
-- Keep in sync with docs/seed_data_sources.sql. Idempotent.

BEGIN;

DO $$
DECLARE
  old_id BIGINT;
  new_id BIGINT;
BEGIN
  SELECT brand_id INTO old_id FROM brand WHERE name_canonical = 'Oliveavepolish';
  SELECT brand_id INTO new_id FROM brand WHERE name_canonical = 'Olive Ave Polish';
  IF old_id IS NULL THEN
    RETURN;
  END IF;

  IF new_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM shade WHERE brand_id = new_id)
       OR EXISTS (SELECT 1 FROM sku WHERE brand_id = new_id)
       OR EXISTS (SELECT 1 FROM product_line WHERE brand_id = new_id)
       OR EXISTS (SELECT 1 FROM brand_ingest_profile WHERE brand_id = new_id) THEN
      RAISE NOTICE 'brands "Oliveavepolish" and "Olive Ave Polish" both hold data; not renamed';
      RETURN;
    END IF;
    INSERT INTO brand_alias (brand_id, alias)
    SELECT old_id, alias FROM brand_alias WHERE brand_id = new_id
    ON CONFLICT (brand_id, alias) DO NOTHING;
    DELETE FROM brand_alias WHERE brand_id = new_id;
    DELETE FROM brand WHERE brand_id = new_id;
  END IF;

  UPDATE brand SET name_canonical = 'Olive Ave Polish' WHERE brand_id = old_id;
  DELETE FROM brand_alias WHERE brand_id = old_id AND lower(alias) = lower('Olive Ave Polish');
  INSERT INTO brand_alias (brand_id, alias)
  VALUES (old_id, 'Oliveavepolish')
  ON CONFLICT (brand_id, alias) DO NOTHING;
END $$;

UPDATE data_source
SET metadata = COALESCE(metadata, '{}'::jsonb)
      || jsonb_build_object(
           'vendorAliases', '{"Oliveavepolish": "Olive Ave Polish"}'::jsonb,
           'vendorAliasesByMigration', '20261226214917060'
         )
WHERE name = 'OliveAvePolishShopify'
  AND NOT (COALESCE(metadata, '{}'::jsonb) ? 'vendorAliases');

COMMIT;

-- Down Migration
-- The vendor alias goes. The brand keeps its proper name: the old one was a fault, and code of any
-- version finds it through the alias.

BEGIN;

UPDATE data_source
SET metadata = metadata - 'vendorAliases' - 'vendorAliasesByMigration'
WHERE name = 'OliveAvePolishShopify'
  AND metadata ->> 'vendorAliasesByMigration' = '20261226214917060';

COMMIT;
