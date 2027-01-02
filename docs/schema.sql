-- nail_polish_schema_v1_1.sql
-- Version: 1.1 (adds provenance + external source ingestion tables)
-- Full starter schema for Nail Polish Knowledge Graph
-- Requires: pg_trgm, pgvector

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

-- ── Color helpers (migration 20261017024958000_shade-detected-hex-provenance) ───────────────────────────────────────────
-- OKLAB math mirroring packages/shared/src/color/oklab.ts so shade.hex_agreement
-- (a generated column) agrees with colorDistance() in the web app and API.
-- A function that calls another names its schema: pg_restore runs with an empty search_path, and a bare
-- name makes every shade row fail to load (migration restorable-color-functions).

-- sRGB #RRGGBB → OKLAB {L, a, b}. NULL for anything that is not a 6-digit hex.
CREATE OR REPLACE FUNCTION hex_to_oklab(hex text)
RETURNS double precision[]
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  clean text;
  r double precision; g double precision; b double precision;
  l_ double precision; m_ double precision; s_ double precision;
BEGIN
  IF hex IS NULL THEN RETURN NULL; END IF;
  clean := upper(regexp_replace(btrim(hex), '^#', ''));
  IF clean !~ '^[0-9A-F]{6}$' THEN RETURN NULL; END IF;
  r := ('x' || substr(clean, 1, 2))::bit(8)::int / 255.0;
  g := ('x' || substr(clean, 3, 2))::bit(8)::int / 255.0;
  b := ('x' || substr(clean, 5, 2))::bit(8)::int / 255.0;
  r := CASE WHEN r <= 0.04045 THEN r / 12.92 ELSE power((r + 0.055) / 1.055, 2.4) END;
  g := CASE WHEN g <= 0.04045 THEN g / 12.92 ELSE power((g + 0.055) / 1.055, 2.4) END;
  b := CASE WHEN b <= 0.04045 THEN b / 12.92 ELSE power((b + 0.055) / 1.055, 2.4) END;
  l_ := cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  m_ := cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  s_ := cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  RETURN ARRAY[
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  ];
END;
$$;

-- Euclidean OKLAB distance between two hex colors, rounded to 4 decimals (NULL if either is invalid).
CREATE OR REPLACE FUNCTION hex_oklab_distance(hex_a text, hex_b text)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  a double precision[]; b double precision[];
BEGIN
  a := public.hex_to_oklab(hex_a);
  b := public.hex_to_oklab(hex_b);
  IF a IS NULL OR b IS NULL THEN RETURN NULL; END IF;
  RETURN round(sqrt(power(a[1] - b[1], 2) + power(a[2] - b[2], 2) + power(a[3] - b[3], 2))::numeric, 4);
END;
$$;

