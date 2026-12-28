-- Up Migration

-- 20261228230000000_add-sinful-colors-source.sql
-- Registers Sinful Colors (www.sinfulcolors.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1079).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'SinfulColorsSitemap',
    'api',
    'https://www.sinfulcolors.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://www.sinfulcolors.com/terms-of-use',
    false,
    '{"displayName": "Sinful Colors", "brand": "Sinful Colors", "sitemapUrl": "https://www.sinfulcolors.com/sitemap.xml", "productUrlPrefixes": ["https://www.sinfulcolors.com/product/"], "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Sinful Colors brand store (USD), checked 2026-12-28. Plain product pages; the SKU is the barcode. Names come in capitals and are title-cased. The shop shows no prices. THE STORE''S TERMS DO NOT ALLOW THIS. Terms of use, \"Prohibited Activities\": no robot, spider, page-scrape or other automatic device, nor an equivalent manual process. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228230000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'SinfulColorsSitemap'
  AND metadata->>'insertedByMigration' = '20261228230000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'SinfulColorsSitemap'
  AND ds.metadata->>'insertedByMigration' = '20261228230000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
