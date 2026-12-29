-- Up Migration

-- 20261228225000000_add-morgan-taylor-source.sql
-- Registers Morgan Taylor (gelish.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1078).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'MorganTaylorSitemap',
    'api',
    'https://gelish.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://gelish.com/terms',
    false,
    '{"displayName": "Morgan Taylor", "brand": "Morgan Taylor", "sitemapUrl": "https://gelish.com/sitemap.xml", "productUrlPrefixes": ["https://www.gelish.com/colors/morgan-taylor", "https://gelish.com/colors/morgan-taylor"], "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Morgan Taylor brand store (USD), checked 2026-12-28. The lacquer line of gelish.com; Gelish itself is gel polish and is left out. The brand''s color pages carry all its products in one script; the SKU is the vendor code. THE STORE''S TERMS DO NOT ALLOW THIS. Terms: no use of data mining, robots or similar data gathering and extraction tools. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228225000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'MorganTaylorSitemap'
  AND metadata->>'insertedByMigration' = '20261228225000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'MorganTaylorSitemap'
  AND ds.metadata->>'insertedByMigration' = '20261228225000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
