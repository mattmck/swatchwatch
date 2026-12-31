-- Up Migration

-- 20261231084013000_storage-places-feature.sql
-- feature_flag gains 'storagePlaces' (#1117), off: whether users see places anywhere in the app. The API works
-- for a signed-in user's own data whatever it says, like every other feature. A row that already exists is
-- kept as it is.
-- Keep in sync with docs/schema.sql (feature_flag).
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261229012100000_storage-places-feature.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same.

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('storagePlaces', false)
ON CONFLICT (name) DO NOTHING;

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM feature_flag WHERE name = 'storagePlaces';

COMMIT;
