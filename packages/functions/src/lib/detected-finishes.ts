/**
 * Finishes the AI read from a shade's photo (`shade.detected_finishes`), used where the shade has
 * none of its own. They are a guess: responses send them apart from `finishes`, and nothing writes
 * them there. The SQL uses the alias `s` = shade.
 */

/** No finish from a store or a user, and no admin who emptied the list on purpose. */
const NO_OWN_FINISH_SQL = `(cardinality(s.finishes) = 0 AND COALESCE(btrim(s.finish), '') = '' AND s.finishes_source <> 'admin')`;

/** The photo's finishes of a shade with none of its own, else NULL. */
export const DETECTED_FINISHES_SQL = `CASE WHEN ${NO_OWN_FINISH_SQL} THEN NULLIF(s.detected_finishes, ARRAY[]::text[]) END`;

/** The first finish a shade shows, to sort by; '' without one. A blank legacy finish is none, as above. */
export const FINISH_SORT_SQL = `COALESCE(s.finishes[1], NULLIF(btrim(s.finish), ''), (${DETECTED_FINISHES_SQL})[1], '')`;

/**
 * Shades that show one of the finishes. The multi-finish list decides when it is filled; the legacy
 * single finish, then the photo's, count only for a shade without one.
 */
export function finishFilterSql(canonicalParam: string, legacyParam: string): string {
  return `(COALESCE(s.finishes, ARRAY[]::text[]) && ${canonicalParam}::text[] OR (cardinality(COALESCE(s.finishes, ARRAY[]::text[])) = 0 AND LOWER(s.finish) = ANY(${legacyParam}::text[])) OR (${NO_OWN_FINISH_SQL} AND s.detected_finishes && ${canonicalParam}::text[]))`;
}
