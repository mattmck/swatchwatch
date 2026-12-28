-- Up Migration

-- 20261228221000000_add-sally-hansen-source.sql
-- Registers Sally Hansen (www.sallyhansen.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1076).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'SallyHansenSitemap',
    'api',
    'https://www.sallyhansen.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://www.sallyhansen.com/en-us/terms-of-use',
    false,
    '{"displayName": "Sally Hansen", "brand": "Sally Hansen", "sitemapUrl": "https://www.sallyhansen.com/en-us/sitemap.xml", "productUrlPrefixes": ["https://www.sallyhansen.com/en-us/nail-color/"], "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Sally Hansen brand store (USD), checked 2026-12-28. One page per line, with every shade in the data the page streams to the browser: barcode, the shop''s own color, finish and pictures, but no price. The lamp-cured Salon Gel line and press-on nails are left out. THE STORE''S TERMS DO NOT ALLOW THIS. Terms of use: any extraction or other use of the content is prohibited, text and data mining included. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228221000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'SallyHansenSitemap'
  AND metadata->>'insertedByMigration' = '20261228221000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'SallyHansenSitemap'
  AND ds.metadata->>'insertedByMigration' = '20261228221000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
