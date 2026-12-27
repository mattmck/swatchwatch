-- Up Migration

-- 20261227002300000_split-brand-vendor-aliases.sql
-- Four brand stores spell their own brand in two ways in the product vendor field, so the catalog
-- got two brands for each (counted in their /products.json on 2026-12-27):
-- * ColorClubShopify: "ColorClub" (246 products) and "Color Club" (4);
-- * GlamPolishShopify: "GlamPolish" (191) and "Glam Polish" (29);
-- * MavalaShopify: "Mavala - France" (128) and "Mavala" (21);
-- * EmilyDeMollyShopify: "EmilydeMolly" (3 products on 2026-10-18, none now) and "Emily de Molly".
-- An alias makes the next ingestion file every product under the brand itself, and correct or merge
-- the shades it has a listing for. Shades no store lists any more are merged by the split brand
-- cleanup (src/lib/split-brands.ts), which reads these aliases.
--
-- Only a row without vendorAliases is changed, so the statement is idempotent; each changed row is
-- stamped metadata.vendorAliasesByMigration, so Down removes exactly what Up added. Keep in sync
-- with docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source AS ds
SET metadata = COALESCE(ds.metadata, '{}'::jsonb)
      || jsonb_build_object('vendorAliases', a.aliases, 'vendorAliasesByMigration', '20261227002300000')
FROM (VALUES
  ('ColorClubShopify', '{"ColorClub": "Color Club"}'::jsonb),
  ('GlamPolishShopify', '{"GlamPolish": "Glam Polish"}'::jsonb),
  ('MavalaShopify', '{"Mavala - France": "Mavala"}'::jsonb),
  ('EmilyDeMollyShopify', '{"EmilydeMolly": "Emily de Molly"}'::jsonb)
) AS a(name, aliases)
WHERE ds.name = a.name
  AND NOT (COALESCE(ds.metadata, '{}'::jsonb) ? 'vendorAliases');

COMMIT;

-- Down Migration
-- Remove the aliases and the stamp, only on rows this migration's Up changed.
BEGIN;

UPDATE data_source
SET metadata = metadata - 'vendorAliases' - 'vendorAliasesByMigration'
WHERE metadata->>'vendorAliasesByMigration' = '20261227002300000';

COMMIT;
