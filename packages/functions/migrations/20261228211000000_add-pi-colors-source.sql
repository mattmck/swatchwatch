-- Up Migration

-- 20261228211000000_add-pi-colors-source.sql
-- Registers PI Colors (picolors.com), a Shopify brand store found readable in the December 2026
-- survey (docs/source-survey-2026-12.md, #1061). Disabled and pending: "no clause found" is not a
-- store's OK, so the owner turns it on in the admin Sources tab. Insert-only: a row that exists
-- already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'PiColorsShopify',
    'api',
    'https://picolors.com',
    'Storefront terms apply (verify metadata/image usage obligations)',
    'https://picolors.com/policies/terms-of-service',
    false,
    '{"displayName": "PI Colors", "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "notes": "PI Colors Shopify store (USD). Verified 2026-12-28: /products.json returns 200 with 330 products; 307 are single polishes, coats or nail treatments (connectors/store-filters/pi-colors.ts). robots.txt does not disallow products.json. The terms page only refers to the shipping, return and privacy policies: no automated-access clause. Registered disabled and pending: no store OK is recorded. The owner records it, or that none is needed, in the admin Sources tab.", "verification": {"checkedAt": "2026-12-28", "productsJson": true, "robotsTxt": "products-json-not-disallowed", "products": 330, "accepted": 307, "termsScrapingClause": false}, "insertedByMigration": "20261228211000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'PiColorsShopify'
  AND metadata->>'insertedByMigration' = '20261228211000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'PiColorsShopify'
  AND ds.metadata->>'insertedByMigration' = '20261228211000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
