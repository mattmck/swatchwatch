-- Up Migration

-- 20261228222000000_add-nails-inc-source.sql
-- Registers Nails.INC (nailsinc.com), whose terms do not allow automated reading. The owner decided on
-- 2026-12-28 to read it without a store OK (docs/source-survey-2026-12.md, #1075).
-- The row is disabled and pending: nothing is turned on here and no store OK is claimed.
-- Insert-only: a row that exists already is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

INSERT INTO data_source (name, source_type, base_url, license, terms_url, enabled, metadata)
VALUES
  (
    'NailsIncShopify',
    'api',
    'https://nailsinc.com',
    'Terms forbid automated reading; read by the owner''s decision',
    'https://nailsinc.com/pages/terms-conditions',
    false,
    '{"displayName": "Nails.INC", "brand": "Nails.INC", "currency": "GBP", "priority": "medium", "mvp": "no", "pendingApproval": true, "imagesPermitted": true, "notes": "Nails.INC brand store (GBP), checked 2026-12-28. Shopify product list. Titles carry the line (\"Heidi – 1-Step Gel It''s Topless Nail Polish\"), which the name parser cuts. Only the UK listings are read: the US ones have dollar prices in a shop that reports pounds, so about 25 polishes sold only in the US are missing. THE STORE''S TERMS DO NOT ALLOW THIS. Terms and conditions: the site''s content may not be copied, reproduced or republished without written permission. Read by the owner''s decision of 2026-12-28, without a store OK; the owner carries the risk. Registered disabled: it runs only where the owner turns it on. robots.txt is obeyed and a bot check ends the run. Pictures are stored by the same decision.", "verification": {"checkedAt": "2026-12-28", "robotsTxt": "products-not-disallowed", "termsScrapingClause": true}, "insertedByMigration": "20261228222000000"}'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

COMMIT;


-- Down Migration
-- Disables the row this migration inserted, and removes it unless something already ran against it.

BEGIN;

UPDATE data_source
SET enabled = false
WHERE name = 'NailsIncShopify'
  AND metadata->>'insertedByMigration' = '20261228222000000';

DELETE FROM data_source AS ds
WHERE ds.name = 'NailsIncShopify'
  AND ds.metadata->>'insertedByMigration' = '20261228222000000'
  AND NOT EXISTS (SELECT 1 FROM ingestion_job j WHERE j.data_source_id = ds.data_source_id)
  AND NOT EXISTS (SELECT 1 FROM external_product e WHERE e.data_source_id = ds.data_source_id);

COMMIT;
