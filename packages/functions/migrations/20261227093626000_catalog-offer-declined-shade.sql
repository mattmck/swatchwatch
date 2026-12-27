-- Up Migration

-- 20261227093626000_catalog-offer-declined-shade.sql
-- Which catalog shade the "No thanks" of catalog_offer_declined_at (20261227082244000) was about
-- (#1008): when the catalog's match becomes another shade, the page may ask again. NULL = not declined.
-- See docs/schema.sql → user_inventory_item.

BEGIN;

ALTER TABLE user_inventory_item
  ADD COLUMN IF NOT EXISTS catalog_offer_declined_shade_id BIGINT REFERENCES shade(shade_id) ON DELETE SET NULL;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE user_inventory_item DROP COLUMN IF EXISTS catalog_offer_declined_shade_id;

COMMIT;
