/**
 * The text search of `GET /api/polishes?search=`. Pure SQL building over the aliases of the
 * polishes queries: `s` = shade, `b` = brand, `ui` = the caller's inventory row.
 *
 * Every word must appear in some field, not all of them in the same one, so "OPI Test Twilight"
 * finds the shade Test Twilight of the brand OPI (#802).
 */

/** Apostrophes in use: straight, the curly ones phone keyboards type, backtick and acute. */
const APOSTROPHES = /['’‘ʼ`´]/g;

/** `ILIKE` pattern for "contains this word": `%`, `_` and `\` are plain characters. */
function containsPattern(word: string): string {
  // `_` matches any one character, so either kind of apostrophe finds the other.
  return `%${word.replace(/[\\%_]/g, "\\$&").replace(APOSTROPHES, "_")}%`;
}

/** The distinct words of a search; a word of apostrophes alone would match anything and is dropped. */
export function searchWords(search: string): string[] {
  const words = search.trim().split(/\s+/);
  return [...new Set(words)].filter((word) => word.replace(APOSTROPHES, "") !== "");
}

/**
 * The search condition and its parameters (one per word, from `$firstParamIndex`), or null when
 * the search has no words.
 */
export function buildPolishSearchSql(
  search: string,
  firstParamIndex: number
): { sql: string; params: string[] } | null {
  const words = searchWords(search);
  if (words.length === 0) return null;
  const sql = words
    .map((_word, index) => {
      const param = `$${firstParamIndex + index}`;
      return `(b.name_canonical ILIKE ${param}
          OR s.shade_name_canonical ILIKE ${param}
          OR s.color_name ILIKE ${param}
          OR s.collection ILIKE ${param}
          OR ui.notes ILIKE ${param}
          OR EXISTS (
            SELECT 1 FROM unnest(COALESCE(ui.tags, ARRAY[]::text[])) AS tag
            WHERE tag ILIKE ${param}
          ))`;
    })
    .join(" AND ");
  return { sql, params: words.map(containsPattern) };
}
