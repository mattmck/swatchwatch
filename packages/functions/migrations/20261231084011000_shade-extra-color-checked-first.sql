-- Up Migration

-- 20261231084011000_shade-extra-color-checked-first.sql
-- "Checked" is said of two colors, and the first one is the shade's display color, which a detection run,
-- a store or an Undo can change (#1070). shade_extra_color.checked_first_hex is the first color that was
-- looked at: the check holds only while the shade still shows it, whatever changed it. A check without it
-- counts as none.
-- Keep in sync with docs/schema.sql.
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261228230200000_shade-extra-color-checked-first.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statement is the same, with IF NOT EXISTS,
-- so a database that ran the old file can run this one (scripts/forget-renamed-migrations.cjs).

BEGIN;

ALTER TABLE shade_extra_color
  ADD COLUMN IF NOT EXISTS checked_first_hex TEXT;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE shade_extra_color
  DROP COLUMN IF EXISTS checked_first_hex;

COMMIT;
