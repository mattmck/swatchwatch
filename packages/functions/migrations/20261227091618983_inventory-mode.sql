-- Up Migration

-- 20261227091618983_inventory-mode.sql
-- Rapid Add's inventory mode (#533): going through a bin without a tap per bottle.
--
-- * feature_flag gains 'inventoryMode', the first feature that starts OFF: it adds polishes without a
--   tap, so turning it on anywhere is the owner's decision (after a bottle replay with 0 wrong
--   matches). A row that already exists is kept as it is.
-- * capture_session says which scans were added automatically, so wrong automatic adds can be counted:
--     auto_added_at               the scan's bottle was added without a tap; outcome is 'added' too
--     auto_add_inventory_item_id  the row that add inserted. No foreign key: a row removed since is
--                                 simply no longer there to take back
--     auto_add_undone_at          the add was taken back, or refused before it arrived
--   outcome keeps its values: every count of adds stays right without knowing about the mode.
-- Keep in sync with docs/schema.sql (feature_flag, capture_session).

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('inventoryMode', false)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE capture_session
  ADD COLUMN IF NOT EXISTS auto_added_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_add_inventory_item_id BIGINT,
  ADD COLUMN IF NOT EXISTS auto_add_undone_at TIMESTAMPTZ;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE capture_session
  DROP COLUMN IF EXISTS auto_add_undone_at,
  DROP COLUMN IF EXISTS auto_add_inventory_item_id,
  DROP COLUMN IF EXISTS auto_added_at;

DELETE FROM feature_flag WHERE name = 'inventoryMode';

COMMIT;
