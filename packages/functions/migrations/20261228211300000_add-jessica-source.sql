-- Up Migration

-- 20261228211300000_add-jessica-source.sql
-- Registers Jessica (jessicacosmetics.com), a WooCommerce brand store found readable in the December 2026
-- survey (docs/source-survey-2026-12.md, #1064). Disabled and pending: "no clause found" is not a
-- store's OK, so the owner turns it on in the admin Sources tab. Insert-only: a row that exists
-- already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'JessicaWooCommerce',
    'api',
    'https://jessicacosmetics.com',
    'Storefront terms apply (verify metadata/image usage obligations)',
    NULL,
    false,
    '{"displayName": "Jessica", "brand": "Jessica", "currency": "GBP", "priority": "medium", "mvp": "no", "pendingApproval": true, "notes": "Jessica WooCommerce store (GBP). Verified 2026-12-28: The WooCommerce Store API returns 200 with 311 products; 253 are single polishes, coats or nail treatments (connectors/store-filters/jessica.ts). No terms page was found on the site (only a privacy policy). robots.txt does not disallow /wp-json/. Registered disabled and pending: no store OK is recorded. The owner records it, or that none is needed, in the admin Sources tab.", "verification": {"checkedAt": "2026-12-28", "storeApi": true, "robotsTxt": "store-api-not-disallowed", "products": 311, "accepted": 253, "termsScrapingClause": null}, "insertedByMigration": "20261228211300000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'JessicaWooCommerce'
  AND metadata->>'insertedByMigration' = '20261228211300000';

DELETE FROM data_source AS ds
WHERE ds.name = 'JessicaWooCommerce'
  AND ds.metadata->>'insertedByMigration' = '20261228211300000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
