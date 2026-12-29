-- Up Migration

-- 20261228220300000_add-arcana-lacquer-source.sql
-- Registers Arcana Lacquer (arcanalacquer.com), a Shopify brand store found readable in the December 2026
-- survey (docs/source-survey-2026-12.md, #1067). Disabled and pending: "no clause found" is not a
-- store's OK, so the owner turns it on in the admin Sources tab. Insert-only: a row that exists
-- already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'ArcanaLacquerShopify',
    'api',
    'https://arcanalacquer.com',
    'Storefront terms apply (verify metadata/image usage obligations)',
    'https://arcanalacquer.com/policies/terms-of-service',
    false,
    '{"displayName": "Arcana Lacquer", "currency": "USD", "priority": "medium", "mvp": "no", "pendingApproval": true, "notes": "Arcana Lacquer Shopify store (USD). Verified 2026-12-28: /products.json returns 200 with 134 products; 131 are single polishes, coats or nail treatments (connectors/store-filters/arcana-lacquer.ts). robots.txt does not disallow products.json. The terms page has no terms text: no automated-access clause. Registered disabled and pending: no store OK is recorded. The owner records it, or that none is needed, in the admin Sources tab.", "verification": {"checkedAt": "2026-12-28", "productsJson": true, "robotsTxt": "products-json-not-disallowed", "products": 134, "accepted": 131, "termsScrapingClause": false}, "insertedByMigration": "20261228220300000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'ArcanaLacquerShopify'
  AND metadata->>'insertedByMigration' = '20261228220300000';

DELETE FROM data_source AS ds
WHERE ds.name = 'ArcanaLacquerShopify'
  AND ds.metadata->>'insertedByMigration' = '20261228220300000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
