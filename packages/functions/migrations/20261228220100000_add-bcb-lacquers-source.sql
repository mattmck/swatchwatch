-- Up Migration

-- 20261228220100000_add-bcb-lacquers-source.sql
-- Registers BCB Lacquers (bcblacquers.com), a Shopify brand store found readable in the December 2026
-- survey (docs/source-survey-2026-12.md, #1065). Disabled and pending: "no clause found" is not a
-- store's OK, so the owner turns it on in the admin Sources tab. Insert-only: a row that exists
-- already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'BcbLacquersShopify',
    'api',
    'https://bcblacquers.com',
    'Storefront terms apply (verify metadata/image usage obligations)',
    NULL,
    false,
    '{"displayName": "BCB Lacquers", "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "notes": "BCB Lacquers Shopify store (USD). Verified 2026-12-28: /products.json returns 200 with 209 products; 170 are single polishes, coats or nail treatments (connectors/store-filters/bcb-lacquers.ts). robots.txt does not disallow products.json. The terms page (/policies/terms-of-service) answers 404, so no terms were found to read. Registered disabled and pending: no store OK is recorded. The owner records it, or that none is needed, in the admin Sources tab.", "verification": {"checkedAt": "2026-12-28", "productsJson": true, "robotsTxt": "products-json-not-disallowed", "products": 209, "accepted": 170, "termsScrapingClause": null}, "insertedByMigration": "20261228220100000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'BcbLacquersShopify'
  AND metadata->>'insertedByMigration' = '20261228220100000';

DELETE FROM data_source AS ds
WHERE ds.name = 'BcbLacquersShopify'
  AND ds.metadata->>'insertedByMigration' = '20261228220100000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
