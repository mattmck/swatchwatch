-- Catalog hygiene audit — sizes #347 (non-polish products) and #349 (toppers, top coats,
-- base coats, treatments) before any cleanup or schema change. Plan: docs/plan-catalog-hygiene.md.
--
-- Read-only in effect: one transaction that ends in ROLLBACK. Its only write is a session
-- temporary table (Postgres refuses CREATE TABLE AS in a READ ONLY transaction), after which the
-- transaction is switched to read-only, so every report query runs read-only.
-- Run it against the Azure dev database first, prod only after dev looks right (plan §4), and
-- paste the result sets into #347 / #349:
--
--   psql "$DATABASE_URL" -f docs/queries/catalog-hygiene-audit.sql
--
-- How shades are classified. classifyProductCategory in packages/functions/src/lib/product-category.ts
-- applies the same rules in the same order; change this query first, then mirror it there:
--   text       lower-cased shade name + color name + every linked source product's title and
--              product_type ("strong" text), plus its tags ("all" text): the raw listing title and
--              the normalized tags, the same text materialization classifies (#631).
--              Accessories are decided on strong text only: tags are noisy (Holo Taco tags a
--              magnetic polish "magnetic-wand" because a wand ships with it).
--   category   first match wins, in this order:
--                accessory  stamping plates, buffers, files, tools, brushes, charms, magnets, pushers,
--                           nippers, kits, gift boxes, merch, ... in the strong text ("stamping" before
--                           polish/lacquer/creme/sauce is a polish: Maniology "Stamping Nail Polish - Luna");
--                           ambiguous words (charm, plate, lamp, jewels, studs, foils, tape, wands, racks,
--                           displays, totes, samplers, rhinestones: "Good Luxe Charm", "Pickle Plate",
--                           "Lava Lamp") only when the product has a product type that names no polish
--                           ("Nail Color", "Nail Paint" and finish types such as "Cremes" name one); a product type that
--                           names nail art and no polish (stickers, tattoos, chrome powders); or an
--                           explicit accessory type tag (nail-tool, type:nail-tool, type:accessories:
--                           Mooncat's "Nail Elixir" is typed "Nail Polishes" but tagged type:nail-tool),
--                           unless the strong text names a top or base coat (LOUD tags its coats "tools"),
--                           or a whole merch/merchandise tag (Colores de Carol tote bags);
--                           listings that name no shade (#622, docs/queries/junk-catalog-names.sql):
--                           mystery bags/polishes/overpours, grab bags, donations ("Donation $1"),
--                           made-to-order titles that START with "Custom Polish"; "mystery" alone
--                           never counts ("Mystery Mire", "Mystery Crackle - Jan 2024" are shades), and
--                           a phrase must sit inside one field (name "Mystery" + type "Polish" is a shade);
--                           or a multi-polish set/bundle: set wording in the strong text (bundle, duo,
--                           trio, quad, gift/box/mani set, advent calendar, countdown box, full
--                           collection, "3-pack", color pass box, advent overpours, "buy 4 get 4", ...; read from set_haystack, which cuts each name and
--                           title at "... nail/holographic polish - ", where Dam names the release a single shade belongs
--                           to: "... Blue Shimmer Nail Polish - 10th Anniversary Trio", and drops stock notes:
--                           "(FINAL 3 BOTTLES)", "3 bottles left", "limit 2 bottles", #631), a shade name, color name, title or product type
--                           with no " - " part that ENDS in set(s)/collection, optionally + a year or a
--                           plural finish word ("Rain Collection 2026", "... Collection Cremes") (mid-title they name single
--                           shades, "Set On Fire"; Dam annotates singles "Ox - ... - Chinese Zodiac
--                           Collection"; "Jet Set"/"Sun Set" are polishes), or a whole set tag (bundle,
--                           bundles-sets, collection-set, gift-set)
--                topper     'topper' in finishes/detected_finishes, or the word topper(s) anywhere
--                           (beats coat wording)
--                base_coat  base coat, ridge filler, primer, bonder
--                top_coat   top coat, sealer, quick-dry top
--                treatment  treatment, strengthener, hardener, cuticle oil, growth; not "treatment +
--                           color" (Orly Breathable), nor by tag alone on a breathable polish
--                           (base_coat/top_coat/treatment: strong text first, in that order,
--                           then tags in that order, so a "Top Coat" title beats a
--                           "Top & Base Coat" tag)
--                color      everything else
--   The regexes match whole words (\m ... \M), case-insensitively. Section 6 lists sample rows
--   per category so false positives are easy to spot before trusting the counts.
--
-- Dupe impact (section 4) mirrors the dupe finder: OKLAB distance between display hexes
-- (vendor > detected > name, as resolveDisplayHex), HIGH <= 0.05, MEDIUM <= 0.10
-- (packages/shared/src/color/thresholds.ts). It counts pairs inside each user's owned
-- collection, which is what "you own N near-dupes" is built from.

BEGIN;

CREATE TEMP TABLE audit_shade ON COMMIT DROP AS
WITH source_text AS (
  SELECT
    ssp.shade_id,
    string_agg(DISTINCT ds.name, ', ') AS sources,
    string_agg(
      -- Title and tags as materialization classifies them: the raw listing title (normalized `rawTitle` for
      -- Big Cartel and WooCommerce, whose payloads have `name`), else the normalized name (MakeupAPI), and
      -- the normalized tags first (WooCommerce's raw tags are objects).
      concat_ws(' ', COALESCE(e.raw_json ->> 'title', e.normalized_json ->> 'rawTitle', e.normalized_json ->> 'name'), e.raw_json ->> 'product_type', e.normalized_json ->> 'productType', e.normalized_json ->> 'category'),
      ' '
    ) AS strong_text,
    -- The strong text for the set check, each title cut at "... nail/holographic polish - " (Dam's release notes).
    string_agg(
      concat_ws(' ', regexp_replace(lower(COALESCE(e.raw_json ->> 'title', e.normalized_json ->> 'rawTitle', e.normalized_json ->> 'name')), '(\m(nail|holographic) polish\M[^-–]*) [-–] .*$', '\1'), lower(e.raw_json ->> 'product_type'), lower(e.normalized_json ->> 'productType'), lower(e.normalized_json ->> 'category')),
      ' '
    ) AS set_text,
    -- Product types alone, for the polish-type check on ambiguous accessory words.
    string_agg(
      concat_ws(' ', e.raw_json ->> 'product_type', e.normalized_json ->> 'productType', e.normalized_json ->> 'category'),
      ' '
    ) AS type_text,
    string_agg(
      CASE WHEN jsonb_typeof(COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) = 'array'
           THEN (SELECT string_agg(t, ' ') FROM jsonb_array_elements_text(COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) AS t)
           ELSE (COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) #>> '{}' END,
      ' '
    ) AS tag_text,
    -- An explicit accessory type tag (nail-tool, type:nail-tool, type:accessories, ...): a whole
    -- tag that declares the product type, unlike free-form tags such as magnetic-wand.
    bool_or(EXISTS (
      SELECT 1
      FROM (
        SELECT t FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) = 'array' THEN COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags') ELSE '[]'::jsonb END) AS t
        UNION ALL
        SELECT t FROM regexp_split_to_table(CASE WHEN jsonb_typeof(COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) = 'string' THEN (COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) #>> '{}' ELSE '' END, ',') AS t
      ) tag
      WHERE lower(trim(tag.t)) ~ '^((type:)?(nail[-_ ]?)?(tools?|accessor(y|ies))|merch(andise)?)$'
    )) AS has_accessory_type_tag,
    -- A whole set/bundle tag (bundle, bundles-sets, collection-set, gift-set, ...).
    bool_or(EXISTS (
      SELECT 1
      FROM (
        SELECT t FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) = 'array' THEN COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags') ELSE '[]'::jsonb END) AS t
        UNION ALL
        SELECT t FROM regexp_split_to_table(CASE WHEN jsonb_typeof(COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) = 'string' THEN (COALESCE(e.normalized_json -> 'tags', e.raw_json -> 'tags')) #>> '{}' ELSE '' END, ',') AS t
      ) tag
      WHERE lower(trim(tag.t)) ~ '^(bundles?|sets?|(gift|collection|bundles?)[-_ &]*sets?)$'
    )) AS has_set_tag,
    -- A title or product type that ends in set(s)/collection, checked per product because the
    -- aggregated text has no per-title end. Same regex as the shade-name check in `base`.
    bool_or(
      lower(COALESCE(e.raw_json ->> 'title', e.normalized_json ->> 'rawTitle', e.normalized_json ->> 'name', '')) ~ '^(?!.* [-–|] ).*(?<!jet )(?<!sun )\m(sets?|collection)(\s+((19|20)\d{2}|cremes|crèmes|shimmers|glitters|jellies|holos|toppers|polishes|lacquers))?\s*(\[[^]]*\]|\([^)]*\))?\s*$'
      OR lower(concat_ws(' ', e.raw_json ->> 'product_type', e.normalized_json ->> 'productType', e.normalized_json ->> 'category')) ~ '^(?!.* [-–|] ).*(?<!jet )(?<!sun )\m(sets?|collection)(\s+((19|20)\d{2}|cremes|crèmes|shimmers|glitters|jellies|holos|toppers|polishes|lacquers))?\s*(\[[^]]*\]|\([^)]*\))?\s*$'
    ) AS has_set_suffix,
    -- Title and product type kept apart by ' ## ', for phrases that must sit inside one field.
    string_agg(
      concat_ws(' ## ', COALESCE(e.raw_json ->> 'title', e.normalized_json ->> 'rawTitle', e.normalized_json ->> 'name'),
        concat_ws(' ', e.raw_json ->> 'product_type', e.normalized_json ->> 'productType', e.normalized_json ->> 'category')),
      ' ## '
    ) AS field_text,
    string_agg(DISTINCT e.raw_json ->> 'product_type', ', ') AS product_types,
    min(e.raw_json ->> 'title') AS sample_title
  FROM shade_source_product ssp
  JOIN external_product e ON e.external_product_id = ssp.external_product_id
  JOIN data_source ds ON ds.data_source_id = e.data_source_id
  GROUP BY ssp.shade_id
),
base AS (
  SELECT
    s.shade_id,
    b.name_canonical AS brand,
    s.shade_name_canonical AS shade_name,
    s.status,
    s.finishes,
    s.detected_finishes,
    s.vendor_hex,
    s.detected_hex,
    s.detected_hex_method,
    s.color_family,
    -- Same fallback as resolveDisplayHex, which skips empty strings.
    COALESCE(NULLIF(s.vendor_hex, ''), NULLIF(s.detected_hex, ''), NULLIF(s.name_hex, '')) AS display_hex,
    COALESCE(st.sources, '(no source product)') AS sources,
    st.sample_title,
    st.product_types,
    COALESCE(st.has_accessory_type_tag, false) AS has_accessory_type_tag,
    lower(concat_ws(' ## ', s.shade_name_canonical, s.color_name, st.field_text)) AS field_haystack,
    (COALESCE(st.has_set_tag, false)
      OR COALESCE(st.has_set_suffix, false)
      OR lower(COALESCE(s.shade_name_canonical, '')) ~ '^(?!.* [-–|] ).*(?<!jet )(?<!sun )\m(sets?|collection)(\s+((19|20)\d{2}|cremes|crèmes|shimmers|glitters|jellies|holos|toppers|polishes|lacquers))?\s*(\[[^]]*\]|\([^)]*\))?\s*$'
      OR lower(COALESCE(s.color_name, '')) ~ '^(?!.* [-–|] ).*(?<!jet )(?<!sun )\m(sets?|collection)(\s+((19|20)\d{2}|cremes|crèmes|shimmers|glitters|jellies|holos|toppers|polishes|lacquers))?\s*(\[[^]]*\]|\([^)]*\))?\s*$'
    ) AS has_set_marker,
    -- Ambiguous accessory words (jewels, studs, foils, ...) only count for a product that has a
    -- product type and none of its types names a polish ("Crown Jewels", type Nail Polish, is a polish).
    -- Stores also type polishes "Nail Color", "Nail Paint", "Gel Color" or by finish ("Cremes", "Crellies").
    (COALESCE(btrim(st.type_text), '') <> ''
      AND NOT (lower(regexp_replace(st.type_text, '[_-]+', ' ', 'g')) ~ '\m(nail ?)?(polish(es)?|lacquers?|varnish(es)?|enamels?)\M')
      -- A finish counts only when it is the whole type: "Nail Art - Holographic" and "Holographic Rhinestones" are no polish.
      AND (lower(regexp_replace(st.type_text, '[_-]+', ' ', 'g')) ~ '\mnail art\M'
        OR lower(regexp_replace(st.type_text, '[_-]+', ' ', 'g')) !~ '\m(nail|gel) (colou?rs?|paints?)\M|^\s*((cr[eè]mes?|crell(y|ies)|jell(y|ies)|shimmers?|flakies?|holos?|holographics?|multichromes?|thermals?)\M[\s,|/&]*)+$')
    ) AS typed_non_polish,
    lower(regexp_replace(COALESCE(st.type_text, ''), '[_-]+', ' ', 'g')) AS type_haystack,
    -- strong: name, title and product type. all: strong plus tags (hyphens/underscores as spaces).
    lower(concat_ws(' ', s.shade_name_canonical, s.color_name, st.strong_text)) AS strong_haystack,
    -- Stock notes ("FINAL 3 BOTTLES", "3 bottles left", "limit 2 bottles") say how many are left, not what is sold.
    regexp_replace(concat_ws(' ',
      regexp_replace(lower(s.shade_name_canonical), '(\m(nail|holographic) polish\M[^-–]*) [-–] .*$', '\1'),
      regexp_replace(lower(s.color_name), '(\m(nail|holographic) polish\M[^-–]*) [-–] .*$', '\1'),
      st.set_text),
      '\m((final|last|only|limit(ed to| to| of)?)\s+\d+\s+(bottles?|pcs?|pieces?)|(?<!\mset of )\d+\s+(bottles?|pcs?|pieces?)\s+(left|remaining|available|in stock|per (customer|person|order)))\M', ' ', 'g') AS set_haystack,
    lower(regexp_replace(concat_ws(' ', s.shade_name_canonical, s.color_name, st.strong_text, st.tag_text), '[_-]+', ' ', 'g')) AS haystack
  FROM shade s
  JOIN brand b ON b.brand_id = s.brand_id
  LEFT JOIN source_text st ON st.shade_id = s.shade_id
  WHERE s.merged_into_shade_id IS NULL
)
SELECT
  base.*,
  CASE
    WHEN strong_haystack ~ '\m(stamp(er|ers)?|stamping(?![ -](nail )?(polish(es)?|lacquers?|cr[eè]mes?|sauces?)\M)|plates|(image|nail) plate|buffers?|files?|brush(es)?|tools?|charms|nail (art )?charm|decals?|stickers?|kits?|stencils?|lamps|(uv|led|gel|nail|curing|maxi) lamp|magnets?|pushers?|clippers?|nippers?|removers?|wipes?|dehydrators?|gift ?cards?|gift[ -]?box(es)?|accessor(y|ies)|merch(andise)?|nail tattoos?|keychains?|t-?shirts?|hoodies?|lip (gloss|balms?|scrubs?))\M'
      OR (typed_non_polish AND strong_haystack ~ '\m(charm|plate|lamp|jewels?|jewelry|studs?|rhinestones?|foils?|tapes?|wands?|racks?|displays?|totes?|samplers?)\M')
      OR (typed_non_polish AND type_haystack ~ '\mnail art\M')
      -- LOUD tags its top and base coats "tools": a coat named in the text beats the tag.
      OR (has_accessory_type_tag AND regexp_replace(strong_haystack, '[_-]+', ' ', 'g') !~ '\m(base|top) ?coats?\M')
      -- Listings that name no shade, and products that are not polish (#622), inside one field: a
      -- shade named "Mystery" of type "Polish" is a polish.
      OR field_haystack ~ '(^|## )\s*custom polish\M|\m(mystery (bags?|box(es)?|packs?|polish(es)?|overpours?|colou?rs|ppu|3d nail art)|(grab|surprise|blind) bags?|donation \$\d+|cuticle scissors|manicure candles?|nail tips|serum shadow|face primer)\M'
      -- Sets and bundles: not a single polish.
      OR set_haystack ~ '\m(bundles?(?! of\M)|duos?(?![ -]?chrome)|trios?|quads?|(gift|box|mani(cure)?)[ -]?sets?|advent calendars?|countdown box(es)?|full collection|color pass box(es)?|advent overpours?|buy \d+ get \d+|set of \d+|([2-9]|[1-9]\d+)[ -]?(pcs?|pieces?|packs?|bottles))\M'
      OR has_set_marker
      THEN 'accessory'
    -- Topper beats coat wording: Holo Taco files its flakie toppers under product type "Top Coat"
    -- with a "toppers" tag.
    WHEN 'topper' = ANY (finishes) OR 'topper' = ANY (COALESCE(detected_finishes, ARRAY[]::text[]))
      OR haystack ~ '\mtoppers?\M'
      THEN 'topper'
    -- Coat/treatment wording in the strong text beats the tags: Cirque tags every coat
    -- "Top & Base Coat", so "Looking Glass Top Coat" must not read as a base coat.
    WHEN regexp_replace(strong_haystack, '[_-]+', ' ', 'g') ~ '\m(base ?coats?|basecoats?|ridge filler|primer|bonder|bond)\M' THEN 'base_coat'
    WHEN regexp_replace(strong_haystack, '[_-]+', ' ', 'g') ~ '\m(top ?coats?|topcoats?|sealer|sealant|quick ?dry top)\M' THEN 'top_coat'
    WHEN regexp_replace(strong_haystack, '[_-]+', ' ', 'g') ~ '\m(treatments?(?! ?(\+|&|and|plus) ?colou?rs?\M)|strengthener|hardener|cuticle oil|cuticle|growth serum|nail recovery)\M' THEN 'treatment'
    WHEN haystack ~ '\m(base ?coats?|basecoats?|ridge filler|primer|bonder|bond)\M' THEN 'base_coat'
    WHEN haystack ~ '\m(top ?coats?|topcoats?|sealer|sealant|quick ?dry top)\M' THEN 'top_coat'
    -- Retailers tag colored breathable polish "Nail Strengthener" (Orly Breathable, Morgan Taylor
    -- Naturals): with a polish type, only the strong text can make one a treatment.
    WHEN haystack ~ '\m(treatments?(?! ?(\+|&|and|plus) ?colou?rs?\M)|strengthener|hardener|cuticle oil|cuticle|growth serum|nail recovery)\M'
      AND NOT (haystack ~ '\mbreathable\M' AND type_haystack ~ '\m(nail ?)?(polish(es)?|lacquers?|varnish(es)?|enamels?)\M')
      THEN 'treatment'
    ELSE 'color'
  END AS category
FROM base;

CREATE INDEX ON audit_shade (shade_id);

-- From here on nothing can write, temp table included.
SET LOCAL transaction_read_only = on;

-- 1. Size of the problem by category.
--    in_inventory = shades someone holds (any status); those must never be hidden silently.
\echo '== 1. Shades by category'
--    Inventory is collapsed to one row per shade first, so a shade held by many users still
--    counts once in shades / active / with_detected_hex.
WITH holders AS (
  SELECT shade_id, array_agg(DISTINCT user_id) AS user_ids
  FROM user_inventory_item
  WHERE shade_id IS NOT NULL
  GROUP BY shade_id
)
SELECT
  a.category,
  count(*)                                                    AS shades,
  count(*) FILTER (WHERE a.status = 'active')                 AS active,
  count(*) FILTER (WHERE a.detected_hex IS NOT NULL)          AS with_detected_hex,
  count(h.shade_id)                                           AS in_inventory,
  (SELECT count(DISTINCT u)
     FROM audit_shade a2
     JOIN holders h2 ON h2.shade_id = a2.shade_id
     CROSS JOIN LATERAL unnest(h2.user_ids) AS u
    WHERE a2.category = a.category)                           AS users_holding
FROM audit_shade a
LEFT JOIN holders h ON h.shade_id = a.shade_id
GROUP BY a.category
ORDER BY shades DESC;

-- 2. Where the non-color shades come from (which connectors need the stricter filter).
\echo '== 2. Non-color shades by source'
SELECT a.sources, a.category, count(*) AS shades
FROM audit_shade a
WHERE a.category <> 'color'
GROUP BY a.sources, a.category
ORDER BY shades DESC
LIMIT 40;

-- 3. Toppers by color family. Toppers bunched into white/grey/nude are the ones most likely
--    to show up as false dupes of light polishes.
\echo '== 3. Toppers by color family and hex source'
SELECT
  COALESCE(a.color_family, '(none)')                          AS color_family,
  count(*)                                                    AS toppers,
  count(*) FILTER (WHERE a.vendor_hex IS NOT NULL)            AS vendor_hex,
  count(*) FILTER (WHERE a.vendor_hex IS NULL AND a.detected_hex IS NOT NULL) AS detected_only,
  count(*) FILTER (WHERE a.display_hex IS NULL)               AS no_hex
FROM audit_shade a
WHERE a.category = 'topper'
GROUP BY 1
ORDER BY toppers DESC;

-- 4. Dupe exposure: near-dupe pairs inside each user's owned collection where at least one
--    side is not a color polish (topper vs color, topper vs topper, coat vs color, ...), each
--    pair counted once, split by grade and by the color side's family.
--    This measures the data, not the dupe finder's output. Adding categories doesn't change
--    hex distances, but clearing a topper's detected_hex (plan D-D) moves or removes that
--    topper's pairs, so save this section before a backfill and compare after (plan §4 Phase 6).
--    It sizes how many warnings toppers and coats can cause today; Phase 6 verifies the dupe
--    finder separately.
\echo '== 4. Owned near-dupe pairs involving non-color shades'
WITH owned AS (
  SELECT i.user_id, a.shade_id, a.category, a.display_hex, a.color_family
  FROM user_inventory_item i
  JOIN audit_shade a ON a.shade_id = i.shade_id
  WHERE i.status IN ('owned', 'destash') AND a.display_hex IS NOT NULL
),
pairs AS (
  SELECT
    x.user_id,
    least(x.category, y.category)    AS category_a,
    greatest(x.category, y.category) AS category_b,
    CASE WHEN x.category = 'color' THEN x.color_family
         WHEN y.category = 'color' THEN y.color_family END AS color_side_family,
    hex_oklab_distance(x.display_hex, y.display_hex) AS distance
  FROM owned x
  JOIN owned y ON y.user_id = x.user_id AND x.shade_id < y.shade_id
  WHERE x.category <> 'color' OR y.category <> 'color'
)
SELECT
  category_a,
  category_b,
  COALESCE(color_side_family, '-')         AS color_side_family,
  count(*) FILTER (WHERE distance <= 0.05) AS high_pairs,
  count(*) FILTER (WHERE distance > 0.05 AND distance <= 0.10) AS medium_pairs,
  count(DISTINCT user_id) FILTER (WHERE distance <= 0.10) AS users_affected
FROM pairs
GROUP BY 1, 2, 3
HAVING count(*) FILTER (WHERE distance <= 0.10) > 0
ORDER BY count(*) FILTER (WHERE distance <= 0.10) DESC
LIMIT 30;

-- 4b. Every owned near-dupe pair with a non-color side, one row per pair, unaggregated and
--     untruncated, for the Phase 6 before/after comparison (plan §4). Save it to a file before
--     the backfill and diff it after. It holds internal user ids, so keep it out of issues and
--     PR comments; post section 4's totals there instead.
\echo '== 4b. All owned near-dupe pairs with a non-color side (for Phase 6; do not post)'
WITH owned AS (
  SELECT i.user_id, a.shade_id, a.category, a.display_hex
  FROM user_inventory_item i
  JOIN audit_shade a ON a.shade_id = i.shade_id
  WHERE i.status IN ('owned', 'destash') AND a.display_hex IS NOT NULL
)
SELECT
  x.user_id,
  x.shade_id AS shade_a, x.category AS category_a, x.display_hex AS hex_a,
  y.shade_id AS shade_b, y.category AS category_b, y.display_hex AS hex_b,
  round(hex_oklab_distance(x.display_hex, y.display_hex)::numeric, 4) AS distance,
  CASE WHEN hex_oklab_distance(x.display_hex, y.display_hex) <= 0.05 THEN 'HIGH' ELSE 'MEDIUM' END AS grade
FROM owned x
JOIN owned y ON y.user_id = x.user_id AND x.shade_id < y.shade_id
WHERE (x.category <> 'color' OR y.category <> 'color')
  AND hex_oklab_distance(x.display_hex, y.display_hex) <= 0.10
ORDER BY x.user_id, x.shade_id, y.shade_id;

-- 5. Toppers whose detected hex may be the base color underneath: the detected hex is far
--    from the vendor hex, or there is no vendor hex and the detected hex is saturated (a
--    clear-based topper should read near white/grey, not as a strong color).
\echo '== 5. Toppers with a suspicious detected hex (sample)'
SELECT
  a.shade_id, a.brand, a.shade_name, a.vendor_hex, a.detected_hex,
  round(hex_oklab_distance(a.vendor_hex, a.detected_hex)::numeric, 3) AS vendor_vs_detected,
  a.detected_hex_method, a.color_family
FROM audit_shade a
WHERE a.category = 'topper'
  AND a.detected_hex IS NOT NULL
  AND (
    hex_oklab_distance(a.vendor_hex, a.detected_hex) > 0.10
    -- Family of the detected hex itself (color_family can come from finish metadata);
    -- an unparseable hex is suspicious too.
    OR (a.vendor_hex IS NULL
        AND COALESCE(shade_color_family_from_hex(a.detected_hex), '') NOT IN ('white', 'grey', 'nude'))
  )
ORDER BY vendor_vs_detected DESC NULLS LAST
LIMIT 40;

-- 6. Samples per non-color category, to check the regexes for false positives before trusting
--    sections 1-5. Ten rows each, newest first by id.
\echo '== 6. Sample rows per category'
SELECT category, shade_id, brand, shade_name, left(COALESCE(sample_title, ''), 50) AS source_title, product_types, sources, status
FROM (
  SELECT a.*, row_number() OVER (PARTITION BY a.category ORDER BY a.shade_id DESC) AS rn
  FROM audit_shade a
  WHERE a.category <> 'color'
) ranked
WHERE rn <= 10
ORDER BY category, shade_id DESC;

ROLLBACK;
