-- Up Migration

-- 20261231084009000_multi-color-feature.sql
-- feature_flag gains 'multiColor' (#1070), off: whether users see the second color of a thermal polish
-- and its mark. An admin can label second colors while it is off, and color search finds a shade by
-- either color whatever it says. A row that already exists is kept as it is.
-- Keep in sync with docs/schema.sql (feature_flag).
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261228230000000_multi-color-feature.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same.

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('multiColor', false)
ON CONFLICT (name) DO NOTHING;

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM feature_flag WHERE name = 'multiColor';

COMMIT;
