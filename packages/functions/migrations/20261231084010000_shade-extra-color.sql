-- Up Migration

-- 20261231084010000_shade-extra-color.sql
-- The other color of a shade that has two, today a thermal polish (#1070).
--
-- * shade_extra_color holds only the extra color; the first one stays the display color of the shade
--   (vendor > detected > name). role says which state the extra color is, so the display color is the
--   other state. Written only by an admin's Promote in Hex Labeling (lib/vendor-hex.ts) and carried
--   along by a shade merge (lib/extra-color.ts); never by ingestion or a user. checked_at and
--   checked_by_user_id: an admin looked at both colors afterwards and called them right; any change
--   clears them. oklab_l/a/b are generated like those of shade, so color search ranks both colors
--   the same way.
-- * shade_extra_color_missing: thermals an admin found no picture of with both states. They are not
--   offered for labeling until the mark is taken away.
-- Keep in sync with docs/schema.sql.
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261228230100000_shade-extra-color.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same, with IF NOT EXISTS,
-- so a database that ran the old file can run this one (scripts/forget-renamed-migrations.cjs).

BEGIN;

CREATE TABLE IF NOT EXISTS shade_extra_color (
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CONSTRAINT shade_extra_color_position_check CHECK (position BETWEEN 1 AND 3),
  hex TEXT NOT NULL CONSTRAINT shade_extra_color_hex_check CHECK (hex ~ '^#[0-9A-F]{6}$'),
  role TEXT NOT NULL CONSTRAINT shade_extra_color_role_check CHECK (role IN ('cold', 'warm')),
  label_id BIGINT REFERENCES color_training_sample(training_sample_id) ON DELETE SET NULL,
  set_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  checked_at TIMESTAMPTZ,
  oklab_l DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[1]) STORED,
  oklab_a DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[2]) STORED,
  oklab_b DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[3]) STORED,
  PRIMARY KEY (shade_id, position)
);

CREATE TABLE IF NOT EXISTS shade_extra_color_missing (
  shade_id BIGINT PRIMARY KEY REFERENCES shade(shade_id) ON DELETE CASCADE,
  set_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;

-- Down Migration

BEGIN;

DROP TABLE IF EXISTS shade_extra_color_missing;
DROP TABLE IF EXISTS shade_extra_color;

COMMIT;
