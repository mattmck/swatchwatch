-- Up Migration

-- 20261231084006000_manicure-look.sql
-- Wearing a look used to forget the look (#1015): the mani kept its polishes and nothing said that they
-- were "French Modern". A mani logged with "Wear this" now keeps the look's name, as it was then, and its
-- key (`user_look.look_key`: template or trend set id, then the shade ids), so the mani log can name it and
-- a saved look can say when it was worn. No foreign key: a look can be worn without being saved, and
-- removing a saved look leaves the log alone.
-- NULL for every other mani, and for those logged before this.
-- See docs/schema.sql → manicure.
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261227111026000_manicure-look.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same.

BEGIN;

ALTER TABLE manicure
  ADD COLUMN IF NOT EXISTS look_key TEXT,
  ADD COLUMN IF NOT EXISTS look_name TEXT;

ALTER TABLE manicure DROP CONSTRAINT IF EXISTS chk_manicure_look;
ALTER TABLE manicure ADD CONSTRAINT chk_manicure_look CHECK (
  (look_key IS NULL) = (look_name IS NULL)
  AND char_length(look_key) BETWEEN 3 AND 160
  AND char_length(look_name) BETWEEN 1 AND 80
);

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE manicure DROP CONSTRAINT IF EXISTS chk_manicure_look;
ALTER TABLE manicure
  DROP COLUMN IF EXISTS look_name,
  DROP COLUMN IF EXISTS look_key;

COMMIT;
