-- Up Migration

-- 20261227021700000_merge-cream-into-creme.sql
-- "Cream" and "Creme" are one finish. A first version of the reference data (February 2026) seeded
-- `cream`, the seeds since then `creme`, and a database that got both offers both. The alias
-- cream -> creme (migration 018) never applied there, because a finish that exists under its own name
-- wins over an alias (canonicalizeFinish), so imports kept writing `cream` and a filter on Creme
-- missed those shades. Nothing changes on a database that has only one of the two.
--
-- Same rules as an admin rename (RENAME_SHADE_FINISHES_SQL, admin-reference.ts): `finishes` and
-- `detected_finishes` keep their order and get no doubles; a shade without a list whose legacy
-- `finish` is cream gets {creme}, unless an admin emptied the list; the legacy `finish` column is
-- part of the shade's identity and stays. No user table stores a finish.

BEGIN;

UPDATE shade AS s
SET finishes = CASE
      WHEN cardinality(s.finishes) = 0 THEN ARRAY['creme']
      ELSE ARRAY(
        SELECT CASE WHEN lower(btrim(f.value)) = 'cream' THEN 'creme' ELSE f.value END
        FROM unnest(s.finishes) WITH ORDINALITY AS f(value, ord)
        GROUP BY 1
        ORDER BY min(f.ord)
      )
    END,
    updated_at = now()
WHERE EXISTS (SELECT 1 FROM finish_type WHERE name = 'creme')
  AND (
    EXISTS (SELECT 1 FROM unnest(s.finishes) AS f(value) WHERE lower(btrim(f.value)) = 'cream')
    OR (cardinality(s.finishes) = 0 AND lower(btrim(s.finish)) = 'cream' AND s.finishes_source <> 'admin')
  );

UPDATE shade AS s
SET detected_finishes = ARRAY(
      SELECT CASE WHEN lower(btrim(f.value)) = 'cream' THEN 'creme' ELSE f.value END
      FROM unnest(s.detected_finishes) WITH ORDINALITY AS f(value, ord)
      GROUP BY 1
      ORDER BY min(f.ord)
    ),
    updated_at = now()
WHERE EXISTS (SELECT 1 FROM finish_type WHERE name = 'creme')
  AND EXISTS (SELECT 1 FROM unnest(s.detected_finishes) AS f(value) WHERE lower(btrim(f.value)) = 'cream');

UPDATE finish_normalization
SET normalized_finish_name = 'creme', updated_at = now()
WHERE normalized_finish_name = 'cream'
  AND EXISTS (SELECT 1 FROM finish_type WHERE name = 'creme');

INSERT INTO finish_normalization (source_value, normalized_finish_name)
SELECT 'cream', 'creme'
WHERE EXISTS (SELECT 1 FROM finish_type WHERE name = 'creme')
ON CONFLICT (source_value) DO NOTHING;

DELETE FROM finish_type
WHERE name = 'cream'
  AND EXISTS (SELECT 1 FROM finish_type WHERE name = 'creme');

COMMIT;

-- Down Migration
-- Nothing to undo: which shades said cream is not kept, and code of any version reads creme.
BEGIN;
SELECT 1;
COMMIT;
