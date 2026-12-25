-- Junk catalog names (#622, launch task D8): active shades whose listing is not one nail polish.
--
-- Read-only (one SELECT). Run it on dev or prod after an ingestion run:
--
--   psql "$DATABASE_URL" -f docs/queries/junk-catalog-names.sql
--
-- One row per active, unmerged shade, with the source, listing title and product type that made it:
--   verdict  junk    the listing names no shade: classifyProductCategory
--                    (packages/functions/src/lib/product-category.ts) calls it an accessory.
--                    When every listing is from a Shopify or Big Cartel brand store, clean up with the
--                    "Products a brand store no longer accepts" job (npm run
--                    backfill:brand-store-rejected), which keeps held shades. Any other row
--                    (WooCommerce, sitemap, feed, HoloTaco protocol, retailer, no listing) stays active after
--                    that job: set it by hand with PUT /api/shades-admin/{id}/product-category
--                    (docs/agents/ingestion-sources.md, "Listings that name no shade").
--            review  the name looks odd, but the listing may be a real polish: read the title, type
--                    and description before doing anything. Known real ones: "(248)434-5508" (Loud
--                    Lacquer's dial-up shades), "1952", "7:20", "Mystery Mire".
--   kind     what matched; retailer_code is a real polish named by its order code ("#NLFB002"):
--                    fix the name with npm run backfill:retailer-code-names, never hide it.
--   holders  users with the shade in their inventory in any status (wishlist included).
--
-- The junk patterns mirror a subset of docs/queries/catalog-hygiene-audit.sql; change that file (and
-- the classifier) first. It does not list every accessory (plates, sets, files): the audit does.

WITH listing AS (
  SELECT
    ssp.shade_id,
    string_agg(DISTINCT ds.name, ', ') AS sources,
    string_agg(DISTINCT COALESCE(e.raw_json ->> 'title', e.raw_json ->> 'name', e.normalized_json ->> 'name'), ' ## ') AS titles,
    string_agg(DISTINCT COALESCE(NULLIF(e.raw_json ->> 'product_type', ''), e.normalized_json ->> 'productType', e.normalized_json ->> 'category'), ' ## ') AS product_types,
    bool_or(lower(COALESCE(e.raw_json ->> 'title', e.normalized_json ->> 'name', '')) ~ '^\s*custom polish\M') AS custom_order,
    bool_or(EXISTS (
      SELECT 1
      FROM (
        SELECT t FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(COALESCE(e.raw_json -> 'tags', e.normalized_json -> 'tags')) = 'array' THEN COALESCE(e.raw_json -> 'tags', e.normalized_json -> 'tags') ELSE '[]'::jsonb END) AS t
        UNION ALL
        SELECT t FROM regexp_split_to_table(CASE WHEN jsonb_typeof(COALESCE(e.raw_json -> 'tags', e.normalized_json -> 'tags')) = 'string' THEN (COALESCE(e.raw_json -> 'tags', e.normalized_json -> 'tags')) #>> '{}' ELSE '' END, ',') AS t
      ) tag
      WHERE lower(trim(tag.t)) ~ '^merch(andise)?$'
    )) AS merch_tag
  FROM shade_source_product ssp
  JOIN external_product e ON e.external_product_id = ssp.external_product_id
  JOIN data_source ds ON ds.data_source_id = e.data_source_id
  GROUP BY ssp.shade_id
),
candidate AS (
  SELECT
    s.shade_id,
    b.name_canonical AS brand,
    s.shade_name_canonical AS shade_name,
    s.product_category,
    COALESCE(l.sources, '(no source product)') AS sources,
    l.titles,
    l.product_types,
    (SELECT count(DISTINCT ui.user_id) FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id) AS holders,
    COALESCE(l.custom_order, false) OR lower(s.shade_name_canonical) ~ '^\s*custom polish\M' AS custom_order,
    COALESCE(l.merch_tag, false) AS merch_tag,
    -- ' ## ' between fields, so a phrase never matches across two (name "Mystery" + type "Polish").
    lower(concat_ws(' ## ', s.shade_name_canonical, l.titles, l.product_types)) AS txt
  FROM shade s
  JOIN brand b ON b.brand_id = s.brand_id
  LEFT JOIN listing l ON l.shade_id = s.shade_id
  WHERE s.status = 'active' AND s.merged_into_shade_id IS NULL
),
labelled AS (
  SELECT c.*, CASE
    WHEN txt ~ '\m(mystery (bags?|box(es)?|packs?|polish(es)?|overpours?|colou?rs|ppu|3d nail art)|(grab|surprise|blind) bags?)\M' THEN 'mystery'
    WHEN txt ~ '\mstickers?\M' OR merch_tag THEN 'sticker_or_merch'
    WHEN custom_order THEN 'custom_order'
    WHEN txt ~ '\mdonation \$\d+\M' THEN 'donation'
    WHEN txt ~ '\m(color pass box(es)?|advent overpours?|buy \d+ get \d+)\M' THEN 'multi_polish'
    WHEN txt ~ '\m(lip (gloss|balms?|scrubs?)|cuticle scissors|manicure candles?|nail tips|serum shadow|face primer)\M' THEN 'other_product'
    WHEN shade_name ~* '^#[a-z]*\d+[a-z]*\d*$' THEN 'retailer_code'
    WHEN shade_name ~ '^[^[:alpha:]]*\d[^[:alpha:]]*$' OR shade_name ~ '\d{3}[-) .]+\d{3}[- .]?\d{4}' THEN 'number'
    WHEN txt ~ '\m(myster(y|ies)|overpours?|donation|charity polish|prototype \d+|info listing)\M' THEN 'wording'
  END AS kind
  FROM candidate c
)
SELECT
  CASE WHEN kind IN ('retailer_code', 'number', 'wording') THEN 'review' ELSE 'junk' END AS verdict,
  kind, shade_id, brand, shade_name, titles, product_types, sources, product_category, holders
FROM labelled
WHERE kind IS NOT NULL
ORDER BY 1, 2, brand, shade_id;
