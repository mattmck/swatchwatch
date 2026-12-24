-- Up Migration

-- 20261224020636906_shade-name-key.sql
-- One normalized name key for shade lookups (#552).
--
-- Ingestion looked a shade up by lower(shade_name_canonical), so one polish split into two
-- shades when two stores spelled it differently: "You're A Doll" / "You’re A Doll", a trailing
-- "!", "&" versus "and", "E=mc^2" versus "E = mc²". shade_name_key(text) folds those spellings
-- into one key, shade.name_key stores it (STORED GENERATED, so every write path keeps it current
-- and existing rows are filled here), and every ingestion name lookup compares keys.
--
-- The function mirrors shadeNameKey() in packages/shared/src/matching/shade-name-key.ts step
-- for step; packages/functions/tests/shade-name-key.e2e.test.cjs runs the shared example table
-- (SHADE_NAME_KEY_EXAMPLES) through both. Steps:
--   1. ® ™ © ℠ dropped (before NFKD, which would spell ™ out as "TM");
--   2. NFKD (accents become separate marks, ² becomes 2, full-width forms become ASCII);
--   3. A-Z lower-cased with translate() (no locale rules, so the result never depends on the
--      database collation);
--   4. & -> " and ";
--   5. (r), (tm), (c) dropped;
--   6. everything that is not a-z0-9 removed.
-- A name with no letter or digit at all would be empty after step 6: its key is "=" followed by
-- the name with spaces, tabs and line breaks removed and A-Z lower-cased. A blank name has the
-- key ''.
--
-- Examples (name -> key), the same table the tests assert:
--   Curtain Call            -> curtaincall
--   "  curtain   CALL "     -> curtaincall
--   You're A Doll           -> youreadoll
--   You’re A Doll           -> youreadoll
--   You`re A Doll!          -> youreadoll
--   Sip Back & Relax        -> sipbackandrelax
--   Sip Back And Relax      -> sipbackandrelax
--   R&B                     -> randb
--   E=mc^2                  -> emc2
--   E = mc²                 -> emc2
--   H₂O                     -> h2o
--   Crème Brûlée            -> cremebrulee
--   Ｆｕｌｌ　Ｗｉｄｔｈ      -> fullwidth
--   Salt ＆ Pepper          -> saltandpepper
--   Glass Candy™            -> glasscandy
--   Lumos (TM)              -> lumos
--   A-OK                    -> aok
--   No. 38                  -> no38
--   #Zp1300                 -> zp1300
--   Lucky #7                -> lucky7
--   100%                    -> 100
--   Straße                  -> strae
--   ÅNGSTRÖM                -> angstrom
--   İstanbul                -> istanbul
--   ♥                       -> =♥
--   !!!                     -> =!!!
--   Ω                       -> =Ω
--   ''                      -> ''
--
-- Changing the function later: a generated column is not recomputed when its function changes,
-- so the migration that redefines it must also rewrite the column (drop and re-add it).
--
-- docs/schema.sql: shade_name_key() before CREATE TABLE shade, the name_key column and
-- idx_shade_brand_name_key.

BEGIN;

CREATE OR REPLACE FUNCTION shade_name_key(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT CASE
           WHEN k.alnum <> '' THEN k.alnum
           WHEN k.bare <> '' THEN '=' || k.bare
           ELSE ''
         END
  FROM (
    SELECT
      regexp_replace(
        regexp_replace(
          replace(
            translate(
              normalize(translate(p_name, '®™©℠', ''), NFKD),
              'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
              'abcdefghijklmnopqrstuvwxyz'
            ),
            '&',
            ' and '
          ),
          '\((r|tm|c)\)',
          '',
          'g'
        ),
        '[^a-z0-9]+',
        '',
        'g'
      ) AS alnum,
      translate(
        regexp_replace(p_name, '[ \t\n\r]+', '', 'g'),
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        'abcdefghijklmnopqrstuvwxyz'
      ) AS bare
  ) k
$$;

ALTER TABLE shade
  ADD COLUMN IF NOT EXISTS name_key text GENERATED ALWAYS AS (shade_name_key(shade_name_canonical)) STORED;

-- Same-name lookups are always inside one brand.
CREATE INDEX IF NOT EXISTS idx_shade_brand_name_key ON shade (brand_id, name_key);

COMMIT;

-- Down Migration

BEGIN;

DROP INDEX IF EXISTS idx_shade_brand_name_key;
ALTER TABLE shade DROP COLUMN IF EXISTS name_key;
DROP FUNCTION IF EXISTS shade_name_key(text);

COMMIT;
