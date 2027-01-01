-- Up Migration

-- 20261231084005000_inventory-mode.sql
-- Rapid Add's inventory mode (#533): going through a bin without a tap per bottle.
--
-- * feature_flag gains 'inventoryMode', the first feature that starts OFF: it adds polishes without a
--   tap, so turning it on anywhere is the owner's decision (after a bottle replay with 0 wrong
--   matches). A row that already exists is kept as it is.
-- * capture_session, for the scans of the mode:
--     matched_shade_id            what the last check matched with confidence; an automatic add takes
--                                 this shade and no other, so the client's word is never enough. Set
--                                 only while the feature is on for the user
--     auto_added_at               the bottle was added without a tap
--     auto_add_inventory_item_id  the row that add inserted. No foreign key: a row removed since is
--                                 simply no longer there to take back
--     auto_add_undone_at          that add was taken back; only ever set together with auto_added_at
--     review_save                 the last save of the review pass and how the polish was before it
--                                 (lib/capture-review-save.ts), so a lost one can be taken back
--   outcome keeps its values, and stays 'added' after an undo. Count automatic adds by auto_added_at,
--   the wrong ones by auto_add_undone_at, and the ones that stand by the first without the second.
--   Never count wrong adds by outcome.
-- Keep in sync with docs/schema.sql (feature_flag, capture_session).
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261227104919633_inventory-mode.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same.

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('inventoryMode', false)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE capture_session
  ADD COLUMN IF NOT EXISTS matched_shade_id BIGINT,
  ADD COLUMN IF NOT EXISTS auto_added_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_add_inventory_item_id BIGINT,
  ADD COLUMN IF NOT EXISTS auto_add_undone_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_save JSONB;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE capture_session
  DROP COLUMN IF EXISTS review_save,
  DROP COLUMN IF EXISTS auto_add_undone_at,
  DROP COLUMN IF EXISTS auto_add_inventory_item_id,
  DROP COLUMN IF EXISTS auto_added_at,
  DROP COLUMN IF EXISTS matched_shade_id;

DELETE FROM feature_flag WHERE name = 'inventoryMode';

COMMIT;
