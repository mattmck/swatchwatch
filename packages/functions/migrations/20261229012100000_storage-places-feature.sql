-- Up Migration

-- 20261229012100000_storage-places-feature.sql
-- feature_flag gains 'storagePlaces' (#1117), off: whether users see places anywhere in the app. The API works
-- for a signed-in user's own data whatever it says, like every other feature. A row that already exists is
-- kept as it is.
-- Keep in sync with docs/schema.sql (feature_flag).

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('storagePlaces', false)
ON CONFLICT (name) DO NOTHING;

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM feature_flag WHERE name = 'storagePlaces';

COMMIT;