-- ── Color family (migrations 20261017061637910_add-shade-color-family and
--    20261017061700000_shade-color-family-trim, #103) ──────────────────────────────────
-- Mirrors classifyColorFamily() in packages/shared/src/color/color-family.ts (thresholds are
-- COLOR_FAMILY_THRESHOLDS in snake_case; packages/functions/tests/color-family.unit.test.cjs
-- keeps them in sync). Feeds the generated shade.color_family column.

-- JavaScript String.prototype.trim(): strips the ECMAScript whitespace and line terminators
-- (TAB, LF, VT, FF, CR, the Zs space separators, U+2028/U+2029 and the BOM U+FEFF) from both
-- ends, so the bins see the same string as classifyHexColorFamily() / hasMultichromeFinish()
-- in TS. btrim() strips only spaces, and [[:space:]] is locale-dependent (under C.UTF-8 it
-- misses U+00A0, U+2007, U+202F and U+FEFF); color-family.unit.test.cjs checks this class
-- against JS trim() on every BMP code point.
CREATE OR REPLACE FUNCTION shade_color_family_trim(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT regexp_replace(
    value,
    '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
    '',
    'g'
  )
$$;

-- OKLCH bins for one hex. NULL when the hex is not a valid #RRGGBB.
CREATE OR REPLACE FUNCTION shade_color_family_from_hex(hex text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
AS $$
DECLARE
  neutral_max_chroma         CONSTANT double precision := 0.03;
  black_max_lightness        CONSTANT double precision := 0.3;
  dark_black_max_lightness   CONSTANT double precision := 0.2;
  dark_black_max_chroma      CONSTANT double precision := 0.06;
  white_min_lightness        CONSTANT double precision := 0.92;
  pale_white_min_lightness   CONSTANT double precision := 0.96;
  pale_white_max_chroma      CONSTANT double precision := 0.06;
  nude_min_hue               CONSTANT double precision := 20;
  nude_max_hue               CONSTANT double precision := 100;
  nude_min_lightness         CONSTANT double precision := 0.7;
  nude_max_chroma            CONSTANT double precision := 0.1;
  brown_min_hue              CONSTANT double precision := 30;
  brown_max_hue              CONSTANT double precision := 100;
  brown_max_lightness        CONSTANT double precision := 0.7;
  brown_max_chroma           CONSTANT double precision := 0.13;
  brown_dark_min_hue         CONSTANT double precision := 36;
  brown_dark_max_lightness   CONSTANT double precision := 0.45;
  pink_min_hue               CONSTANT double precision := 340;
  dark_pink_max_lightness    CONSTANT double precision := 0.5;
  berry_split_hue            CONSTANT double precision := 350;
  red_min_hue                CONSTANT double precision := 20;
  coral_min_lightness        CONSTANT double precision := 0.68;
  red_orange_split_hue       CONSTANT double precision := 36;
  orange_min_hue             CONSTANT double precision := 45;
  yellow_min_hue             CONSTANT double precision := 80;
  olive_max_lightness        CONSTANT double precision := 0.62;
  olive_split_hue            CONSTANT double precision := 100;
  green_min_hue              CONSTANT double precision := 115;
  teal_min_hue               CONSTANT double precision := 170;
  blue_min_hue               CONSTANT double precision := 205;
  purple_min_hue             CONSTANT double precision := 290;
  magenta_min_hue            CONSTANT double precision := 320;
  magenta_pink_min_lightness CONSTANT double precision := 0.6;
  magenta_pink_min_chroma    CONSTANT double precision := 0.1;
  lab double precision[];
  l double precision;
  c double precision;
  h double precision;
BEGIN
  lab := public.hex_to_oklab(public.shade_color_family_trim(hex));
  IF lab IS NULL THEN
    RETURN NULL;
  END IF;

  l := lab[1];
  c := sqrt(lab[2] * lab[2] + lab[3] * lab[3]);
  h := atan2(lab[3], lab[2]) * 180.0 / pi();
  IF h < 0 THEN
    h := h + 360;
  END IF;

  -- Achromatic / near-achromatic.
  IF c < neutral_max_chroma THEN
    IF l < black_max_lightness THEN RETURN 'black'; END IF;
    IF l >= white_min_lightness THEN RETURN 'white'; END IF;
    RETURN 'grey';
  END IF;
  IF l < dark_black_max_lightness AND c < dark_black_max_chroma THEN RETURN 'black'; END IF;
  IF l >= pale_white_min_lightness AND c < pale_white_max_chroma THEN RETURN 'white'; END IF;

  -- Low-chroma warm colors: nude (light) and brown (dark).
  IF h >= nude_min_hue AND h < nude_max_hue AND l >= nude_min_lightness AND c <= nude_max_chroma THEN
    RETURN 'nude';
  END IF;
  IF h >= brown_min_hue AND h < brown_max_hue AND l < brown_max_lightness
     AND (c <= brown_max_chroma OR (h >= brown_dark_min_hue AND l < brown_dark_max_lightness)) THEN
    RETURN 'brown';
  END IF;

  -- Hue bands.
  IF h >= pink_min_hue OR h < red_min_hue THEN
    IF l < dark_pink_max_lightness THEN
      IF h >= pink_min_hue AND h < berry_split_hue THEN RETURN 'purple'; END IF;
      RETURN 'red';
    END IF;
    RETURN 'pink';
  END IF;
  IF h < orange_min_hue THEN
    IF l >= coral_min_lightness THEN RETURN 'coral'; END IF;
    IF h < red_orange_split_hue THEN RETURN 'red'; END IF;
    RETURN 'orange';
  END IF;
  IF h < yellow_min_hue THEN RETURN 'orange'; END IF;
  IF h < green_min_hue THEN
    IF l < olive_max_lightness THEN
      IF h < olive_split_hue THEN RETURN 'brown'; END IF;
      RETURN 'green';
    END IF;
    RETURN 'yellow';
  END IF;
  IF h < teal_min_hue THEN RETURN 'green'; END IF;
  IF h < blue_min_hue THEN RETURN 'teal'; END IF;
  IF h < purple_min_hue THEN RETURN 'blue'; END IF;
  IF h < magenta_min_hue THEN RETURN 'purple'; END IF;
  IF l >= magenta_pink_min_lightness AND c >= magenta_pink_min_chroma THEN RETURN 'pink'; END IF;
  RETURN 'purple';
END;
$$;

-- Family of a shade: 'multichrome' for color-shifting finishes (any of finishes[] or the
-- legacy finish), otherwise the family of the display hex (vendor > detected > name).
CREATE OR REPLACE FUNCTION shade_color_family(
  p_vendor_hex text,
  p_detected_hex text,
  p_name_hex text,
  p_finishes text[],
  p_finish text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM unnest(array_append(COALESCE(p_finishes, ARRAY[]::text[]), p_finish)) AS f(value)
    WHERE lower(public.shade_color_family_trim(f.value)) = ANY (ARRAY['multichrome', 'chameleon', 'colorshift', 'color shift', 'color-shift'])
  ) THEN
    RETURN 'multichrome';
  END IF;
  RETURN public.shade_color_family_from_hex(
    COALESCE(NULLIF(p_vendor_hex, ''), NULLIF(p_detected_hex, ''), NULLIF(p_name_hex, ''))
  );
END;
$$;

-- Normalized shade name key (migration 20261224053903000_shade-name-key, #552). Mirrors shadeNameKey() in
-- packages/shared/src/matching/shade-name-key.ts: ® ™ © ℠ dropped, NFKD, A-Z lower-cased; a plain name
-- (ASCII letters and digits, spaces, ignorable punctuation, at least one letter, accents aside) keeps
-- a-z0-9 with & -> "and" and a . / , : - between two digits; any other name (a letter outside ASCII, a
-- symbol such as # + % ♥ or an emoji, or no letter at all) keys as "=" + all of its characters without
-- spaces; a blank name keys as ''. Stored in shade.name_key; changing the function needs a migration that
-- also rewrites that column.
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

-- Provenance
CREATE TABLE source (
  source_id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  license TEXT,
  terms_url TEXT
);

CREATE TABLE source_record (
  source_record_id BIGSERIAL PRIMARY KEY,
  source_id BIGINT NOT NULL REFERENCES source(source_id),
  record_type TEXT NOT NULL, -- 'shade'|'sku'|'label'|'image'|...
  external_id TEXT NOT NULL,
  raw_json JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, record_type, external_id)
);

-- Catalog
CREATE TABLE brand (
  brand_id BIGSERIAL PRIMARY KEY,
  name_canonical TEXT NOT NULL UNIQUE
);

CREATE TABLE brand_alias (
  brand_alias_id BIGSERIAL PRIMARY KEY,
  brand_id BIGINT NOT NULL REFERENCES brand(brand_id),
  alias TEXT NOT NULL,
  UNIQUE (brand_id, alias)
);

-- Admin Sources tab (migration 20261111120000000): what we know about a brand's web presence.
CREATE TABLE brand_ingest_profile (
  brand_id BIGINT PRIMARY KEY REFERENCES brand(brand_id) ON DELETE CASCADE,
  website_url TEXT,
  platform TEXT,
  blocker TEXT,
  notes TEXT,
  own_data_source_id BIGINT REFERENCES data_source(data_source_id) ON DELETE SET NULL,
  updated_by_user_id BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT brand_ingest_profile_platform_check
    CHECK (platform IN ('shopify', 'woocommerce', 'bigcartel', 'custom', 'feed', 'none', 'unknown'))
);

CREATE TABLE product_line (
  product_line_id BIGSERIAL PRIMARY KEY,
  brand_id BIGINT NOT NULL REFERENCES brand(brand_id),
  name_canonical TEXT NOT NULL,
  UNIQUE (brand_id, name_canonical)
);

CREATE TABLE shade (
  shade_id BIGSERIAL PRIMARY KEY,
  brand_id BIGINT NOT NULL REFERENCES brand(brand_id),
  product_line_id BIGINT REFERENCES product_line(product_line_id),
  shade_name_canonical TEXT NOT NULL,
  -- Normalized name key (shade_name_key above); every ingestion name lookup compares it (#552)
  name_key TEXT GENERATED ALWAYS AS (shade_name_key(shade_name_canonical)) STORED,
  finish TEXT,                                   -- legacy single finish; part of the identity key below
  finishes TEXT[] NOT NULL DEFAULT ARRAY[]::text[], -- canonical multi-finish list, primary first (migration 023)
  detected_finishes TEXT[],                      -- AI-detected finishes (migration 016)
  collection TEXT,
  release_year INT,
  status TEXT NOT NULL DEFAULT 'unknown',       -- active|user_submitted|excluded|...; user_submitted = private to creator/inventory holders until an admin sets 'active' (migration 024); excluded = accessory hidden from discovery, still shown to holders (migration 20261022190729000)
  -- Product category (migration 20261022190729000_shade-product-category, #349/#347, D23): classifyProductCategory
  -- in packages/functions/src/lib/product-category.ts. 'admin' categories are never changed by ingestion or the backfill.
  product_category TEXT NOT NULL DEFAULT 'color'
    CHECK (product_category IN ('color', 'topper', 'top_coat', 'base_coat', 'treatment', 'accessory')),
  product_category_source TEXT NOT NULL DEFAULT 'rule' CHECK (product_category_source IN ('rule', 'admin')),
  -- 'admin' = finishes set in the Hex Labeling tool (migration 20261024053633287_shade-finishes-source); ingestion
  -- and the product-text backfill never change an 'admin' list (ingestion otherwise merges vendor tag finishes in).
  finishes_source TEXT NOT NULL DEFAULT 'rule' CHECK (finishes_source IN ('rule', 'admin')),
  -- 'retailer' = created from a retailer listing (e.g. Polish Pickup); a brand store may take the catalog data over (migration 20261106120000000).
  catalog_authority TEXT NOT NULL DEFAULT 'brand_store' CHECK (catalog_authority IN ('brand_store', 'retailer')),
  created_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL, -- creator of a user-API shade; NULL for catalog/ingestion rows (migration 024)
  color_name TEXT,
  vendor_hex TEXT,                               -- hex published by the vendor (e.g. Shopify variant option), an admin's (promoted label or typed in shade review), or a user's own pick
  -- vendor_hex provenance (migration 20261020024540860_shade-vendor-hex-provenance, #321/D12). 'manual_label' =
  -- set by an admin: promoted from a color_training_sample manual label, or typed in shade review (#1158, no
  -- vendor_hex_label_id); ingestion never overwrites it (it records the vendor's
  -- latest value in vendor_hex_previous instead). 'user' = picked by the user who made the polish, not the brand's:
  -- any vendor color replaces it (migration 20261231084008000_shade-vendor-hex-user-source, #1039). NULL = unknown / no hex.
  vendor_hex_source TEXT CONSTRAINT shade_vendor_hex_source_check
    CHECK (vendor_hex_source IS NULL OR vendor_hex_source IN ('vendor', 'manual_label', 'user')),
  vendor_hex_label_id BIGINT,                    -- promoted label (FK added after color_training_sample, ON DELETE SET NULL keeps the hex)
  vendor_hex_set_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL, -- admin who promoted or typed it
  vendor_hex_set_at TIMESTAMPTZ,                 -- last promotion / ingestion write of vendor_hex
  vendor_hex_previous TEXT,                      -- vendor hex a promotion replaced; Undo restores it
  detected_hex TEXT,                             -- hex detected from the product image (AI vision)
  name_hex TEXT,                                 -- hex inferred from the color name
  -- detected_hex provenance (migration 20261017024958000_shade-detected-hex-provenance): who/what produced detected_hex and how sure it was
  detected_hex_confidence NUMERIC(4,3) CHECK (detected_hex_confidence IS NULL OR (detected_hex_confidence >= 0 AND detected_hex_confidence <= 1)),
  detected_hex_method TEXT,                      -- 'vision-direct' | 'palette-pick' | 'region-crop' | 'ensemble' | 'client-supplied' | …
  detected_hex_model TEXT,                       -- Azure OpenAI deployment name
  detected_hex_prompt_version TEXT,              -- PROMPT_VERSION in packages/functions/src/lib/ai-color-detection.ts
  detected_hex_at TIMESTAMPTZ,                   -- when detected_hex was last written
  -- OKLAB distance vendor_hex ↔ detected_hex (NULL unless both are valid); kept current by Postgres on every write
  hex_agreement NUMERIC(6,4) GENERATED ALWAYS AS (hex_oklab_distance(vendor_hex, detected_hex)) STORED,
  -- Color family of the display hex (vendor > detected > name), or 'multichrome' for color-shifting
  -- finishes; NULL without a usable hex. Filtered by ?family= (migration 20261017061637910_add-shade-color-family)
  color_family TEXT GENERATED ALWAYS AS (shade_color_family(vendor_hex, detected_hex, name_hex, finishes, finish)) STORED,
  -- OKLAB of the display hex (vendor > detected > name, trimmed like color_family); NULL without a usable hex.
  -- GET /api/polishes?nearHex= sorts by distance on these (migration 20261023001520034_shade-display-oklab)
  oklab_l DOUBLE PRECISION GENERATED ALWAYS AS (
    (hex_to_oklab(shade_color_family_trim(COALESCE(NULLIF(vendor_hex, ''), NULLIF(detected_hex, ''), NULLIF(name_hex, '')))))[1]
  ) STORED,
  oklab_a DOUBLE PRECISION GENERATED ALWAYS AS (
    (hex_to_oklab(shade_color_family_trim(COALESCE(NULLIF(vendor_hex, ''), NULLIF(detected_hex, ''), NULLIF(name_hex, '')))))[2]
  ) STORED,
  oklab_b DOUBLE PRECISION GENERATED ALWAYS AS (
    (hex_to_oklab(shade_color_family_trim(COALESCE(NULLIF(vendor_hex, ''), NULLIF(detected_hex, ''), NULLIF(name_hex, '')))))[3]
  ) STORED,
  -- Admin review of user_submitted shades (migration 20261017063252270_shade-review-queue): last decision + who/when.
  -- approve → status 'active'; reject → stays 'user_submitted' (private); merge → inventory moved to
  -- merged_into_shade_id and the row is retired (stays 'user_submitted', hidden from user polish queries).
  review_status TEXT CHECK (review_status IS NULL OR review_status IN ('approved', 'rejected', 'merged')), -- NULL = not reviewed
  reviewed_at TIMESTAMPTZ,
  reviewed_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  review_note TEXT,
  merged_into_shade_id BIGINT REFERENCES shade(shade_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT shade_merged_into_check CHECK (
    merged_into_shade_id IS NULL OR (review_status = 'merged' AND merged_into_shade_id <> shade_id)
  )
);

-- product_line_id is usually NULL, and NULLs never conflict: this does not stop two same-name shades.
CREATE UNIQUE INDEX idx_shade_unique ON shade (brand_id, product_line_id, shade_name_canonical, COALESCE(finish, ''));
CREATE INDEX idx_shade_finishes ON shade USING GIN (finishes);
-- Same-name lookups inside a brand (ingestion shade lookup, name-duplicates job)
CREATE INDEX idx_shade_brand_name_key ON shade (brand_id, name_key);
CREATE INDEX idx_shade_created_by_user ON shade (created_by_user_id) WHERE created_by_user_id IS NOT NULL;
-- Hex review queue (admin GET /api/polishes-admin/hex-review): worst agreement / lowest confidence first
CREATE INDEX idx_shade_hex_agreement ON shade (hex_agreement DESC NULLS LAST) WHERE detected_hex IS NOT NULL;
CREATE INDEX idx_shade_detected_hex_confidence ON shade (detected_hex_confidence ASC NULLS LAST) WHERE detected_hex IS NOT NULL;
-- Color family filter (GET /api/polishes?family=, GET /api/catalog/search?family=)
CREATE INDEX idx_shade_color_family ON shade (color_family);
-- Shade review queue (admin GET /api/shades-admin/review): unreviewed submissions, oldest first
CREATE INDEX idx_shade_review_pending ON shade (created_at, shade_id) WHERE status = 'user_submitted' AND review_status IS NULL;
CREATE INDEX idx_shade_merged_into ON shade (merged_into_shade_id) WHERE merged_into_shade_id IS NOT NULL;
-- Category filters (dupes, color search, gaps, ?category=)
CREATE INDEX idx_shade_product_category_status ON shade (product_category, status);

-- Undo log for product-category changes (migration 20261022190729000): one row per category change,
-- exclusion or cleared topper detected_hex made by the backfill job or an admin, and admin finish edits
-- ('finishes', migration 20261024053633287), with before/after values.
CREATE TABLE shade_category_change (
  shade_category_change_id BIGSERIAL PRIMARY KEY,
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('category', 'exclude', 'clear_detected_hex', 'finishes')),
  before JSONB NOT NULL DEFAULT '{}'::jsonb,
  after JSONB NOT NULL DEFAULT '{}'::jsonb,
  source TEXT NOT NULL CHECK (source IN ('backfill', 'admin')),
  actor_user_id BIGINT,                          -- no FK: history outlives the account
  backfill_run_id TEXT,                          -- runId of the backfill run that wrote it (in its report)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_shade_category_change_shade ON shade_category_change (shade_id, created_at DESC);
CREATE INDEX idx_shade_category_change_run ON shade_category_change (backfill_run_id) WHERE backfill_run_id IS NOT NULL;

CREATE TABLE shade_alias (
  shade_alias_id BIGSERIAL PRIMARY KEY,
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id),
  alias TEXT NOT NULL,
  UNIQUE (shade_id, alias)
);

CREATE TABLE sku (
  sku_id BIGSERIAL PRIMARY KEY,
  brand_id BIGINT NOT NULL REFERENCES brand(brand_id),
  product_line_id BIGINT REFERENCES product_line(product_line_id),
  shade_id BIGINT REFERENCES shade(shade_id),
  product_name TEXT,
  size_ml NUMERIC(6,2),
  country_market TEXT,
  is_set BOOLEAN NOT NULL DEFAULT FALSE,
  set_count INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Catalog GTINs (#21, #325; migration 20261019030000000_barcode-provenance-and-user-barcodes).
-- gtin is the canonical key from lib/barcodes.ts normalizeGtin (UPC-A/UPC-E/GTIN-14 → 13-digit
-- EAN form, EAN-8 as is). One GTIN → one SKU → one shade: the first shade to claim a GTIN keeps
-- it; a later claim from another shade is logged as a conflict and skipped. An admin correction
-- keeps the row (migration 20261231084007000_barcode-corrections), so a feed run cannot undo it.
-- Every reader that answers a scan filters on retired_at IS NULL.
CREATE TABLE barcode (
  barcode_id BIGSERIAL PRIMARY KEY,
  sku_id BIGINT NOT NULL REFERENCES sku(sku_id) ON DELETE CASCADE,
  gtin TEXT NOT NULL UNIQUE,
  barcode_type TEXT,                           -- EAN_13|UPC_A|UPC_E|EAN_8|GTIN_14
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  source TEXT NOT NULL DEFAULT 'unknown'        -- who wrote the row
    CONSTRAINT barcode_source_check CHECK (source IN ('ingestion', 'backfill', 'admin', 'learned', 'unknown')),
  external_product_id BIGINT,                  -- connector product it came from (FK added after external_product below)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,                      -- last admin decision: moved, retired or promoted (#1023)
  decided_by_user_id BIGINT,                   -- no FK: the record outlives the account
  retired_at TIMESTAMPTZ                       -- out of service: answers no scan, still blocks a feed
);

CREATE INDEX idx_barcode_sku ON barcode(sku_id);


-- Labels (versioned)
CREATE TABLE label_document (
  label_id BIGSERIAL PRIMARY KEY,
  sku_id BIGINT NOT NULL REFERENCES sku(sku_id) ON DELETE CASCADE,
  source_record_id BIGINT REFERENCES source_record(source_record_id),
  inci_text_raw TEXT,
  language TEXT,
  country_market TEXT,
  effective_from DATE,
  effective_to DATE,
  extracted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ingredient (
  ingredient_id BIGSERIAL PRIMARY KEY,
  inci_name_canonical TEXT NOT NULL UNIQUE
);

CREATE TABLE label_ingredient (
  label_id BIGINT NOT NULL REFERENCES label_document(label_id) ON DELETE CASCADE,
  ingredient_id BIGINT NOT NULL REFERENCES ingredient(ingredient_id),
  position INT,
  confidence NUMERIC(4,3) NOT NULL DEFAULT 1.000,
  PRIMARY KEY (label_id, ingredient_id)
);

CREATE TABLE claim (
  claim_id BIGSERIAL PRIMARY KEY,
  claim_type TEXT NOT NULL,
  claim_text_raw TEXT
);

CREATE TABLE label_claim (
  label_id BIGINT NOT NULL REFERENCES label_document(label_id) ON DELETE CASCADE,
  claim_id BIGINT NOT NULL REFERENCES claim(claim_id),
  confidence NUMERIC(4,3) NOT NULL DEFAULT 1.000,
  PRIMARY KEY (label_id, claim_id)
);

-- Media + swatches
CREATE TABLE image_asset (
  image_id BIGSERIAL PRIMARY KEY,
  owner_type TEXT NOT NULL, -- 'user'|'source'; owner decides image-proxy scope: 'user' rows are served only through owner-scoped v3 ids (#227)
  owner_id BIGINT NOT NULL, -- app_user.user_id when owner_type = 'user' (the v3 id's bound owner)
  storage_url TEXT NOT NULL,
  thumb_url TEXT,
  copyright_status TEXT NOT NULL DEFAULT 'user_uploaded',
  checksum_sha256 TEXT,
  captured_at TIMESTAMPTZ,
  -- Perceptual fingerprint (computeImageFingerprint, src/lib/gallery-dedupe.ts) for catalog gallery
  -- near-duplicate detection; filled on upload, backfilled by POST /api/images-admin/gallery-dedupe.
  -- All four NULL (not computed yet / undecodable) or all set.
  perceptual_hash TEXT,      -- 256-bit dHash as 64 hex chars
  thumb_fingerprint BYTEA,   -- 16×16 RGB thumbnail (768 bytes)
  image_width INTEGER,       -- displayed size (EXIF orientation applied)
  image_height INTEGER,
  CONSTRAINT image_asset_fingerprint_complete CHECK (
    num_nulls(perceptual_hash, thumb_fingerprint, image_width, image_height) = 4
    OR (
      num_nonnulls(perceptual_hash, thumb_fingerprint, image_width, image_height) = 4
      AND perceptual_hash ~ '^[0-9a-f]{64}$'
      AND octet_length(thumb_fingerprint) = 768
      AND image_width > 0
      AND image_height > 0
    )
  )
);

CREATE TABLE swatch (
  swatch_id BIGSERIAL PRIMARY KEY,
  shade_id BIGINT REFERENCES shade(shade_id) ON DELETE CASCADE,
  sku_id BIGINT REFERENCES sku(sku_id) ON DELETE CASCADE,
  image_id_original BIGINT NOT NULL REFERENCES image_asset(image_id),
  image_id_normalized BIGINT REFERENCES image_asset(image_id),
  swatch_type TEXT,
  lighting TEXT,
  background TEXT,
  quality_score NUMERIC(5,2)
);

CREATE TABLE color_features (
  swatch_id BIGINT PRIMARY KEY REFERENCES swatch(swatch_id) ON DELETE CASCADE,
  avg_rgb INT[],          -- [r,g,b]
  avg_lab NUMERIC[],      -- [L,a,b]
  dominant_hex TEXT,
  hue NUMERIC(6,3),
  sat NUMERIC(6,3),
  val NUMERIC(6,3),
  sparkle_score NUMERIC(6,3),
  shimmer_score NUMERIC(6,3),
  embedding vector(512)   -- adjust dimension to your model
);

-- Matching
CREATE TABLE entity_link (
  entity_link_id BIGSERIAL PRIMARY KEY,
  source_record_id BIGINT NOT NULL REFERENCES source_record(source_record_id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL, -- 'shade'|'sku'|'label'|'image'|'brand'|'product_line'
  entity_id BIGINT NOT NULL,
  confidence NUMERIC(4,3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed', -- proposed|accepted|rejected|superseded
  evidence_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE match_candidate (
  candidate_id BIGSERIAL PRIMARY KEY,
  source_record_id BIGINT NOT NULL REFERENCES source_record(source_record_id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  candidate_entity_id BIGINT NOT NULL,
  score_total NUMERIC(6,4) NOT NULL,
  score_breakdown_json JSONB,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE match_decision (
  decision_id BIGSERIAL PRIMARY KEY,
  candidate_id BIGINT NOT NULL REFERENCES match_candidate(candidate_id) ON DELETE CASCADE,
  decision TEXT NOT NULL, -- accept|reject
  decided_by TEXT NOT NULL, -- user|mod|auto
  notes TEXT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Users + inventory
CREATE TABLE app_user (
  user_id BIGSERIAL PRIMARY KEY,
  handle TEXT UNIQUE,
  external_id TEXT UNIQUE,
  email TEXT,
  -- Name shown for the account (#701; migration 20261225222100000_app-user-display-name). NULL
  -- until the web app takes it from the sign-in or asks for it.
  display_name TEXT CONSTRAINT app_user_display_name_length
    CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 60),
  role TEXT NOT NULL DEFAULT 'user',
  CONSTRAINT app_user_role_check CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Account suspension (issue #45; migration 20261018180032156_admin-user-management). Suspended
  -- = suspended_at IS NOT NULL; withAuth / withAdmin answer 403 account_suspended.
  suspended_at TIMESTAMPTZ,
  suspended_reason TEXT,
  suspended_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL
);

-- Audit log of admin user-management actions (issue #45). User ids are plain BIGINTs without
-- foreign keys so the history outlives merged/deleted accounts.
CREATE TABLE admin_audit_event (
  admin_audit_event_id BIGSERIAL PRIMARY KEY,
  actor_user_id BIGINT NOT NULL,
  target_user_id BIGINT,
  action TEXT NOT NULL,
  changes JSONB NOT NULL DEFAULT '{}'::jsonb, -- { field: { from, to } } or merge counters
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT admin_audit_event_action_check
    CHECK (action IN (
      'user.update', 'user.suspend', 'user.unsuspend', 'user.merge',
      -- #1214 (migration 20270102015908823): an admin deleted the account; target_user_id is its
      -- id, the stored role, the stored email (or null) and row counts in changes, never a name, a handle or a sign-in id
      'user.delete',
      -- #321 vendor-hex promotions: target_user_id NULL, shade id in changes
      'shade.vendor_hex_promote', 'shade.vendor_hex_demote',
      -- MakeupAPI dedupe backfill (migration 20261026045216957): one per merged / deleted catalog
      -- shade; target_user_id NULL, shade ids (and the deleted row as JSON) in changes
      'shade.catalog_merge', 'shade.catalog_delete',
      -- Brand-store corrections (migration 20261110150000000, lib/brand-store-correction.ts): a
      -- brand store's re-run moved or renamed the shade its listing points at (actor = the admin
      -- who queued the job; shade id, brand and name before/after in changes). Its merges are
      -- 'shade.catalog_merge' rows.
      'shade.catalog_correct',
      -- admin Sources tab (migration 20261111120000000): data source permission / on-off / images
      -- and brand create / profile edits; target_user_id NULL, ids in changes
      'data_source.permission', 'data_source.enable', 'data_source.disable', 'data_source.images',
      'brand.create', 'brand.profile_update',
      -- #969 (migration 20261231084000000): target_user_id NULL, the feature's name in changes
      'feature_flag.update',
      -- #1023 (migration 20261231084007000): target_user_id NULL, the code and shades in changes
      'barcode.move', 'barcode.retire', 'barcode.promote', 'barcode.dismiss',
      -- admin Settings tab (migration 20261228220000000, lib/runtime-settings.ts): a runtime
      -- setting override saved or removed; target_user_id NULL, the setting name and the value
      -- before and after in changes
      'setting.override', 'setting.reset'
    ))
);

CREATE INDEX idx_admin_audit_event_target ON admin_audit_event(target_user_id, created_at DESC);
CREATE INDEX idx_admin_audit_event_actor ON admin_audit_event(actor_user_id, created_at DESC);

CREATE TABLE user_external_identities (
  user_external_identity_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  external_id TEXT NOT NULL UNIQUE,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_user_external_identities_user_id
  ON user_external_identities(user_id);

-- Optional site email (#1081; migration 20261228230000000_site-email). One row per account that
-- answered (or that the owner answered for), and one row per email to send or sent.
CREATE TABLE user_email_preference (
  user_id BIGINT PRIMARY KEY REFERENCES app_user(user_id) ON DELETE CASCADE,
  welcome_opt_in BOOLEAN NOT NULL,
  newsletter_opt_in BOOLEAN NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('first_sign_in', 'account_page', 'unsubscribe', 'owner_set')),
  wording_version TEXT,
  unsubscribe_token TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The invite list (#1177): only an address on it may start an account during the beta.
CREATE TABLE beta_invitation (
  beta_invitation_id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email <> ''),
  invited_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Goes to an account, or to an invited address that has none yet.
CREATE TABLE email_message (
  email_message_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES app_user(user_id) ON DELETE CASCADE,
  beta_invitation_id BIGINT REFERENCES beta_invitation(beta_invitation_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  first_unclear_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_id TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  CONSTRAINT email_message_one_recipient CHECK (num_nonnulls(user_id, beta_invitation_id) = 1)
);

CREATE UNIQUE INDEX email_message_one_pending_invitation ON email_message (beta_invitation_id) WHERE status = 'pending';
CREATE INDEX email_message_invitation ON email_message (beta_invitation_id);
CREATE UNIQUE INDEX email_message_one_welcome ON email_message (user_id) WHERE kind = 'welcome';
CREATE INDEX email_message_due ON email_message (next_attempt_at) WHERE status = 'pending';

-- System-wide settings. `ingestion` holds the global ingestion switches. Keys `runtime:<ENV_NAME>`
-- are runtime setting overrides (lib/runtime-settings.ts, admin Settings tab): the value is a JSON
-- string that replaces that Function App setting on every running instance.
CREATE TABLE app_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value JSONB NOT NULL,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by INTEGER REFERENCES app_user(user_id) ON DELETE SET NULL
);

-- User-facing features switched in the admin page (#969, migration 20261231084000000); names are
-- USER_FEATURE_NAMES in packages/shared. A name with no row is off. The seeds create most rows on
-- (trendingLooks: 20261231084002000) and inventoryMode (20261231084005000), multiColor
-- (20261231084009000) and storagePlaces (20261231084013000) off; 20261231084014000_features-off then
-- turns every row off, so a database built from the migrations shows no feature until an admin
-- switches it on. user_ids counts only for the 'users' audience, and has no foreign key.
CREATE TABLE feature_flag (
  name TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT false,
  audience TEXT NOT NULL DEFAULT 'everyone',
  user_ids BIGINT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  CONSTRAINT feature_flag_audience_check CHECK (audience IN ('everyone', 'admins', 'users'))
);

CREATE TABLE finish_type (
  finish_type_id SMALLSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  description TEXT,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  -- Dupe-grading family (#320, D10): FINISH_FAMILIES in packages/shared, NULL = no family.
  family TEXT CONSTRAINT finish_type_family_check
    CHECK (family IS NULL OR family IN ('solid', 'shimmer', 'holo', 'glitter', 'matte', 'thermal', 'glow')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL
);

CREATE TABLE harmony_type (
  harmony_type_id SMALLSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  description TEXT,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL
);

-- A user's own places for their polishes: bins, boxes, drawers (migration 20261231084012000_storage-places,
-- #1117), in their own order (position, ties by name). The name is their own words: it is sent to nobody
-- else and never logged.
CREATE TABLE storage_place (
  storage_place_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  name TEXT NOT NULL
    CONSTRAINT chk_storage_place_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  position INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_storage_place_name
  ON storage_place (user_id, lower(btrim(name)));

CREATE TABLE user_inventory_item (
  inventory_item_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  sku_id BIGINT REFERENCES sku(sku_id),
  shade_id BIGINT REFERENCES shade(shade_id),
  quantity INT NOT NULL DEFAULT 1,
  condition TEXT,
  purchase_date DATE,
  purchase_price NUMERIC(10,2),
  purchase_currency TEXT,          -- ISO 4217 code (e.g. USD), validated by the API
  notes TEXT,
  -- User-facing fields (migrations 002, 004)
  rating SMALLINT CHECK (rating >= 1 AND rating <= 5),
  tags TEXT[] DEFAULT '{}',
  size_display TEXT,
  expiration_date DATE,
  -- Inventory status (migration 20261017061336791_inventory-status). "Untried" is derived:
  -- status = 'owned' AND tried_at IS NULL. It is not a status value.
  status TEXT NOT NULL DEFAULT 'owned'
    CONSTRAINT chk_user_inventory_item_status
    CHECK (status IN ('owned', 'wishlist', 'destash', 'archived')),
  tried_at TIMESTAMPTZ,            -- NULL = untried
  last_worn_at TIMESTAMPTZ,
  wear_count INT NOT NULL DEFAULT 0
    CONSTRAINT chk_user_inventory_item_wear_count CHECK (wear_count >= 0),
  -- When the owner declined "This polish is in the catalog now. Use it?" on their private shade
  -- (migration 20261231084003000_catalog-offer-declined, #1008); NULL = never asked or not declined.
  catalog_offer_declined_at TIMESTAMPTZ,
  -- The catalog shade that was declined (migration 20261231084004000_catalog-offer-declined-shade); another match is offered again.
  catalog_offer_declined_shade_id BIGINT REFERENCES shade(shade_id) ON DELETE SET NULL,
  -- Where it lives (#1117). Read only for status 'owned' and 'destash'; an archived row keeps it for its Undo.
  -- The key does not check whose place it is: every write looks it up with the caller's user_id.
  storage_place_id BIGINT
    CONSTRAINT fk_user_inventory_storage_place REFERENCES storage_place(storage_place_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_inventory_shade UNIQUE (user_id, shade_id)
);

CREATE UNIQUE INDEX idx_user_inventory_unique_shade
  ON user_inventory_item(user_id, shade_id)
  WHERE shade_id IS NOT NULL;

CREATE INDEX idx_user_inventory_status
  ON user_inventory_item(user_id, status);

CREATE INDEX idx_user_inventory_place
  ON user_inventory_item (user_id, storage_place_id)
  WHERE storage_place_id IS NOT NULL;

-- Mani log (migration 20261017063740704_manicure-log, issue #269). user_inventory_item
-- wear_count / last_worn_at are derived from these rows by the API (recomputed for the affected
-- shades on every create/edit/delete); tried_at is filled from the earliest wear when NULL.
CREATE TABLE manicure (
  manicure_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  worn_on DATE NOT NULL,           -- the user's local calendar date
  notes TEXT
    CONSTRAINT chk_manicure_notes_length CHECK (notes IS NULL OR char_length(notes) <= 2000),
  photo_image_id BIGINT REFERENCES image_asset(image_id) ON DELETE SET NULL, -- owner_type 'user', owner_id = user_id (API-checked)
  -- One id per mani the client wants to log, sent with every attempt, so a repeated create request
  -- answers with the first mani (migration 20261231084001000_manicure-client-request-id, #990).
  client_request_id UUID,
  -- The look it was logged from with "Wear this": its key (as user_look.look_key; no foreign key, a look
  -- can be worn unsaved) and its name then (migration 20261231084006000_manicure-look, #1015).
  look_key TEXT,
  look_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_manicure_look CHECK (
    (look_key IS NULL) = (look_name IS NULL)
    AND char_length(look_key) BETWEEN 3 AND 160
    AND char_length(look_name) BETWEEN 1 AND 80
  )
);

CREATE INDEX idx_manicure_user_worn_on
  ON manicure(user_id, worn_on DESC, manicure_id DESC);

CREATE UNIQUE INDEX uq_manicure_user_client_request
  ON manicure(user_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

-- Keyed by shade_id: user_inventory_item is unique per (user_id, shade_id).
CREATE TABLE manicure_polish (
  manicure_polish_id BIGSERIAL PRIMARY KEY,
  manicure_id BIGINT NOT NULL REFERENCES manicure(manicure_id) ON DELETE CASCADE,
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'color'
    CONSTRAINT chk_manicure_polish_role
    CHECK (role IN ('base', 'color', 'accent', 'topper', 'other')),
  position SMALLINT NOT NULL DEFAULT 0
    CONSTRAINT chk_manicure_polish_position CHECK (position >= 0),
  CONSTRAINT uq_manicure_polish_shade_role UNIQUE (manicure_id, shade_id, role)
);

CREATE INDEX idx_manicure_polish_shade
  ON manicure_polish(shade_id, manicure_id);

-- Shareable wishlist (migration 20261017064751368_wishlist-share, issue #268). One opt-in,
-- revocable read-only link per user for their status = 'wishlist' items, behind the
-- SHAREABLE_WISHLIST_ENABLED flag. The raw token is never stored: it is re-derived as
-- base64url(HMAC-SHA256(server subkey, "<user_id>:<token_salt>")) and looked up by its SHA-256
-- (token_hash). Rotation replaces salt + hash; revocation deletes the row.
CREATE TABLE wishlist_share (
  wishlist_share_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  token_salt TEXT NOT NULL,
  display_name TEXT,               -- owner-chosen public name; never derived from the email
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_wishlist_share_user UNIQUE (user_id),
  CONSTRAINT uq_wishlist_share_token_hash UNIQUE (token_hash),
  CONSTRAINT chk_wishlist_share_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT chk_wishlist_share_display_name CHECK (
    display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 60
  )
);

-- Saved looks (migration 20261019020500000_user-look, docs/looks-experience-plan.md). A look
-- saved from /polishes/looks: template, vibe and steps. `steps` is an opaque display snapshot the
-- client sends (role, label, hex, source, optional shade id/brand/name) returned to its owner
-- as-is and never joined to shade, so it can't expose another user's private shade (the public
-- look-share page joins step shade ids only to public catalog shades, see look_share). `look_key`
-- (`<templateId>:<shadeIds>`) makes re-saving the same combo an upsert; the API keeps ≤ 30 per user.
CREATE TABLE user_look (
  user_look_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  look_key TEXT NOT NULL,
  template_id TEXT NOT NULL,
  name TEXT NOT NULL,
  vibe JSONB NOT NULL,
  steps JSONB NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_look_key UNIQUE (user_id, look_key),
  -- Target of look_share's composite FK (migration 20261023001607416_look-share).
  CONSTRAINT uq_user_look_id_user UNIQUE (user_look_id, user_id),
  CONSTRAINT chk_user_look_key CHECK (char_length(look_key) BETWEEN 3 AND 160),
  CONSTRAINT chk_user_look_template CHECK (template_id ~ '^[a-z0-9-]{1,40}$'),
  CONSTRAINT chk_user_look_name CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT chk_user_look_vibe CHECK (jsonb_typeof(vibe) = 'object'),
  CONSTRAINT chk_user_look_steps CHECK (
    jsonb_typeof(steps) = 'array'
    AND jsonb_array_length(steps) BETWEEN 1 AND 4
    AND octet_length(steps::text) <= 4000
  )
);

CREATE INDEX idx_user_look_user_saved
  ON user_look(user_id, saved_at DESC);

-- Shareable looks (migration 20261023001607416_look-share). One opt-in, revocable read-only link
-- per saved look, behind the SHAREABLE_LOOKS_ENABLED flag. The raw token is never stored: it is
-- re-derived as base64url(HMAC-SHA256(server "look-share:v1" subkey,
-- "<user_id>:<user_look_id>:<token_salt>")) and looked up by its SHA-256 (token_hash). Revoking
-- sets revoked_at (the link answers 410); sharing again replaces salt + hash. The composite FK
-- pins user_id to the look's owner, and deleting the look deletes the link.
CREATE TABLE look_share (
  user_look_id BIGINT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  token_salt TEXT NOT NULL,
  display_name TEXT,               -- owner-chosen public name per link; never derived from the email
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_look_share_look FOREIGN KEY (user_look_id, user_id)
    REFERENCES user_look(user_look_id, user_id) ON DELETE CASCADE,
  CONSTRAINT uq_look_share_token_hash UNIQUE (token_hash),
  CONSTRAINT chk_look_share_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT chk_look_share_token_salt CHECK (char_length(token_salt) BETWEEN 16 AND 64),
  CONSTRAINT chk_look_share_display_name CHECK (
    display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 60
  )
);

CREATE INDEX idx_look_share_user ON look_share(user_id);

-- Keyed by (user_id, shade_id) like the mani log, so history survives deleting the polish from
-- the collection (D8, #317; migration 20261017232537776_inventory-event-keep-wear-history):
-- the delete only detaches events (inventory_item_id SET NULL), and the API re-attaches them
-- when the user re-adds the shade.
CREATE TABLE inventory_event (
  inventory_event_id BIGSERIAL PRIMARY KEY,
  inventory_item_id BIGINT REFERENCES user_inventory_item(inventory_item_id) ON DELETE SET NULL,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  shade_id BIGINT REFERENCES shade(shade_id) ON DELETE CASCADE,
  -- added|updated|sold|decluttered|used|used_up|... `used` = mani log; `used_up` / `decluttered` =
  -- why an owned polish was archived (decision D5c, written by upsertInventoryItem). `wishlisted` = it went on
  -- the wishlist from another status. The payload of the last three holds previousStatus and previousQuantity,
  -- what Undo and "off the wishlist" put back (#1039).
  event_type TEXT NOT NULL,
  event_payload JSONB,
  -- Manicure behind a mani-log `used` event (migration 20261017063740704_manicure-log).
  manicure_id BIGINT REFERENCES manicure(manicure_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Private on-nail photo per inventory item (#270; migration 20261017062948506_inventory-nail-photo).
-- Ownership is the inventory item's user_id. The image_asset (owner_type 'user') points at a
-- metadata-stripped blob in USER_MEDIA_CONTAINER, served only through owner-scoped v3 ids (#227).
CREATE TABLE inventory_nail_photo (
  inventory_item_id BIGINT PRIMARY KEY REFERENCES user_inventory_item(inventory_item_id) ON DELETE CASCADE,
  image_id BIGINT NOT NULL UNIQUE REFERENCES image_asset(image_id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  width INT CHECK (width IS NULL OR width > 0),
  height INT CHECK (height IS NULL OR height > 0),
  size_bytes INT CHECK (size_bytes IS NULL OR size_bytes > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_inventory_event_manicure
  ON inventory_event(manicure_id)
  WHERE manicure_id IS NOT NULL;

CREATE INDEX idx_inventory_event_item
  ON inventory_event(inventory_item_id)
  WHERE inventory_item_id IS NOT NULL;

CREATE INDEX idx_inventory_event_user_shade
  ON inventory_event(user_id, shade_id);

-- Contributions (staging)
CREATE TABLE user_submission (
  submission_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  submission_type TEXT NOT NULL, -- add_polish|edit_canonical|add_swatch|add_label
  source_context JSONB,          -- gtin, text fields, etc.
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE submission_media (
  submission_media_id BIGSERIAL PRIMARY KEY,
  submission_id BIGINT NOT NULL REFERENCES user_submission(submission_id) ON DELETE CASCADE,
  image_id BIGINT NOT NULL REFERENCES image_asset(image_id),
  purpose TEXT NOT NULL -- bottle|label|swatch|receipt
);

CREATE TABLE submission_fact (
  submission_fact_id BIGSERIAL PRIMARY KEY,
  submission_id BIGINT NOT NULL REFERENCES user_submission(submission_id) ON DELETE CASCADE,
  fact_type TEXT NOT NULL, -- brand|line|shade_name|gtin|inci|claim|...
  fact_value TEXT NOT NULL,
  confidence NUMERIC(4,3) NOT NULL,
  evidence_json JSONB
);

CREATE TABLE proposal_patch (
  proposal_patch_id BIGSERIAL PRIMARY KEY,
  submission_id BIGINT NOT NULL REFERENCES user_submission(submission_id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id BIGINT, -- null when proposing a new entity
  patch_json JSONB NOT NULL,
  confidence NUMERIC(4,3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
);

-- Search indexes
CREATE INDEX idx_brand_alias_trgm ON brand_alias USING GIN (alias gin_trgm_ops);
CREATE INDEX idx_shade_name_trgm ON shade USING GIN (shade_name_canonical gin_trgm_ops);
CREATE INDEX idx_swatch_shade_latest ON swatch (shade_id, swatch_id DESC); -- primary-swatch LATERAL lookup in POLISH_SELECT
CREATE INDEX idx_shade_alias_trgm ON shade_alias USING GIN (alias gin_trgm_ops);
CREATE INDEX idx_swatch_embedding ON color_features USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);


-- -----------------------------------------------------------------------------
-- Live Capture Onboarding (Rapid Add)
-- -----------------------------------------------------------------------------

CREATE TABLE capture_session (
  capture_session_id BIGSERIAL PRIMARY KEY,
  capture_uuid UUID NOT NULL UNIQUE,           -- public identifier used by clients
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'processing',   -- processing|matched|needs_question|unmatched|cancelled
  top_confidence NUMERIC(4,3),
  accepted_entity_type TEXT,                  -- shade|sku|null
  accepted_entity_id BIGINT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  outcome TEXT,                               -- how it ended: abandoned|dismissed|wishlisted|added; NULL = open (#606)
  ended_at TIMESTAMPTZ,                       -- set with outcome
  -- Inventory mode (#533). outcome stays 'added' after an undo: count wrong automatic adds by auto_add_undone_at.
  matched_shade_id BIGINT,                    -- the last check's confident match: the only shade an automatic add takes
  auto_added_at TIMESTAMPTZ,                  -- added without a tap
  auto_add_inventory_item_id BIGINT,          -- the user_inventory_item row that add inserted; no FK, it may be gone
  auto_add_undone_at TIMESTAMPTZ,             -- that add was taken back; never without auto_added_at
  review_save JSONB,                          -- the review pass's last save and the polish before it (lib/capture-review-save.ts)
  CONSTRAINT chk_capture_session_outcome CHECK (
    (outcome IS NULL AND ended_at IS NULL)
    OR (outcome IS NOT NULL AND outcome IN ('abandoned', 'dismissed', 'wishlisted', 'added') AND ended_at IS NOT NULL)
  )
);

CREATE TABLE capture_frame (
  capture_frame_id BIGSERIAL PRIMARY KEY,
  capture_session_id BIGINT NOT NULL REFERENCES capture_session(capture_session_id) ON DELETE CASCADE,
  image_id BIGINT NOT NULL REFERENCES image_asset(image_id) ON DELETE CASCADE,
  frame_type TEXT NOT NULL,                   -- barcode|label|color|other
  quality_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE capture_question (
  capture_question_id BIGSERIAL PRIMARY KEY,
  capture_session_id BIGINT NOT NULL REFERENCES capture_session(capture_session_id) ON DELETE CASCADE,
  question_key TEXT NOT NULL,                 -- finish|brand_confirm|barcode|label_photo|...
  prompt TEXT NOT NULL,
  question_type TEXT NOT NULL,                -- single_select|multi_select|free_text|boolean
  options_json JSONB,
  status TEXT NOT NULL DEFAULT 'open',         -- open|answered|skipped|expired
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE capture_answer (
  capture_answer_id BIGSERIAL PRIMARY KEY,
  capture_question_id BIGINT NOT NULL REFERENCES capture_question(capture_question_id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  answer_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- GTINs a user taught Rapid Add (unknown barcode → label photo / manual add). Private to the
-- user: always queried with user_id; catalog barcode rows win over these.
CREATE TABLE user_shade_barcode (
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  gtin TEXT NOT NULL,                          -- canonical key, as barcode.gtin
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  barcode_type TEXT,
  capture_session_id BIGINT REFERENCES capture_session(capture_session_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, gtin)
);

CREATE INDEX idx_user_shade_barcode_shade ON user_shade_barcode(shade_id);
CREATE INDEX idx_user_shade_barcode_gtin ON user_shade_barcode(gtin);

-- Learned codes an admin chose not to share (#1023). Offered again when the shade or the number of
-- users who learned the code changes.
CREATE TABLE barcode_candidate_dismissal (
  gtin TEXT PRIMARY KEY,
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  user_count INTEGER NOT NULL,
  dismissed_by_user_id BIGINT NOT NULL,
  dismissed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ledger for the per-user cap on capture frames (#568, CAPTURE_FRAMES_PER_HOUR): one row per
-- accepted frame attempt of a non-admin user, reserved before the paid vision call. Counted
-- instead of capture_frame because those rows are written after the call and cascade away with
-- their image_asset. Each reservation prunes the user's rows older than the one-hour window.
-- The hourly capture-frame-sweep timer removes rows older than a day (users who stopped scanning).
CREATE TABLE capture_frame_attempt (
  capture_frame_attempt_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_capture_frame_attempt_user_created ON capture_frame_attempt(user_id, created_at DESC);

CREATE INDEX idx_capture_session_user_status ON capture_session(user_id, status, created_at DESC);
CREATE INDEX idx_capture_session_open ON capture_session(capture_session_id) WHERE outcome IS NULL;
CREATE INDEX idx_capture_frame_session_type ON capture_frame(capture_session_id, frame_type);
CREATE INDEX idx_capture_question_session_status ON capture_question(capture_session_id, status);
CREATE INDEX idx_capture_answer_question ON capture_answer(capture_question_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- CSV import sessions (issue #263, migration 20261017064132576_polish-import-session)
-- -----------------------------------------------------------------------------
-- Parsed rows + match candidates + review decisions between upload, review and commit.
-- User-owned (always queried with user_id); 24 h TTL, expired rows removed by the
-- polish-import-session-cleanup timer.

CREATE TABLE polish_import_session (
  import_session_id UUID PRIMARY KEY,           -- generated by the API
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  file_name TEXT,
  status TEXT NOT NULL DEFAULT 'review'
    CONSTRAINT chk_polish_import_session_status CHECK (status IN ('review', 'committed')),
  row_count INT NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,                       -- { delimiter, headers, headerRowIndex, mapping, rows[] }
  result JSONB,                                 -- commit counts; NULL until committed
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  committed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours'
);

CREATE INDEX idx_polish_import_session_user ON polish_import_session (user_id, created_at DESC);
CREATE INDEX idx_polish_import_session_expires ON polish_import_session (expires_at);

-- -----------------------------------------------------------------------------
-- Retail Mode + Affiliate Tracking
-- -----------------------------------------------------------------------------

CREATE TABLE retailer (
  retailer_id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  country_codes TEXT[],                       -- e.g. {US,CA,GB}
  supports_deeplink BOOLEAN NOT NULL DEFAULT false,
  app_uri_scheme TEXT,                        -- e.g. ulta://, sephora:// (optional)
  homepage_url TEXT
);

CREATE TABLE affiliate_program (
  affiliate_program_id BIGSERIAL PRIMARY KEY,
  retailer_id BIGINT NOT NULL REFERENCES retailer(retailer_id) ON DELETE CASCADE,
  network TEXT NOT NULL,                      -- impact|rakuten|amazon|direct|...
  publisher_account_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',       -- active|paused|terminated
  terms_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE retailer_offer (
  offer_id BIGSERIAL PRIMARY KEY,
  retailer_id BIGINT NOT NULL REFERENCES retailer(retailer_id) ON DELETE CASCADE,
  canonical_entity_type TEXT NOT NULL,         -- shade|sku
  canonical_entity_id BIGINT NOT NULL,
  product_url TEXT NOT NULL,                  -- direct product page or search URL
  tracking_template TEXT,                     -- affiliate tracking template (optional)
  last_verified_at TIMESTAMPTZ,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE offer_price_snapshot (
  offer_price_snapshot_id BIGSERIAL PRIMARY KEY,
  offer_id BIGINT NOT NULL REFERENCES retailer_offer(offer_id) ON DELETE CASCADE,
  price NUMERIC(10,2),
  currency TEXT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source TEXT,                                -- manual|feed|api
  metadata JSONB
);

CREATE TABLE click_event (
  click_id BIGSERIAL PRIMARY KEY,
  offer_id BIGINT NOT NULL REFERENCES retailer_offer(offer_id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  inventory_item_id BIGINT REFERENCES user_inventory_item(inventory_item_id) ON DELETE SET NULL,
  platform TEXT,                              -- ios|android|web
  session_uuid UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB
);

CREATE TABLE disclosure_config (
  disclosure_config_id BIGSERIAL PRIMARY KEY,
  env TEXT NOT NULL,                          -- dev|stg|prod
  disclosure_text TEXT NOT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(env)
);

CREATE INDEX idx_offer_entity ON retailer_offer(canonical_entity_type, canonical_entity_id);
CREATE INDEX idx_offer_retailer ON retailer_offer(retailer_id, created_at DESC);
CREATE INDEX idx_price_offer_time ON offer_price_snapshot(offer_id, captured_at DESC);
CREATE INDEX idx_click_offer_time ON click_event(offer_id, created_at DESC);
CREATE INDEX idx_click_user_time ON click_event(user_id, created_at DESC);


-- -----------------------------------------------------------------------------
-- External Sources + Provenance (Optional but recommended for MVP scale-up)
-- -----------------------------------------------------------------------------

CREATE TABLE data_source (
  data_source_id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,                   -- e.g., OpenBeautyFacts, Impact, Rakuten, Manual
  source_type TEXT NOT NULL,                   -- api|dump|feed|manual|scrape
  base_url TEXT,
  license TEXT,                               -- license identifier/name (if applicable)
  terms_url TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,       -- false: hidden from /api/ingestion/sources (admin pickers)
  metadata JSONB,                              -- priority, mvp, notes (incl. per-source access verification), ingestion settings, optional store `currency` (ISO 4217, Shopify prices)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Connector image URL each source image was downloaded from; ingestion reruns reuse the
-- stored image when the URL is unchanged instead of downloading it again.
CREATE TABLE source_image_url (
  data_source_id BIGINT NOT NULL REFERENCES data_source(data_source_id) ON DELETE CASCADE,
  source_url TEXT NOT NULL,
  image_id BIGINT NOT NULL REFERENCES image_asset(image_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (data_source_id, source_url)
);
CREATE INDEX idx_source_image_url_image ON source_image_url(image_id);

-- Raw external product record keyed (primarily) by GTIN; may include ingredients/labels/etc.
CREATE TABLE external_product (
  external_product_id BIGSERIAL PRIMARY KEY,
  data_source_id BIGINT NOT NULL REFERENCES data_source(data_source_id) ON DELETE CASCADE,
  gtin TEXT,                                   -- GTIN/UPC/EAN as string; not always present
  external_id TEXT,                            -- provider-specific id
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw_json JSONB NOT NULL,                     -- raw provider payload for audit
  normalized_json JSONB,                       -- normalized fields extracted
  etag TEXT,
  missing_since TIMESTAMPTZ,                   -- set when absent from a complete catalog fetch of the source; NULL = currently listed (migration 20261106120000000)
  hex_unread_key TEXT,                         -- picture checksum | prompt version the vision model answered without a color: not asked again (lib/hex-questions.ts)
  hex_asked_key TEXT,                          -- the same for a picture in a batch that has not come back
  hex_asked_at TIMESTAMPTZ,
  hex_asked_job_id BIGINT,                     -- the job of that batch; once it has ended the picture may be asked again
  UNIQUE(data_source_id, external_id),
  UNIQUE(data_source_id, gtin, external_id)
);

CREATE INDEX idx_external_product_gtin ON external_product(gtin);
ALTER TABLE barcode ADD CONSTRAINT barcode_external_product_id_fkey
  FOREIGN KEY (external_product_id) REFERENCES external_product(external_product_id) ON DELETE SET NULL;
-- Capture resolver fallback: scanned code vs. the raw connector GTIN (spaces/hyphens removed)
CREATE INDEX idx_external_product_gtin_compact
  ON external_product ((regexp_replace(gtin, '[[:space:]-]', '', 'g')))
  WHERE gtin IS NOT NULL;
CREATE INDEX idx_external_product_source_time ON external_product(data_source_id, fetched_at DESC);
CREATE INDEX idx_external_product_live ON external_product(data_source_id) WHERE missing_since IS NULL;

-- Which connector product(s) each shade was materialized from (migration
-- 20261017061344201_add-shade-source-product). Drives the "Buy from brand" link (#267):
-- the URL is external_product.normalized_json ->> 'productUrl'; with several products the
-- API uses only products of an enabled data_source, then the latest last_seen_at (lib/buy-link.ts).
CREATE TABLE shade_source_product (
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  external_product_id BIGINT NOT NULL REFERENCES external_product(external_product_id) ON DELETE CASCADE,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),  -- bumped on every ingestion re-materialization
  PRIMARY KEY (shade_id, external_product_id)
);
CREATE INDEX idx_shade_source_product_external_product ON shade_source_product(external_product_id);

-- Field-level provenance so you can explain "why" and resolve conflicts safely
CREATE TABLE field_provenance (
  field_provenance_id BIGSERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL,                   -- brand|shade|sku|label_document|ingredient|...
  entity_id BIGINT NOT NULL,
  field_name TEXT NOT NULL,                    -- e.g., 'shade_name', 'gtin', 'inci_text'
  data_source_id BIGINT REFERENCES data_source(data_source_id) ON DELETE SET NULL,
  confidence NUMERIC(4,3),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  evidence_image_id BIGINT REFERENCES image_asset(image_id) ON DELETE SET NULL,
  raw_ref TEXT,                                -- pointer into raw payload (jsonpath) or external url
  notes TEXT
);

CREATE INDEX idx_field_prov_entity ON field_provenance(entity_type, entity_id, field_name, observed_at DESC);
CREATE INDEX idx_field_prov_source_time ON field_provenance(data_source_id, observed_at DESC);

-- Track ingestion jobs for bulk loads / periodic syncs
CREATE TABLE ingestion_job (
  ingestion_job_id BIGSERIAL PRIMARY KEY,
  data_source_id BIGINT NOT NULL REFERENCES data_source(data_source_id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,                      -- bulk_sync|incremental_sync|feed_refresh|backfill
  status TEXT NOT NULL DEFAULT 'running',      -- running|succeeded|failed|cancelled
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  metrics_json JSONB,
  error TEXT
);

CREATE INDEX idx_ingestion_job_source_time ON ingestion_job(data_source_id, started_at DESC);


-- -----------------------------------------------------------------------------
-- Color Training Data (for building custom nail polish color AI)
-- -----------------------------------------------------------------------------
--
-- ARCHITECTURE NOTES - Self-Hosted Color AI Path
-- ==============================================
--
-- Goal: Build a portable, self-hosted color AI instead of relying on Azure OpenAI
-- 
-- Current: Ingestion calls Azure OpenAI API → returns hex for color names
-- Target: Self-hosted model that runs locally (no API quotas/limits)
--
-- Path to Self-Hosting:
-- ---------------------
-- 1. COLLECT: Run ingestions with collectTrainingData=true
--    - Stores image_url + ground-truth hex from vendor data
--    - Use vendors with hex in options (Mooncat, Holo Taco, etc.)
--
-- 2. CURATE: Review training samples in color_training_sample
--    - training_status: pending → approved/rejected
--    - Filter out bad samples manually if needed
--
-- 3. TRAIN: Fine-tune a small open-source model
--    - Recommended: Phi-3-mini or Llama 3.2 (small, fast, good quality)
--    - Method: LoRA fine-tuning (low compute, effective)
--    - Tools: Google Colab (free GPU), Hugging Face Transformers, PEFT
--    - Input: color name + brand context → Output: hex
--
-- 4. DEPLOY: Run self-hosted
--    - Option A: Ollama (easiest) - run Phi-3 locally via Docker
--    - Option B: vLLM - higher throughput, needs more RAM
--    - Option C: HF Inference Endpoints - still cloud but portable
--
-- 5. INTEGRATE: Swap Azure for local
--    - In color-name-detection.ts: toggle between Azure and local endpoint
--    - Local endpoint: http://localhost:11434/api/generate (Ollama)
--
-- Benefits:
-- - No per-request costs
-- - No rate limits
-- - Your model learns BRAND-SPECIFIC colors (Mooncat "Wildberry" = specific purple)
-- - Ownership: you own the model
--
-- Example training command (future):
--   python train_color_model.py --samples 5000 --model phi-3-mini --output swatchwatch-color-v1
--

-- Collects image + hex pairs from vendor data for training custom color models
-- When we have ground-truth hex from options, we capture the image for training
CREATE TABLE color_training_sample (
  training_sample_id BIGSERIAL PRIMARY KEY,
  data_source_id BIGINT REFERENCES data_source(data_source_id) ON DELETE SET NULL,
  external_product_id BIGINT REFERENCES external_product(external_product_id) ON DELETE SET NULL,
  
  -- Image data - can have multiple images per sample
  image_urls JSONB NOT NULL DEFAULT '[]',     -- array of {url, storage_path, is_primary}
  
  -- Ground truth labels (from vendor data, or hand-picked in the admin Hex Labeling tool)
  hex TEXT,                                   -- ground truth hex; NULL only for rejected rows (CHECK below)
  color_name TEXT,                            -- original color name from vendor
  variant_option TEXT,                        -- which option contained the hex
  
  -- Product context
  brand_name TEXT,
  product_name TEXT,
  product_handle TEXT,
  
  -- Processing metadata
  source_type TEXT NOT NULL DEFAULT 'vendor_option',  -- vendor_option|ai_detected|manual|swatch
  training_status TEXT NOT NULL DEFAULT 'pending',    -- pending|approved|rejected|used
  confidence NUMERIC(4,3),                    -- confidence in the hex accuracy
  notes TEXT,

  -- Admin Hex Labeling tool (migration 20261017170047543_hex-ground-truth-labels; source_type = 'manual')
  shade_id BIGINT REFERENCES shade(shade_id) ON DELETE SET NULL,            -- labelled shade (one manual label per shade)
  image_id BIGINT REFERENCES image_asset(image_id) ON DELETE SET NULL,      -- image the hex was sampled from
  labeled_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL, -- admin who saved the label
  label_meta JSONB,                           -- {"method": canvas|eyedropper|manual, "samplePoint": {x, y, size, imageWidth, imageHeight}}
                                              -- and for a thermal "extraColor": {hex, role, imageId, method, samplePoint}

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A missing hex is only allowed when the admin flagged the images as unreliable (rejected)
  CONSTRAINT color_training_sample_hex_required CHECK (hex IS NOT NULL OR training_status = 'rejected')
);

-- Indexes for training data queries
CREATE INDEX idx_color_training_hex ON color_training_sample(hex);
CREATE INDEX idx_color_training_brand ON color_training_sample(brand_name);
CREATE INDEX idx_color_training_status ON color_training_sample(training_status);
CREATE INDEX idx_color_training_source_type ON color_training_sample(source_type);
CREATE INDEX idx_color_training_created ON color_training_sample(created_at DESC);

-- Idempotent populate (eval harness): one sample per external product and source type.
CREATE UNIQUE INDEX idx_color_training_external_product_source
  ON color_training_sample(external_product_id, source_type)
  WHERE external_product_id IS NOT NULL;

-- Admin Hex Labeling: one manual label per shade (upsert target of POST /api/hex-labels-admin/labels).
CREATE UNIQUE INDEX idx_color_training_manual_shade
  ON color_training_sample(shade_id)
  WHERE source_type = 'manual' AND shade_id IS NOT NULL;

-- Promoted manual label behind shade.vendor_hex (#321, D12). Deleting the label keeps the promoted hex.
ALTER TABLE shade ADD CONSTRAINT shade_vendor_hex_label_id_fkey
  FOREIGN KEY (vendor_hex_label_id) REFERENCES color_training_sample(training_sample_id) ON DELETE SET NULL;
CREATE INDEX idx_shade_vendor_hex_label ON shade (vendor_hex_label_id) WHERE vendor_hex_label_id IS NOT NULL;

-- The other color of a shade that has two: today a thermal polish (#1070, migration 20261231084010000_shade-extra-color).
-- Only the extra color; the first stays the shade's display color. role = the state the extra color is, so the
-- display color is the other state. Position 1 only so far. Written by an admin's Promote and carried by a shade
-- merge, never by ingestion or a user. checked_* = an admin called both colors right; it stops counting when either color changes.
CREATE TABLE shade_extra_color (
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CONSTRAINT shade_extra_color_position_check CHECK (position BETWEEN 1 AND 3),
  hex TEXT NOT NULL CONSTRAINT shade_extra_color_hex_check CHECK (hex ~ '^#[0-9A-F]{6}$'),
  role TEXT NOT NULL CONSTRAINT shade_extra_color_role_check CHECK (role IN ('cold', 'warm')),
  label_id BIGINT REFERENCES color_training_sample(training_sample_id) ON DELETE SET NULL,
  set_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  checked_at TIMESTAMPTZ,
  checked_first_hex TEXT,  -- the first color that was looked at (migration 20261231084011000): the check holds only while the shade shows it
  oklab_l DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[1]) STORED,
  oklab_a DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[2]) STORED,
  oklab_b DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[3]) STORED,
  PRIMARY KEY (shade_id, position)
);

-- Thermals an admin found no picture of with both states: not offered for labeling (#1070).
CREATE TABLE shade_extra_color_missing (
  shade_id BIGINT PRIMARY KEY REFERENCES shade(shade_id) ON DELETE CASCADE,
  set_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Admin bottle-eval samples (spec docs/superpowers/specs/2026-10-23-bottle-recognition-design.md §8): private frames in USER_MEDIA_CONTAINER under `{userId}/bottle-eval/`; never read by the live resolver.
-- (migration 20261023160917683_bottle-eval-samples). The FK on bottle_eval_frame.image_id keeps the orphan-media sweep
-- (pg_constraint discovery) away from eval frames.
CREATE TABLE IF NOT EXISTS bottle_eval_sample (
  sample_id          BIGSERIAL PRIMARY KEY,
  shade_id           BIGINT REFERENCES shade(shade_id) ON DELETE SET NULL,  -- NULL = not in catalog
  brand_text         TEXT,                     -- typed when not in catalog (and kept as a snapshot otherwise)
  shade_text         TEXT,
  notes              TEXT,
  created_by_user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bottle_eval_sample_label CHECK (shade_id IS NOT NULL OR (brand_text IS NOT NULL AND shade_text IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS bottle_eval_frame (
  frame_id     BIGSERIAL PRIMARY KEY,
  sample_id    BIGINT NOT NULL REFERENCES bottle_eval_sample(sample_id) ON DELETE CASCADE,
  image_id     BIGINT NOT NULL UNIQUE REFERENCES image_asset(image_id) ON DELETE CASCADE,
  surface      TEXT NOT NULL CHECK (surface IN ('front','bottom','glass','box')),
  frame_type   TEXT NOT NULL CHECK (frame_type IN ('barcode','label','color','other')),
  position     SMALLINT NOT NULL,              -- shooting order within the sample
  content_type TEXT NOT NULL,
  width        INTEGER, height INTEGER, size_bytes INTEGER,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bottle_eval_frame_sample ON bottle_eval_frame (sample_id, position);
CREATE INDEX IF NOT EXISTS idx_bottle_eval_sample_created ON bottle_eval_sample (created_at DESC, sample_id DESC);

CREATE INDEX idx_app_user_email_lower ON app_user (lower(email)) WHERE email IS NOT NULL;

-- Finish aliases: what a store or user writes -> the finish_type it means (admin Reference data)
CREATE TABLE finish_normalization (
  finish_normalization_id BIGSERIAL PRIMARY KEY,
  source_value TEXT NOT NULL UNIQUE,
  normalized_finish_name TEXT NOT NULL REFERENCES finish_type(name) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL
);

-- Raw connector pages kept in the connector-raw container
CREATE TABLE connector_raw_snapshots (
  id BIGSERIAL PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES ingestion_job(ingestion_job_id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 1,
  blob_path TEXT NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_connector_raw_snapshots_job_id ON connector_raw_snapshots (job_id);
CREATE UNIQUE INDEX idx_connector_raw_snapshots_job_source_page ON connector_raw_snapshots (job_id, source, page);
CREATE INDEX idx_connector_raw_snapshots_source ON connector_raw_snapshots (source);
