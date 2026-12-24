-- Up Migration

-- 20261224053903000_shade-name-key.sql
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
-- (SHADE_NAME_KEY_EXAMPLES) and a code point sweep through both. Steps:
--   1. ® ™ © ℠ dropped (before NFKD, which would spell ™ out as "TM"), and U+0001, the marker
--      step 5 uses;
--   2. NFKD (accents become separate marks, ² becomes 2, full-width forms become ASCII);
--   3. A-Z lower-cased with translate() (no locale rules, so the result never depends on the
--      database collation);
--   4. a name that is only spaces (any kind, zero-width included) has the key '';
--   5. with the combining marks dropped, a name made only of ASCII letters and digits, spaces
--      and ignorable punctuation ( ! " ' ( ) , . / : ; ? ` _ = & { } | ~ [ ] \ ^ - and the
--      typographic quotes, primes, dashes, bullets and inverted marks), with at least one
--      letter, is a plain name: & -> " and ", a . / , : - between two digits kept, everything
--      else that is not a-z0-9 removed;
--   6. any other name keeps all of its characters: "=" followed by the step-3 text without its
--      spaces. That is a name with a letter outside ASCII, a symbol that carries meaning
--      ( # $ % * + < > @, ♥, an emoji) or no letter at all. Dropping those characters would
--      leave "01" for both "桜 01" and "梅 01", "holo" for "Чёрный Holo" and "Белый Holo", "c"
--      for "C++" and "C#", "3" for "<3" and "</3": two polishes with one key.
-- Every character class is an explicit list (no [[:space:]] or \w, which follow the locale).
--
-- Examples (name -> key), from the table the tests assert:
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
--   A-OK                    -> aok
--   No. 38                  -> no38
--   ÅNGSTRÖM                -> angstrom
--   İstanbul                -> istanbul
--   Day Dream / Daydream    -> daydream
--   Yes / Yes! / Yes?       -> yes
--   Mega                    -> mega
--   Mega (C)                -> megac
--   Mega (TM)               -> megatm
--   Version 1.5             -> version1.5
--   Version 15              -> version15
--   Studio 20/20            -> studio20/20
--   1.5                     -> =1.5
--   15                      -> =15
--   20/20                   -> =20/20
--   3                       -> =3
--   <3                      -> =<3
--   </3                     -> =</3
--   #3                      -> =#3
--   ♥                       -> =♥
--   !!!                     -> =!!!
--   Ω                       -> =Ω
--   桜 01                   -> =桜01
--   梅 01                   -> =梅01
--   さくら Pink             -> =さくらpink
--   Æther                   -> =Æther
--   Straße                  -> =straße
--   I ♥ You                 -> =i♥you
--   I You                   -> iyou
--   Unicorn 🦄              -> =unicorn🦄
--   C++                     -> =c++
--   C#                      -> =c#
--   C                       -> c
--   #Zp1300                 -> =#zp1300
--   Lucky #7                -> =lucky#7
--   100%                    -> =100%
--   '' / spaces / NBSP / ideographic space -> ''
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
           WHEN k.bare = '' THEN ''
           WHEN k.plain ~ '[^a-z0-9 \t\n\r\u000B\u000C\u0085\u00A0\u1680\u2000-\u200D\u2028\u2029\u202F\u205F\u2060\u3000\uFEFF!"''(),./:;?`_=&{}|~\[\]\\\^\-\u00A1\u00AB\u00B7\u00BB\u00BF\u2010-\u2015\u2018-\u201F\u2022\u2032\u2033\u2039\u203A]'
             OR k.plain !~ '[a-z]'
             THEN '=' || k.bare
           ELSE regexp_replace(
                  regexp_replace(
                    replace(k.plain, '&', ' and '),
                    '([0-9])([./,:-])(?=[0-9])',
                    '\1' || chr(1) || '\2',
                    'g'
                  ),
                  '\u0001([./,:-])|[^a-z0-9\u0001]+',
                  '\1',
                  'g'
                )
         END
  FROM (
    SELECT
      regexp_replace(
        n.norm,
        '[ \t\n\r\u000B\u000C\u0085\u00A0\u1680\u2000-\u200D\u2028\u2029\u202F\u205F\u2060\u3000\uFEFF]+',
        '',
        'g'
      ) AS bare,
      regexp_replace(n.norm, '[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]+', '', 'g') AS plain
    FROM (
      SELECT translate(
               normalize(translate(p_name, '®™©℠' || chr(1), ''), NFKD),
               'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
               'abcdefghijklmnopqrstuvwxyz'
             ) AS norm
    ) n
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
