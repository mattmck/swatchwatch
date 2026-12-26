import { PRODUCT_CATEGORIES, type CaptureBrandHintEcho, type CaptureBrandRef, type CaptureBrandSource } from "swatchwatch-shared";
import { query } from "./db";
import { isLabelTextOnly } from "./suggested-shade-name";

/** Lowest score (trigram similarity, or word similarity for a typed hint) at which brand text counts as a catalog brand. */
export const BRAND_MATCH_MIN_SIMILARITY = 0.6;
/**
 * Product categories a scanned bottle can be: every one but `accessory` (tools, sets, D23). A
 * collection holds toppers, top/base coats and treatments as well as colors (bottle eval
 * 2026-11-10: a topper and a top coat could never match while only `color` was pooled).
 */
export const BOTTLE_POOL_PRODUCT_CATEGORIES = PRODUCT_CATEGORIES.filter((category) => category !== "accessory");
/** SQL filter on alias `s` for `BOTTLE_POOL_PRODUCT_CATEGORIES`. */
export const BOTTLE_POOL_CATEGORY_SQL = `s.product_category IN (${BOTTLE_POOL_PRODUCT_CATEGORIES.map((category) => `'${category}'`).join(", ")})`;

/** Most shade names of one brand handed to the model as a closed list. */
export const BRAND_SHADE_NAMES_CAP = 400;

export interface ResolvedBrand {
  brandId: number;
  name: string;
  score: number;
}

type QueryDb = Pick<typeof import("./db"), "query">;

/**
 * SQL filter on alias `b`: the brand has a live catalog shade, or a private one of the caller
 * (`userParam`). A brand row that only another user's private polish created is never resolved or
 * named: its name is that user's text, and it would change how this user's bottle is read. A brand
 * without any shade cannot be told from a leftover of a deleted private polish, so it is out too.
 */
export const visibleBrandSql = (userParam: string) => `EXISTS (
    SELECT 1 FROM shade vs
    WHERE vs.brand_id = b.brand_id
      AND vs.merged_into_shade_id IS NULL
      AND (vs.status = 'active' OR (vs.status = 'user_submitted' AND vs.created_by_user_id = ${userParam}))
  )`;

/**
 * Mode `"read"` (model or OCR brand text). $1 text, $2 user_id (`visibleBrandSql`). A brand's score is the better of its
 * canonical name's similarity and its best alias's; `%` prefilters candidates (the GIN-friendly
 * operator), then the minimum applies. Ties break on the lower brand id so the same text always
 * resolves to the same brand.
 */
export const RESOLVE_BRAND_SQL = `SELECT r."brandId", r.name, r.score
FROM (
  SELECT b.brand_id::text AS "brandId",
         b.name_canonical AS name,
         GREATEST(
           similarity(b.name_canonical, $1),
           COALESCE((SELECT MAX(similarity(ba.alias, $1)) FROM brand_alias ba WHERE ba.brand_id = b.brand_id), 0)
         ) AS score,
         b.brand_id
  FROM brand b
  WHERE (b.name_canonical % $1
     OR EXISTS (SELECT 1 FROM brand_alias ba WHERE ba.brand_id = b.brand_id AND ba.alias % $1))
    AND ${visibleBrandSql("$2")}
) r
WHERE r.score >= ${BRAND_MATCH_MIN_SIMILARITY}
ORDER BY r.score DESC, r.brand_id
LIMIT 1`;

/**
 * Mode `"hint"` (the brand the user typed for a batch). $1 text, $2 user_id (`visibleBrandSql`). Typed hints are short ("Loud"
 * for Loud Lacquer: trigram similarity 5/12 ≈ 0.42), so the score is word similarity (the hint
 * against the best-matching part of the name or an alias), or 1 when the name starts with the
 * hint (`starts_with`, so `%` or `_` in the text are no wildcards). `<%` prefilters. Ties break
 * on the shorter name, then the lower brand id, so the same text always resolves the same way.
 */
export const RESOLVE_BRAND_HINT_SQL = `SELECT r."brandId", r.name, r.score
FROM (
  SELECT b.brand_id::text AS "brandId",
         b.name_canonical AS name,
         GREATEST(
           word_similarity($1::text, b.name_canonical),
           COALESCE((SELECT MAX(word_similarity($1::text, ba.alias)) FROM brand_alias ba WHERE ba.brand_id = b.brand_id), 0),
           CASE WHEN starts_with(lower(b.name_canonical), lower($1::text)) THEN 1 ELSE 0 END
         ) AS score,
         b.brand_id
  FROM brand b
  WHERE ($1::text <% b.name_canonical
     OR EXISTS (SELECT 1 FROM brand_alias ba WHERE ba.brand_id = b.brand_id AND $1::text <% ba.alias)
     OR starts_with(lower(b.name_canonical), lower($1::text)))
    AND ${visibleBrandSql("$2")}
) r
WHERE r.score >= ${BRAND_MATCH_MIN_SIMILARITY}
ORDER BY r.score DESC, length(r.name) ASC, r.brand_id ASC
LIMIT 1`;

