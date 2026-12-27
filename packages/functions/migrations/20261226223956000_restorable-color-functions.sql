-- Up Migration

-- restorable-color-functions
-- A pg_dump restore could not load the shade table. shade's generated columns call functions that call
-- each other by bare name, and pg_restore runs with an empty search_path, so every row failed with
-- "function hex_to_oklab(text) does not exist". The Azure Backup vault restores Postgres as such a dump.
-- The callers now name the schema. Their results are unchanged, so no row is rewritten and older code
-- keeps working. Each definition is read back and patched instead of repeated here; a second run finds
-- nothing to change.

BEGIN;

DO $$
DECLARE
  fn regprocedure;
  definition text;
  body_at integer;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.hex_oklab_distance(text, text)'::regprocedure,
    'public.shade_color_family_from_hex(text)'::regprocedure,
    'public.shade_color_family(text, text, text, text[], text)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(fn);
    body_at := position('$function$' IN definition);
    EXECUTE left(definition, body_at - 1) || regexp_replace(
      substr(definition, body_at),
      '(?<![.\w])(hex_to_oklab|shade_color_family_trim|shade_color_family_from_hex)\(',
      'public.\1(',
      'g'
    );
  END LOOP;
END $$;

COMMIT;

-- Down Migration
-- Nothing to undo: the functions return the same values, and the old bodies could not be restored.
SELECT 1;
