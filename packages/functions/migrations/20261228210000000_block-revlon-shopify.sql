-- Up Migration

-- 20261228210000000_block-revlon-shopify.sql
-- Marks RevlonShopify (registered by 20261108160000000) known-blocked, reason "terms" (#1060).
-- - revlon.com left Shopify: /products.json answers 404, so every run failed.
-- - The new site's terms of use forbid robots, spiders, page-scrapes and equivalent manual
--   processes, so no connector was built for it (docs/source-survey-2026-12.md).
-- A blocked row is refused by the run endpoints and the worker (lib/ingestion-run-guard.ts), even
-- when somebody turns it on. Enabled state and any permission record are left as they are. Only a
-- row without another blocked reason is touched. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source
SET terms_url = 'https://www.revlon.com/en/us/pages/terms-of-use',
    metadata = metadata
      || jsonb_build_object(
           'blocked', 'terms',
           'blockedByMigration', '20261228210000000',
           'verification', coalesce(metadata->'verification', '{}'::jsonb)
             || '{"checkedAt": "2026-12-28", "productsJson": false, "robotsTxt": "site-allowed", "termsScrapingClause": true}'::jsonb,
           'notes',
           coalesce(metadata->>'notes', '')
           || ' Update 2026-12-28: KNOWN BLOCKED. revlon.com is no longer a Shopify store: /products.json answers 404. The new site (Adobe AEM) lists its nail colour as two product pages, and its terms of use (https://www.revlon.com/en/us/pages/terms-of-use, section 5, effective 2022-02-03) forbid any robot, spider, page-scrape or other automatic device, or an equivalent manual process, to access or copy the site, so no connector was built (docs/source-survey-2026-12.md). Lift metadata.blocked only with Revlon''s written OK or a product feed it supplies; the site would then need its own connector.'
         )
WHERE name = 'RevlonShopify'
  AND NOT (metadata ? 'blocked');

COMMIT;


-- Down Migration
-- Lifts the mark, only on the row this migration's Up changed (metadata.blockedByMigration). The
-- notes and verification keep the 2026-12-28 update (history is not rewritten).

BEGIN;

UPDATE data_source
SET terms_url = 'https://revlon.com/policies/terms-of-service',
    metadata = metadata - 'blocked' - 'blockedByMigration'
WHERE name = 'RevlonShopify'
  AND metadata->>'blockedByMigration' = '20261228210000000';

COMMIT;