export type ResolveBrandMode = "hint" | "read";

/** Shortest read (letters and digits) the unique-prefix fallback considers. */
const BRAND_PREFIX_MIN_CHARS = 3;

/**
 * Read-mode fallback. $1 the read, lowercased, letters and digits only, $2 user_id (`visibleBrandSql`). Every brand name or
 * alias that, compared the same way, starts with it (`starts_with`, so no wildcards), with the
 * text that matched; the caller accepts only a single brand. No limit:
 * rows are names and aliases, so one could hide a second brand behind the first one's aliases.
 */
export const RESOLVE_BRAND_PREFIX_SQL = `SELECT b.brand_id::text AS "brandId", b.name_canonical AS name, m.matched
FROM brand b
CROSS JOIN LATERAL (
  SELECT b.name_canonical AS matched
  UNION ALL
  SELECT ba.alias FROM brand_alias ba WHERE ba.brand_id = b.brand_id
) m
WHERE starts_with(regexp_replace(lower(m.matched), '[^a-z0-9]', '', 'g'), $1::text)
  AND ${visibleBrandSql("$2")}
ORDER BY b.brand_id`;

function compactKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Words that only say what a brand sells: a label often prints the name without them ("CRACKED" for Cracked Polish). */
export const GENERIC_BRAND_WORDS: ReadonlySet<string> = new Set([
  "polish",
  "polishes",
  "lacquer",
  "lacquers",
  "varnish",
  "nail",
  "nails",
  "cosmetics",
  "beauty",
]);

/**
 * A brand name without its generic trailing words ("Dam Nail Polish" → "Dam"), or null when it
 * has none or nothing else ("KBShimmer", "Nail Polish").
 */
export function brandCoreName(name: string): string | null {
  const words = name.trim().split(/\s+/);
  let end = words.length;
  while (end > 0 && GENERIC_BRAND_WORDS.has(compactKey(words[end - 1]))) end -= 1;
  return end === 0 || end === words.length ? null : words.slice(0, end).join(" ");
}

/**
 * Brand text without the reader's bracketed notes: "kbs (logo)" → "kbs". A text that is only a
 * note ("(logo)") is returned as it is.
 */
export function stripReaderNotes(text: string): string {
  const stripped = text.replace(/\([^()]*\)|\[[^[\]]*\]/g, " ").replace(/\s+/g, " ").trim();
  return stripped.length > 0 ? stripped : text.trim();
}

/**
 * A short read off a bottle that trigram similarity cannot place: one token of at least 3
 * letters/digits that is not label text ("Polish" must not reach Polished for Days). It resolves
 * when it is the whole name (or an alias) of exactly one brand but for the generic trailing words
 * ("CRACKED" for Cracked Polish, `brandCoreName`) and no other brand's name opens with that word.
 * Otherwise it must start the name (or an alias) of exactly one
 * brand ("kbs" for KBShimmer) and not be a whole word of it ("Holo" is a word of Holo Taco, so it
 * could be a finish word, not an abbreviation). Scored at the minimum similarity.
 */
async function resolveBrandByUniquePrefix(text: string, userId: number, db: QueryDb): Promise<ResolvedBrand | null> {
  if (/\s/.test(text) || !/^[a-z0-9]+$/i.test(text)) return null;
  const key = compactKey(text);
  if (key.length < BRAND_PREFIX_MIN_CHARS) return null;
  if (GENERIC_BRAND_WORDS.has(key) || isLabelTextOnly(text)) return null;

  const result = await db.query<{ brandId: string; name: string; matched?: string | null }>(RESOLVE_BRAND_PREFIX_SQL, [key, userId]);
  const resolved = (row: { brandId: string; name: string }): ResolvedBrand | null => {
    const brandId = Number(row.brandId);
    return Number.isFinite(brandId) ? { brandId, name: row.name, score: BRAND_MATCH_MIN_SIMILARITY } : null;
  };

  const coreRow = result.rows.find((row) => {
    const core = row.matched ? brandCoreName(row.matched) : null;
    return core !== null && compactKey(core) === key;
  });
  // Another brand whose name opens with the same word makes it ambiguous.
  const sharedWord = result.rows.some(
    (row) => String(row.brandId) !== String(coreRow?.brandId) && compactKey((row.matched ?? row.name).trim().split(/\s+/)[0]) === key
  );
  if (coreRow && !sharedWord) return resolved(coreRow);

  const ids = new Set(result.rows.map((row) => String(row.brandId)));
  if (ids.size !== 1) return null;
  const isWholeWord = result.rows.some((row) =>
    (row.matched ?? row.name).toLowerCase().split(/[^a-z0-9]+/).includes(key)
  );
  if (isWholeWord) return null;
  return resolved(result.rows[0]);
}

