-- Up Migration

-- 20261231084012000_storage-places.sql
-- Which bin, box or drawer a polish lives in (#1117): a user's own places, in their own order, and the place
-- of each inventory row. One place per polish; a row whose place is deleted has none.
--
-- The foreign key does not stop a row from pointing at another user's place: every write looks the place up
-- with the caller's user_id in the same statement (packages/functions/src/lib/storage-places.ts).
-- Keep in sync with docs/schema.sql (storage_place, user_inventory_item).
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261229012000000_storage-places.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same, with IF NOT EXISTS,
-- so a database that ran the old file can run this one (scripts/forget-renamed-migrations.cjs).

BEGIN;

CREATE TABLE IF NOT EXISTS storage_place (
  storage_place_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  name TEXT NOT NULL
    CONSTRAINT chk_storage_place_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  position INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_storage_place_name
  ON storage_place (user_id, lower(btrim(name)));

ALTER TABLE user_inventory_item
  ADD COLUMN IF NOT EXISTS storage_place_id BIGINT
    CONSTRAINT fk_user_inventory_storage_place REFERENCES storage_place(storage_place_id) ON DELETE SET NULL;

-- For the Place filter and the counts, and for the SET NULL of a deleted place.
CREATE INDEX IF NOT EXISTS idx_user_inventory_place
  ON user_inventory_item (user_id, storage_place_id)
  WHERE storage_place_id IS NOT NULL;

COMMIT;

-- Down Migration

BEGIN;

DROP INDEX IF EXISTS idx_user_inventory_place;
ALTER TABLE user_inventory_item DROP COLUMN IF EXISTS storage_place_id;
DROP TABLE IF EXISTS storage_place;

COMMIT;
