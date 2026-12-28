-- Up Migration

-- 20261228230000000_multi-color-feature.sql
-- feature_flag gains 'multiColor' (#1070), off: whether users see the second color of a thermal polish
-- and its mark. An admin can label second colors while it is off, and color search finds a shade by
-- either color whatever it says. A row that already exists is kept as it is.
-- Keep in sync with docs/schema.sql (feature_flag).

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('multiColor', false)
ON CONFLICT (name) DO NOTHING;

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM feature_flag WHERE name = 'multiColor';

COMMIT;