/**
 * Best brand `userId` may see (`visibleBrandSql`) for free text, or null when nothing is similar enough. `mode: "hint"` for
 * text the user typed as a batch hint (word similarity / prefix), `"read"` (default) for brand
 * text read off a bottle (without the reader's bracketed notes; plain trigram similarity, then
 * the short-read fallbacks: the name without its generic words, a unique prefix).
 */
export async function resolveBrandFromText(
  text: string,
  userId: number,
  db: QueryDb = { query },
  opts: { mode?: ResolveBrandMode } = {}
): Promise<ResolvedBrand | null> {
  const hint = opts.mode === "hint";
  const trimmed = hint ? text.trim() : stripReaderNotes(text);
  if (!trimmed) return null;

  const sql = hint ? RESOLVE_BRAND_HINT_SQL : RESOLVE_BRAND_SQL;
  const result = await db.query<{ brandId: string; name: string; score: number | string }>(sql, [trimmed, userId]);
  const row = result.rows[0];
  if (row) {
    const score = Number(row.score);
    const brandId = Number(row.brandId);
    if (Number.isFinite(score) && score >= BRAND_MATCH_MIN_SIMILARITY && Number.isFinite(brandId)) {
      return { brandId, name: row.name, score };
    }
  }
  return hint ? null : resolveBrandByUniquePrefix(trimmed, userId, db);
}

/** Most catalog brand names handed to the model as a closed list on a brand read. */
export const CATALOG_BRAND_NAMES_CAP = 300;

/**
 * Brands with at least one live shared color shade, for the closed-list brand read. Only
 * `active` shades count, so a brand that exists only through some user's private submission is
 * never named to another user. Synthetic fixture brands (a name starting with two underscores,
 * like the e2e tests' `__TEST__`) are never listed: no real brand is spelled that way. One row
 * more than the cap is fetched so truncation is detectable.
 */
export const SELECT_CATALOG_BRAND_NAMES_SQL = `SELECT b.name_canonical AS name
FROM brand b
WHERE b.name_canonical NOT LIKE '\\_\\_%'
  AND EXISTS (
  SELECT 1 FROM shade s
  WHERE s.brand_id = b.brand_id
    AND s.status = 'active'
    AND s.product_category = 'color'
    AND s.merged_into_shade_id IS NULL
)
ORDER BY b.name_canonical
LIMIT ${CATALOG_BRAND_NAMES_CAP + 1}`;

/** Catalog brand names for the closed-list brand read, capped; `truncated` when more exist. */
export async function listCatalogBrandNames(db: QueryDb = { query }): Promise<{ names: string[]; truncated: boolean }> {
  const result = await db.query<{ name: string }>(SELECT_CATALOG_BRAND_NAMES_SQL);
  const truncated = result.rows.length > CATALOG_BRAND_NAMES_CAP;
  return { names: result.rows.slice(0, CATALOG_BRAND_NAMES_CAP).map((row) => row.name), truncated };
}

/**
 * $1 brand_id, $2 user_id. Shared shades are the live ones of a bottle category (every one but
 * `accessory`, the bottle resolver's pool); the caller's own private `user_submitted` shades are
 * included, nobody else's. One row more than the cap is fetched so truncation is detectable.
 */
export const SELECT_BRAND_SHADE_NAMES_SQL = `SELECT s.shade_name_canonical AS name
FROM shade s
WHERE s.brand_id = $1
  AND s.merged_into_shade_id IS NULL
  AND ${BOTTLE_POOL_CATEGORY_SQL}
  AND (s.status = 'active' OR (s.status = 'user_submitted' AND s.created_by_user_id = $2))
ORDER BY s.shade_name_canonical
LIMIT ${BRAND_SHADE_NAMES_CAP + 1}`;

/** Shade names of a brand for the closed-list prompt, capped; `truncated` when more exist. */
export async function listBrandShadeNames(
  brandId: number,
  userId: number,
  db: QueryDb = { query }
): Promise<{ names: string[]; truncated: boolean }> {
  const result = await db.query<{ name: string }>(SELECT_BRAND_SHADE_NAMES_SQL, [brandId, userId]);
  const truncated = result.rows.length > BRAND_SHADE_NAMES_CAP;
  return { names: result.rows.slice(0, BRAND_SHADE_NAMES_CAP).map((row) => row.name), truncated };
}

/** A resolved brand as a session brand; an unmatched one keeps the raw text. */
export function toBrandRef(resolved: ResolvedBrand | null, raw: string, source: CaptureBrandSource): CaptureBrandRef {
  if (!resolved) return { brandId: null, name: raw, source };
  return { brandId: String(resolved.brandId), name: resolved.name, source };
}

/** What the start response tells the client the typed brand hint was understood as. */
export function toBrandHintEcho(resolved: ResolvedBrand | null, raw: string): CaptureBrandHintEcho {
  return {
    raw,
    brandId: resolved ? String(resolved.brandId) : null,
    name: resolved ? resolved.name : raw,
  };
}
