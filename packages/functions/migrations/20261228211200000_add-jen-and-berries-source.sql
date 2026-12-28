-- Up Migration

-- 20261228211200000_add-jen-and-berries-source.sql
-- Registers Jen & Berries (jandberries.com), a Shopify brand store found readable in the December 2026
-- survey (docs/source-survey-2026-12.md, #1063). Disabled and pending: "no clause found" is not a
-- store's OK, so the owner turns it on in the admin Sources tab. Insert-only: a row that exists
-- already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'JenAndBerriesShopify',
    'api',
    'https://jandberries.com',
    'Storefront terms apply (verify metadata/image usage obligations)',
    NULL,
    false,
    '{"displayName": "Jen & Berries", "currency": "USD", "vendorAliases": {"Archive": "Jen & Berries", "vendor-unknown": "Jen & Berries"}, "priority": "medium", "mvp": "no", "pendingApproval": true, "notes": "Jen & Berries Shopify store (USD). Verified 2026-12-28: /products.json returns 200 with 329 products; 289 are single polishes, coats or nail treatments (connectors/store-filters/jen-and-berries.ts). robots.txt does not disallow products.json. The terms page (/policies/terms-of-service) answers 404, so no terms were found to read. Registered disabled and pending: no store OK is recorded. The owner records it, or that none is needed, in the admin Sources tab.", "verification": {"checkedAt": "2026-12-28", "productsJson": true, "robotsTxt": "products-json-not-disallowed", "products": 329, "accepted": 289, "termsScrapingClause": null}, "insertedByMigration": "20261228211200000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'JenAndBerriesShopify'
  AND metadata->>'insertedByMigration' = '20261228211200000';

DELETE FROM data_source AS ds
WHERE ds.name = 'JenAndBerriesShopify'
  AND ds.metadata->>'insertedByMigration' = '20261228211200000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
