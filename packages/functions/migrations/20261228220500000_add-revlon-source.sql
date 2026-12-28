-- Up Migration

-- 20261228220500000_add-revlon-source.sql
-- Registers Revlon (www.revlon.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1073).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'RevlonSitemap',
    'api',
    'https://www.revlon.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://www.revlon.com/en/us/pages/terms-of-use',
    false,
    '{"displayName": "Revlon", "brand": "Revlon", "sitemapUrl": "https://www.revlon.com/sitemap.xml", "productUrlPrefixes": ["https://www.revlon.com/en/us/products/revlon-super-lustrous-nail-enamel-", "https://www.revlon.com/en/us/products/ultra-hd-snap-nail-polish-"], "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Revlon brand store (USD), checked 2026-12-28. Two product pages, each listing its line as JSON-LD variants with shade number, barcode, price and picture. Replaces RevlonShopify, which stays blocked: the site left Shopify. THE STORE''S TERMS DO NOT ALLOW THIS. Terms of use, section 5 \"Prohibited Activities\" (effective 2022-02-03): no robot, spider, page-scrape or other automatic device, nor an equivalent manual process. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228220500000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'RevlonSitemap'
  AND metadata->>'insertedByMigration' = '20261228220500000';

DELETE FROM data_source AS ds
WHERE ds.name = 'RevlonSitemap'
  AND ds.metadata->>'insertedByMigration' = '20261228220500000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
