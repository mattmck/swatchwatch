-- Up Migration

-- 20261228224000000_add-essie-source.sql
-- Registers Essie (www.essie.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1077).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'EssieSitemap',
    'api',
    'https://www.essie.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://www.essie.com/terms-of-use',
    false,
    '{"displayName": "Essie", "brand": "Essie", "sitemapUrl": "https://www.essie.com/sitemap.xml", "productUrlPrefixes": ["https://www.essie.com/nail-polish/enamel/", "https://www.essie.com/nail-polish/quick-dry/", "https://www.essie.com/nail-polish/longwear/"], "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Essie brand store (USD), checked 2026-12-28. One JSON-LD product per shade page; its SKU is the barcode and the address names the line. THE STORE''S TERMS DO NOT ALLOW THIS. Terms of use, prohibited conduct (u): no harvesting or scraping of content, and no software or other process to crawl or spider the site. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228224000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'EssieSitemap'
  AND metadata->>'insertedByMigration' = '20261228224000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'EssieSitemap'
  AND ds.metadata->>'insertedByMigration' = '20261228224000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
