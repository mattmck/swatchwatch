-- Up Migration

-- 20261231084003000_catalog-offer-declined.sql
-- A polish a user added themselves (a private `user_submitted` shade) can turn up in the catalog later.
-- Its page then asks "This polish is in the catalog now. Use it?" (#1008, #536). This column remembers
-- the "No thanks" of the row's owner, so the page does not ask again; it goes with the row when the
-- polish is removed. NULL = not declined.
-- See docs/schema.sql → user_inventory_item.
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261227082244000_catalog-offer-declined.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same.

BEGIN;

ALTER TABLE user_inventory_item ADD COLUMN IF NOT EXISTS catalog_offer_declined_at TIMESTAMPTZ;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE user_inventory_item DROP COLUMN IF EXISTS catalog_offer_declined_at;

COMMIT;
