-- Up Migration

-- 20261228223000000_add-zoya-source.sql
-- Registers Zoya (zoya.artofbeauty.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1074).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'ZoyaSitemap',
    'api',
    'https://zoya.artofbeauty.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://zoya.artofbeauty.com/content/category/Legal_Statement.html',
    false,
    '{"displayName": "Zoya", "brand": "Zoya", "sitemapUrl": "https://zoya.artofbeauty.com/sitemap_zoya.xml", "productUrlPrefixes": ["https://zoya.artofbeauty.com/content/item/"], "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Zoya brand store (USD), checked 2026-12-28. One page per item without structured data; a page is a shade when it has the color family block. Petite bottles, sets and care items are left out. The item number (ZP587) is the vendor code. THE STORE''S TERMS DO NOT ALLOW THIS. Legal Statement: the site may be used only to place an order or as a shopping resource; any other use needs Art of Beauty''s written permission. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228223000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'ZoyaSitemap'
  AND metadata->>'insertedByMigration' = '20261228223000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'ZoyaSitemap'
  AND ds.metadata->>'insertedByMigration' = '20261228223000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
